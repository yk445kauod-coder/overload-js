# Architecture

Four layers, each replaceable without touching the others.

```
CLI  ->  Coordinator (optional, worker threads)
            |
            v
        SimulationEngine  --  StagePlan / RateLimiter
            |
            v
        VirtualUser  ->  adapter (http | ws | browser | agent)
            |
            v
        MetricsAggregator  ->  summary (SLO + survival)  ->  reports
```

## Engine

`SimulationEngine` runs two models with the same metric path:

- **closed**: N `VirtualUser` loops, corrected against a `StagePlan` every
  250 ms;
- **open**: a `RateLimiter` token bucket paces one-flow arrivals, bounded by
  `maxConcurrency` so a stalled app cannot fork the process to death.

A run ends at the deadline, then drains for up to `graceMs`. If flows are still
pending after the grace period the summary is marked `aborted` instead of
pretending the run finished.

## Virtual users

One user owns its context (`vars`, `cookies`, sockets, agent history). Steps are
materialised per iteration, so templates see values captured earlier in the same
flow. Latency is measured with `process.hrtime.bigint()`, not `Date.now()`.

## Metrics

Latencies go into a 256-slot log-linear histogram (bucket = `floor(log2(1+ms)*16)`),
which keeps ~4% relative error from 1 ms to 30 s in one small array. That is what
makes a per-second timeline affordable: one histogram per second, capped at one
hour.

Workers exchange `snapshot()` objects (plain JSON) and the coordinator merges
histograms bucket by bucket, so a merged p99 is a real p99, not an average of
worker p99s.

Two derived views:

- **SLO gate**: every configured threshold, pass/fail, with the actual value.
- **Survival**: the highest per-second throughput sustained inside the latency
  and error budget, plus the first second that broke it. `stable`,
  `degraded`, `collapsed` or `insufficient-data` - never a guess from one
  second of data.

## Cluster

`Coordinator` spawns `worker_threads`, each running its own engine with
`users/workers` (or `rate/workers`) and its own adapter pool. A worker crash is
collected as `summary.crashes` and makes the CLI exit non-zero: a load test that
silently lost a third of its generators is worse than a failed one.

## Agent policy

`agent/policy.js` is the security boundary: origin, scheme, method, URL length
and body size are checked before a socket is opened, and the token/request
budgets are enforced in `AgentAdapter`. The provider interface is one method
(`complete`), so adding a vendor is a 40-line file.

## Scanner

`pentest/scope.js` gates everything: `authorized: true` is mandatory, the host
allowlist is fixed at construction, the method set excludes writes, and the
budget is a hard counter. Passive checks consume an already-fetched response;
active probes are GETs with markers. Findings carry severity, confidence,
evidence (redacted), remediation and OWASP/CWE references.

## Reports

JSON is the source of truth. CSV is one row per step. JUnit is one testcase per
SLO check. HTML is generated from the same object with no external assets, so it
opens offline and can be attached to a build artifact.
