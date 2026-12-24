'use strict';

const { Histogram, round } = require('./stats');

const MAX_TIMELINE_SECONDS = 3600;

/**
 * Collects step results, errors, status codes and a per-second timeline.
 *
 * Everything is kept in a shape that survives JSON: worker threads and the
 * coordinator exchange snapshots, never live objects.
 */
class MetricsAggregator {
  constructor(options = {}) {
    this.maxErrorKinds = options.maxErrorKinds || 50;
    this.reset();
  }

  reset() {
    this.startTime = Date.now();
    this.endTime = null;
    this.totalRequests = 0;
    this.successCount = 0;
    this.errorCount = 0;
    this.retryCount = 0;
    this.bytesReceived = 0;
    this.steps = new Map();
    this.statuses = new Map();
    this.errors = new Map();
    this.timeline = [];
    this.lastTimelineSecond = null;
    this.timelineHistogram = new Histogram();
    this.timelineCount = 0;
    this.timelineErrors = 0;
    this.aborted = false;
  }

  /** One logical request, after its retries resolved. */
  record(result) {
    const latency = Number.isFinite(result.latency) ? Math.max(0, result.latency) : 0;
    const stepName = result.stepName || result.step || 'unnamed';
    this.totalRequests += 1;
    if (result.retry) this.retryCount += 1;
    if (result.bytes) this.bytesReceived += result.bytes;

    let step = this.steps.get(stepName);
    if (!step) {
      step = {
        name: stepName,
        count: 0,
        errors: 0,
        retries: 0,
        bytes: 0,
        histogram: new Histogram(),
        statuses: new Map()
      };
      this.steps.set(stepName, step);
    }
    step.count += 1;
    step.histogram.record(latency);
    if (result.retry) step.retries += 1;
    if (result.bytes) step.bytes += result.bytes;
    if (result.status) step.statuses.set(result.status, (step.statuses.get(result.status) || 0) + 1);

    if (result.success) {
      this.successCount += 1;
    } else {
      this.errorCount += 1;
      step.errors += 1;
      const kind = result.error || 'unknown error';
      if (this.errors.size < this.maxErrorKinds || this.errors.has(kind)) {
        this.errors.set(kind, (this.errors.get(kind) || 0) + 1);
      }
    }

    if (result.status) this.statuses.set(result.status, (this.statuses.get(result.status) || 0) + 1);
    this.recordTimeline(latency, !result.success);
  }

  recordTimeline(latency, isError) {
    const second = Math.floor((Date.now() - this.startTime) / 1000);
    if (this.lastTimelineSecond === null) this.lastTimelineSecond = second;
    if (second !== this.lastTimelineSecond) {
      this.flushTimelineBucket();
      this.lastTimelineSecond = second;
    }
    this.timelineHistogram.record(latency);
    this.timelineCount += 1;
    if (isError) this.timelineErrors += 1;
  }

  flushTimelineBucket() {
    if (this.timelineCount === 0) return;
    if (this.timeline.length < MAX_TIMELINE_SECONDS) {
      this.timeline.push({
        second: this.lastTimelineSecond,
        requests: this.timelineCount,
        errors: this.timelineErrors,
        p95: this.timelineHistogram.percentile(95),
        mean: round(this.timelineHistogram.mean)
      });
    }
    this.timelineHistogram = new Histogram();
    this.timelineCount = 0;
    this.timelineErrors = 0;
  }

  stop() {
    this.flushTimelineBucket();
    this.endTime = Date.now();
  }

  snapshot() {
    const steps = [];
    for (const [name, step] of this.steps) {
      steps.push({
        name,
        count: step.count,
        errors: step.errors,
        retries: step.retries,
        bytes: step.bytes,
        histogram: step.histogram.toJSON(),
        statuses: Object.fromEntries(step.statuses)
      });
    }
    return {
      startTime: this.startTime,
      endTime: this.endTime || Date.now(),
      totalRequests: this.totalRequests,
      successCount: this.successCount,
      errorCount: this.errorCount,
      retryCount: this.retryCount,
      bytesReceived: this.bytesReceived,
      aborted: this.aborted,
      steps,
      statuses: Object.fromEntries(this.statuses),
      errors: Object.fromEntries(this.errors),
      timeline: this.timeline
    };
  }

  /** Folds snapshots from several workers into one aggregator. */
  static merge(snapshots) {
    const merged = new MetricsAggregator();
    merged.startTime = Math.min(...snapshots.map(s => s.startTime));
    merged.endTime = Math.max(...snapshots.map(s => s.endTime || s.startTime));
    for (const snap of snapshots) {
      merged.totalRequests += snap.totalRequests;
      merged.successCount += snap.successCount;
      merged.errorCount += snap.errorCount;
      merged.retryCount += snap.retryCount || 0;
      merged.bytesReceived += snap.bytesReceived || 0;
      merged.aborted = merged.aborted || Boolean(snap.aborted);
      for (const [status, count] of Object.entries(snap.statuses || {})) {
        merged.statuses.set(Number(status), (merged.statuses.get(Number(status)) || 0) + count);
      }
      for (const [kind, count] of Object.entries(snap.errors || {})) {
        merged.errors.set(kind, (merged.errors.get(kind) || 0) + count);
      }
      for (const step of snap.steps || []) {
        let target = merged.steps.get(step.name);
        if (!target) {
          target = { name: step.name, count: 0, errors: 0, retries: 0, bytes: 0, histogram: new Histogram(), statuses: new Map() };
          merged.steps.set(step.name, target);
        }
        target.count += step.count;
        target.errors += step.errors;
        target.retries += step.retries || 0;
        target.bytes += step.bytes || 0;
        target.histogram.merge(Histogram.fromJSON(step.histogram));
        for (const [status, count] of Object.entries(step.statuses || {})) {
          target.statuses.set(Number(status), (target.statuses.get(Number(status)) || 0) + count);
        }
      }
      merged.mergeTimeline(snap.timeline || []);
    }
    return merged;
  }

  mergeTimeline(entries) {
    for (const entry of entries) {
      const existing = this.timeline.find(e => e.second === entry.second);
      if (!existing) {
        this.timeline.push({ ...entry });
      } else {
        existing.requests += entry.requests;
        existing.errors += entry.errors;
        existing.p95 = Math.max(existing.p95, entry.p95);
        existing.mean = round((existing.mean + entry.mean) / 2);
      }
    }
    this.timeline.sort((a, b) => a.second - b.second);
  }

  summary(options = {}) {
    if (!this.endTime) this.stop();
    const durationMs = Math.max(1, this.endTime - this.startTime);
    const durationSeconds = durationMs / 1000;
    const steps = [...this.steps.values()].map(step => ({
      name: step.name,
      count: step.count,
      errors: step.errors,
      errorRate: round(step.errors / Math.max(1, step.count) * 100),
      retries: step.retries,
      rps: round(step.count / durationSeconds),
      bytes: step.bytes,
      latency: {
        avg: round(step.histogram.mean),
        p50: step.histogram.percentile(50),
        p90: step.histogram.percentile(90),
        p95: step.histogram.percentile(95),
        p99: step.histogram.percentile(99),
        max: round(step.histogram.max || 0)
      },
      statuses: Object.fromEntries(step.statuses)
    })).sort((a, b) => b.count - a.count);

    const all = new Histogram();
    for (const step of this.steps.values()) all.merge(step.histogram);

    const summary = {
      durationMs,
      durationSeconds: round(durationSeconds),
      totalRequests: this.totalRequests,
      successCount: this.successCount,
      errorCount: this.errorCount,
      retryCount: this.retryCount,
      bytesReceived: this.bytesReceived,
      rps: round(this.totalRequests / durationSeconds),
      successRate: round(this.successCount / Math.max(1, this.totalRequests) * 100),
      errorRate: round(this.errorCount / Math.max(1, this.totalRequests) * 100),
      latency: {
        avg: round(all.mean),
        p50: all.percentile(50),
        p90: all.percentile(90),
        p95: all.percentile(95),
        p99: all.percentile(99),
        max: round(all.max || 0)
      },
      steps,
      statuses: Object.fromEntries(this.statuses),
      errors: [...this.errors.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([message, count]) => ({ message, count })),
      timeline: this.timeline,
      aborted: this.aborted
    };
    summary.slo = evaluateSlo(summary, options.slo);
    summary.survival = analyseSurvival(summary.timeline, options.slo);
    return summary;
  }
}

/**
 * SLO gate: thresholds are optional, every check that is configured is
 * reported so CI logs say exactly which one failed.
 */
function evaluateSlo(summary, slo = {}) {
  const checks = [];
  if (!slo || Object.keys(slo).length === 0) return { configured: false, pass: true, checks };
  const compare = (name, actual, limit, mode) => {
    if (limit === undefined || limit === null) return;
    const pass = mode === 'max' ? actual <= limit : actual >= limit;
    checks.push({ name, actual, limit, mode, pass });
  };
  compare('p95 latency', summary.latency.p95, slo.p95, 'max');
  compare('p99 latency', summary.latency.p99, slo.p99, 'max');
  compare('error rate', summary.errorRate, slo.errorRate, 'max');
  compare('requests per second', summary.rps, slo.minRps, 'min');
  compare('success rate', summary.successRate, slo.minSuccessRate, 'min');
  return { configured: true, pass: checks.every(check => check.pass), checks };
}

/**
 * Finds the highest throughput the app held while staying inside the latency and
 * error budget, and the point where it stopped holding it.
 */
function analyseSurvival(timeline, slo = {}) {
  const p95Limit = (slo && slo.p95) || 1000;
  const errorLimit = (slo && slo.errorRate !== undefined) ? slo.errorRate : 1;
  if (!timeline || timeline.length < 3) {
    return { sustainableRps: 0, breakingPointRps: null, verdict: 'insufficient-data', stableSeconds: 0 };
  }
  // The first second is warm-up: connection setup and JIT make it noisy, and a
  // break there says nothing about capacity.
  const seconds = timeline.slice(1);
  const healthy = seconds.map(entry => {
    const errorRate = (entry.errors / Math.max(1, entry.requests)) * 100;
    return errorRate <= errorLimit && entry.p95 <= p95Limit;
  });
  let best = 0;
  let stableSeconds = 0;
  for (let i = 0; i < seconds.length; i += 1) {
    if (!healthy[i]) continue;
    stableSeconds += 1;
    best = Math.max(best, seconds[i].requests);
  }
  // One bad second can be a garbage collection; two in a row is a capacity
  // limit. Recovery after the break is what separates degraded from collapsed.
  let breaking = null;
  for (let i = 0; i < healthy.length - 1; i += 1) {
    if (!healthy[i] && !healthy[i + 1]) {
      breaking = seconds[i];
      break;
    }
  }
  if (!breaking) {
    return {
      sustainableRps: best,
      breakingPointRps: null,
      breakingPointSecond: null,
      stableSeconds,
      verdict: best > 0 ? 'stable' : 'collapsed',
      p95Limit,
      errorLimit
    };
  }
  const recovered = healthy.slice(healthy.indexOf(false)).some(Boolean);
  return {
    sustainableRps: best,
    breakingPointRps: breaking.requests,
    breakingPointSecond: breaking.second,
    stableSeconds,
    verdict: recovered ? 'degraded' : 'collapsed',
    p95Limit,
    errorLimit
  };
}

module.exports = MetricsAggregator;
module.exports.evaluateSlo = evaluateSlo;
module.exports.analyseSurvival = analyseSurvival;
