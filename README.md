<div align="center">

<img src="brand/banner.svg" alt="overload - load, browser, agent and security testing" width="100%">

# overload

**Load, browser, agent and security testing for web applications.**

Thousands of concurrent clients from one machine, real Chromium sessions,
model-driven traffic, and a baseline security audit that refuses to run without
your explicit authorization.

[![CI](https://github.com/yk445kauod-coder/overload-js/actions/workflows/ci.yml/badge.svg)](https://github.com/yk445kauod-coder/overload-js/actions/workflows/ci.yml)
[![npm](https://img.shields.io/badge/node-%E2%89%A520-3c873a)](https://nodejs.org)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

</div>

---

## What it is

`overload` is a load generator that runs on Node 20+, has three dependencies,
and answers questions a browser devtools panel cannot:

- **How much traffic can this survive?** Staged ramps up to thousands of
  concurrent users, with a per-second timeline and a survival verdict.
- **Does the page stay fast in a real browser?** Playwright or Puppeteer drives
  Chromium, one page per virtual user, and reports navigation timing.
- **What does an AI agent do to my app?** Any OpenAI-compatible endpoint,
  Anthropic, or a local Ollama model can drive the requests, under an action
  allowlist and a hard token budget.
- **What is missing before this ships?** A baseline scan for the headers, cookie
  flags, exposed files and reflected input that cause most incidents.

Everything below was measured on this repository's test suite and benchmarks,
not estimated.

## Measured on one machine

| Run | Result |
|---|---|
| 500 users, 4 worker threads, trivial JSON endpoint | **17,771 req/s**, p95 46 ms, p99 60 ms, 0 errors |
| Same run, per-worker share | ~4,400 req/s per thread |
| Real Chromium page load (headless, local fixture) | 823 ms end to end, navigation timing captured |
| Test suite | 67 tests, 65 run by default, 2 opt-in browser tests |

Numbers come from `npm run bench` on a container with a shared CPU; your machine
will differ. The tool measures the app under test, not itself - run `bench` once
before you trust any other number.

## Install

The package is published to GitHub Packages as `@yk445kauod-coder/overload`.
Point the scope at GitHub's registry once, with a token that can read packages:

```ini
# .npmrc
@yk445kauod-coder:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```bash
npm install @yk445kauod-coder/overload
npx overload --help
```

GitHub Packages asks for a token even for public packages: without the
`_authToken` line above, `npm install` stops with `E401 authentication token not
provided`. If you want a plain `npm install` with no setup, the package would
have to be published to npmjs.com instead.

From a clone, the same binary is available as `node src/cli/index.js`, and
`npm link` puts `overload` on your PATH.

```bash
# optional, only for browser runs
npx playwright install chromium
# optional, only for puppeteer runs
npm install puppeteer
```

## Quick start

```yaml
# scenario.yaml
name: checkout
config:
  baseUrl: https://shop.example.com
  thinkTime: { min: 200ms, max: 900ms }
stages:
  - { duration: 30s, target: 50 }
  - { duration: 60s, target: 400 }
  - { duration: 30s, target: 0 }
thresholds:
  p95: 400
  p99: 900
  errorRate: 1
  minRps: 300
steps:
  - name: browse
    url: /api/products
    capture: { firstProduct: items[0].id }
  - name: view product
    url: /api/products/{{firstProduct}}
  - name: add to cart
    method: POST
    url: /api/cart
    body: { productId: "{{firstProduct}}", quantity: 1 }
    expect: { statuses: [200, 201] }
```

```bash
overload run scenario.yaml --workers 4 --html report.html --fail-fast
```

```
  checkout  60.2s  24118 requests  400.6 req/s

  step                     count     err     rps    avg    p95    p99    max
  browse                   24118       0   400.6   81.2    143    201    612

  SLO gate: passed
    ok   p95 latency: 143 (limit <= 400)
    ok   error rate: 0 (limit <= 1)
    ok   requests per second: 400.6 (limit >= 300)
  survival: stable, held 412 req/s
```

Exit codes: `0` pass, `1` SLO failure or worker crash, `2` usage error,
`3` scan findings at or above `--fail-on`.

## The four modes

### 1. HTTP load (`--adapter http`, the default)

Owns its socket pool: keep-alive agents, `--max-sockets`, per-step timeouts,
gzip/deflate/brotli decoding, a 4 MiB body cap, manual redirect policy and a
per-user cookie jar. Built on `node:http` rather than `fetch` so the pool is a
setting, not a mystery.

**Closed model** (`--users N`): N clients loop the flow. Answers "what happens
with 2,000 shoppers".

**Open model** (`--rate N`): a token bucket paces arrivals. Answers "what
happens at 5,000 req/s" without the request rate collapsing just because the app
got slow.

### 2. Worker swarm (`--workers N`)

One Node process stops being the bottleneck around a few thousand sockets. Each
worker thread runs its own engine shard and posts a metric snapshot; the
coordinator merges histograms, so percentiles stay correct instead of being
averaged into fiction.

### 3. Real browsers (`--adapter browser`)

```bash
overload run scenarios/browser.yaml --browser playwright
```

`goto`, `click`, `fill`, `type`, `press`, `waitFor`, `waitForUrl`, `evaluate`,
`reload`. One page per user, capped by `maxPages`. Each navigation reports TTFB,
DOMContentLoaded and load from the browser's own navigation timing. Playwright
is the default engine; Puppeteer works with `--browser puppeteer`. If Playwright's
managed Chromium is absent, the adapter falls back to a system Chromium it finds
(`CHROME_PATH`, `/usr/bin/chromium`, macOS Chrome).

### 4. Agent traffic (`--adapter agent`)

```bash
overload agent https://shop.example.com \
  --provider openai --model gpt-4o-mini \
  --goal "find a product, add it to the cart, reach checkout" \
  --users 5 --duration 5m --max-requests 300 --max-tokens 200000
```

Supported providers: `openai` (and any OpenAI-compatible base URL: DeepSeek,
Groq, OpenRouter, vLLM, LM Studio), `anthropic`, `ollama`, and `mock` for CI.

**The model proposes, the policy decides.** Every action is validated before it
touches a socket:

- same origin only (plus hosts you list explicitly),
- method allowlist (`GET`, `HEAD`, `POST` by default),
- 2 KB URL, 64 KB body, no `file:` or `data:` schemes,
- hard request and token budgets; the run stops when either is spent,
- rejected actions are counted and reported, never silently retried.

Agent traffic lands in the same latency histogram and error counts as any other
virtual user, so a 300 ms model call shows up in your p95 - which is the honest
place for it.

## Security baseline (`overload scan`)

```bash
overload scan https://staging.example.com --authorized --max-requests 200 \
  --html scan.html --fail-on high
```

`--authorized` is not decoration: without it the scan refuses to start. Use it
only on systems you own or have written permission to test.

**What it checks**

| Area | Examples |
|---|---|
| Transport | plain HTTP, obsolete TLS, expired or untrusted certificate |
| Headers | HSTS, CSP, `X-Content-Type-Options`, framing, Referrer-Policy, Permissions-Policy |
| Cookies | `Secure`, `HttpOnly`, `SameSite` |
| CORS | wildcard origin, wildcard with credentials |
| Disclosure | `Server`/`X-Powered-By`, directory listing, `robots.txt` paths |
| Exposed files | `.env`, `.git/config`, `.DS_Store`, `server-status`, `phpinfo()`, `package.json` |
| Input handling | reflected input without encoding, open redirects, path traversal, database error signatures |
| Surface | `OPTIONS`/`TRACE`, missing rate limiting on the entry point |

**What it does not do** (also printed in every report): no login flow, no
authenticated IDOR or privilege checks, no exploitation, no write requests, no
data extraction. It is a baseline audit, not a penetration test, and it will not
replace a human review of business logic.

Every probe is a `GET` with a harmless marker, paced by `--delay`, capped by
`--max-requests`, and limited to one origin. Evidence is redacted before it is
written, so a scanner never quotes a secret back into a report.

## Reports

`--json`, `--csv`, `--html`, `--junit` or `--out DIR`. The HTML is one
self-contained file (no CDN, no fonts to fetch) with the throughput sparkline,
SLO checks, per-step table and, for scans, the findings with evidence and fixes.
JUnit XML lets a performance gate block a merge in any CI that reads test
reports.

```bash
overload report results.json --html results.html
```

## Live dashboard

```bash
overload run scenario.yaml --dashboard 8090
```

Server-sent events, no framework, no build step: request count, errors, active
users and in-flight flows update while the run happens.

## Scenario reference

Steps, stages, thresholds, capture/templating, browser and agent actions are in
[docs/SCENARIOS.md](docs/SCENARIOS.md). Design notes are in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and two measured runs
against real open-source projects are in
[docs/CASE-STUDIES.md](docs/CASE-STUDIES.md), and the repeatable harness that
produced them is in [docs/LAB.md](docs/LAB.md) (`lab/lab.py`).

## Library use

Everything below is exported from the package root, with types:

```js
const { ScenarioCompiler, SimulationEngine, createAdapter, scan } = require('@yk445kauod-coder/overload');

const scenario = new ScenarioCompiler().compile({
  name: 'api',
  config: { baseUrl: 'https://api.example.com' },
  users: 50,
  duration: '30s',
  steps: [{ name: 'health', url: '/health', expect: { statuses: [200] } }],
});

const engine = new SimulationEngine({ scenario, adapterFactory: (s) => createAdapter('http', s.config) });
const summary = await engine.run();
console.log(summary.rps, summary.survival.verdict);
```

| Import | Contains |
|---|---|
| `@yk445kauod-coder/overload` | the full public API below |
| `.../engine` | `SimulationEngine` |
| `.../scenario` | `ScenarioCompiler` |
| `.../report` | `writeReports`, `finalise`, `formatSummary` |
| `.../pentest` | `scan` |
| `.../adapters` | `createAdapter` and the four adapters |
| `.../src/*` | any file, unchanged, if you need something internal |

Root exports: `SimulationEngine`, `ScenarioCompiler`, `MetricsAggregator`,
`evaluateSlo`, `analyseSurvival`, `StagePlan`, `RateLimiter`, `Histogram`,
`percentiles`, `parseDuration`, `writeReports`, `finalise`, `formatSummary`,
`writeJsonReport`, `writeCsvReport`, `writeJunitReport`, `writeHtmlReport`,
`renderHtml`, `scan`, `createAdapter`, `Coordinator`.

Types ship in `types/index.d.ts` and are hand-written against the code, so they
are as accurate as the last change to `src/`. `npm test` fails if the entry point
drops an export, if an `exports` path points at a missing file, or if the types
file stops declaring the main class.

## Project layout

```
src/core       engine, virtual users, scenario compiler, metrics, scheduling
src/cluster    worker-thread coordinator and worker entry
src/adapters   http, websocket, browser, agent
src/agent      providers, action policy
src/pentest    scope gate, passive and active checks, scanner
src/report     json, csv, junit, html
src/cli        command line interface
```

## Limitations

- HTTP/1.1 only; no HTTP/2 or HTTP/3 framing yet.
- Load is generated from one machine; for multi-machine runs, run the CLI on
  each host and merge the JSON reports yourself.
- The scan is unauthenticated and rule-based. Treat it as a smoke test for
  deploy hygiene.
- Browser runs are expensive: one Chromium page costs ~50-100 MB, so keep
  `--users` in the tens, not thousands.
- The agent mode measures the *model plus app* latency together. If you need
  them apart, run the agent with `--provider mock` first to get the app-only
  baseline.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Good first issues are labelled
`good first issue`; every change needs a test that fails before it passes.

## Security

For reporting a vulnerability in `overload` itself, see [SECURITY.md](SECURITY.md).
For the rules the scanner follows, see [docs/SECURITY.md](docs/SECURITY.md).

## License

MIT - see [LICENSE](LICENSE).
