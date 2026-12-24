'use strict';

const { parseDuration } = require('./stats');

/**
 * A ramp: a list of segments, each holding one target for a duration.
 * `targetAt(elapsedMs)` answers "how many users (or requests per second) should
 * be active now", which is the only question the engine asks.
 */
class StagePlan {
  constructor(stages = []) {
    if (!Array.isArray(stages) || stages.length === 0) {
      this.segments = [];
      this.durationMs = 0;
      return;
    }
    let cursor = 0;
    this.segments = stages.map((stage, index) => {
      const durationMs = parseDuration(stage.duration ?? stage.durationMs, 0);
      if (durationMs <= 0) throw new Error(`Stage ${index} needs a positive duration`);
      const target = Number(stage.target ?? stage.users ?? stage.rate);
      if (!Number.isFinite(target) || target < 0) {
        throw new Error(`Stage ${index} needs a numeric target`);
      }
      const segment = { durationMs, target, startMs: cursor, index };
      cursor += durationMs;
      return segment;
    });
    this.durationMs = cursor;
  }

  get isEmpty() {
    return this.segments.length === 0;
  }

  targetAt(elapsedMs) {
    if (this.isEmpty) return 0;
    if (elapsedMs >= this.durationMs) return this.segments[this.segments.length - 1].target;
    for (const segment of this.segments) {
      if (elapsedMs < segment.startMs + segment.durationMs) return segment.target;
    }
    return this.segments[this.segments.length - 1].target;
  }

  get peakTarget() {
    return this.segments.reduce((max, segment) => Math.max(max, segment.target), 0);
  }
}

/**
 * Token bucket. `acquire()` resolves when the caller may send the next request.
 * Used for open-model runs: you ask for 5,000 req/s and the engine paces
 * arrivals instead of opening 5,000 loops at once.
 */
class RateLimiter {
  constructor({ rate, burst } = {}) {
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('RateLimiter needs a positive rate');
    this.rate = rate;
    this.capacity = Math.max(1, Math.ceil(burst ?? Math.max(1, rate / 10)));
    this.tokens = this.capacity;
    this.last = Date.now();
    this.waiters = [];
    this.timer = null;
    this.stopped = false;
  }

  refill(now = Date.now()) {
    const elapsed = Math.max(0, now - this.last);
    this.last = now;
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed / 1000) * this.rate);
  }

  acquire() {
    if (this.stopped) return Promise.resolve(false);
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return Promise.resolve(true);
    }
    return new Promise(resolve => {
      this.waiters.push(resolve);
      this.schedule();
    });
  }

  schedule() {
    if (this.timer || this.waiters.length === 0) return;
    const deficit = 1 - this.tokens;
    const waitMs = Math.max(1, Math.ceil((deficit / this.rate) * 1000));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.refill();
      while (this.waiters.length > 0 && this.tokens >= 1) {
        this.tokens -= 1;
        this.waiters.shift()(true);
      }
      this.schedule();
    }, waitMs);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const waiters = this.waiters.splice(0);
    for (const resolve of waiters) resolve(false);
  }
}

function sleep(ms, signal) {
  if (!(ms > 0)) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', done);
      resolve();
    }
    if (signal) {
      if (signal.aborted) return done();
      signal.addEventListener('abort', done, { once: true });
    }
  });
}

module.exports = { StagePlan, RateLimiter, sleep };
