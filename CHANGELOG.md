# Changelog

## 2.0.0

A rewrite of the engine, plus three new capabilities. The 1.x API is gone; see
the migration notes at the bottom.

### Engine

- Closed model (`users`) and open model (`rate`, token bucket) in one engine.
- Stage ramps (`stages: [{duration, target|rate}]`) reconciled every 250 ms.
- Per-user context: captured variables, cookie jar, websocket sockets, agent
  history.
- Retries with configurable attempts and delay; `onFailure: stop` per step.
- Graceful drain with an explicit `aborted` flag instead of a silent truncation.

### Swarm

- `--workers N` spreads one scenario over worker threads.
- Metric snapshots merge histogram-by-histogram, so percentiles stay correct.
- Worker crashes surface in `summary.crashes` and fail the run.

### Adapters

- New `node:http` adapter: keep-alive pool, socket cap, timeouts, gzip/deflate/
  brotli, 4 MiB body cap, redirect policy, cookies. Replaces `fetch`.
- WebSocket adapter with per-user sockets and reply matching.
- Browser adapter for Playwright and Puppeteer with navigation timing and a
  system-Chromium fallback.
- Agent adapter: OpenAI-compatible, Anthropic, Ollama and a deterministic mock
  provider, with a validation policy and token/request budgets.

### Metrics and reports

- Log-linear histogram (1 ms to 30 s, ~4% error) and per-second timeline.
- SLO gate (`p95`, `p99`, `errorRate`, `minRps`, `minSuccessRate`).
- Survival analysis: sustainable throughput and breaking point.
- JSON, CSV, JUnit XML and self-contained HTML reports.
- Live dashboard on server-sent events, no framework.

### Security

- `overload scan`: authorized-only baseline audit with passive checks, active
  probes, redacted evidence, hard request budget and OWASP/CWE references.

### Removed

- `express` (dashboard now uses `node:http`), the browser bundle build and the
  `events` dependency.

### Migration from 1.x

| 1.x | 2.x |
|---|---|
| `overload scenario.yaml 50 fetch` | `overload run scenario.yaml --users 50 --adapter http` |
| `--dashboard` (express) | `--dashboard 8090` (SSE) |
| `FetchAdapter` | `adapters/http` (`FetchAdapter` re-exports it) |
| `MetricsAggregator.getSummary()` | `.summary({ slo })` |
