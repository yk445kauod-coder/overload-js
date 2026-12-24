'use strict';

/**
 * Log-linear latency histogram.
 *
 * Buckets are indexed by floor(log2(1 + ms) * SUB), so a bucket covers at most
 * ~4% relative error regardless of magnitude. That keeps 1 ms and 30 s in the
 * same 256-slot array, which is what makes per-second timelines affordable.
 */
const SUB = 16;
const SLOTS = 256;

class Histogram {
  constructor() {
    this.counts = new Float64Array(SLOTS);
    this.count = 0;
    this.sum = 0;
    this.min = Infinity;
    this.max = 0;
  }

  static bucketOf(value) {
    if (value <= 0) return 0;
    const index = Math.floor(Math.log2(1 + value) * SUB);
    return index >= SLOTS ? SLOTS - 1 : index;
  }

  static valueOf(index) {
    if (index <= 0) return 0;
    return Math.pow(2, index / SUB) - 1;
  }

  record(value) {
    const ms = Number.isFinite(value) && value > 0 ? value : 0;
    this.counts[Histogram.bucketOf(ms)] += 1;
    this.count += 1;
    this.sum += ms;
    if (ms < this.min) this.min = ms;
    if (ms > this.max) this.max = ms;
    return this;
  }

  get mean() {
    return this.count === 0 ? 0 : this.sum / this.count;
  }

  percentile(p) {
    if (this.count === 0) return 0;
    const target = Math.min(100, Math.max(0, p));
    if (target >= 100) return round(this.max);
    const wanted = (target / 100) * this.count;
    let seen = 0;
    for (let i = 0; i < SLOTS; i += 1) {
      seen += this.counts[i];
      if (seen >= wanted) return round(Histogram.valueOf(i));
    }
    return round(this.max);
  }

  merge(other) {
    if (!other) return this;
    for (let i = 0; i < SLOTS; i += 1) this.counts[i] += other.counts[i];
    this.count += other.count;
    this.sum += other.sum;
    this.min = Math.min(this.min, other.min);
    this.max = Math.max(this.max, other.max);
    return this;
  }

  toJSON() {
    const buckets = [];
    for (let i = 0; i < SLOTS; i += 1) {
      if (this.counts[i] > 0) buckets.push([i, this.counts[i]]);
    }
    return {
      buckets,
      count: this.count,
      sum: round(this.sum),
      min: this.count === 0 ? 0 : round(this.min),
      max: round(this.max)
    };
  }

  static fromJSON(data) {
    const histogram = new Histogram();
    if (!data) return histogram;
    for (const [index, count] of data.buckets || []) histogram.counts[index] = count;
    histogram.count = data.count || 0;
    histogram.sum = data.sum || 0;
    histogram.min = data.count ? data.min : Infinity;
    histogram.max = data.max || 0;
    return histogram;
  }
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function percentiles(sorted, points) {
  const out = {};
  if (!sorted.length) {
    for (const point of points) out[`p${point}`] = 0;
    return out;
  }
  for (const point of points) {
    const index = Math.min(sorted.length - 1, Math.ceil((point / 100) * sorted.length) - 1);
    out[`p${point}`] = round(sorted[Math.max(0, index)]);
  }
  return out;
}

/** Parses `250ms`, `30s`, `2m`, `1h` or a plain number of milliseconds. */
function parseDuration(value, fallbackMs = 0) {
  if (value === undefined || value === null || value === '') return fallbackMs;
  if (typeof value === 'number') return value;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h)?\s*$/i.exec(String(value));
  if (!match) throw new Error(`Unparseable duration: ${value}`);
  const amount = Number(match[1]);
  const unit = (match[2] || 'ms').toLowerCase();
  const scale = { ms: 1, s: 1000, m: 60000, h: 3600000 }[unit];
  return Math.round(amount * scale);
}

module.exports = { Histogram, percentiles, parseDuration, round };
