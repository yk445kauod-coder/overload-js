# Lab: six open-source projects, measured in clean copies

A repeatable harness, not a benchmark table someone typed by hand.

```bash
python3 lab/lab.py                 # all targets
python3 lab/lab.py koa-hello       # one target
```

## Method

For each target the harness:

1. creates a fresh directory and clones the project with `--depth 1`;
2. runs its documented install step (`npm install`, plus `npm run build` for
   json-server);
3. starts it in its own process group on its own port and waits for the health
   path to answer;
4. runs a staged load test - 100 users, then 500, then 1000, ten seconds total,
   two worker threads, p95 budget 250 ms and 2% errors;
5. runs `overload scan` with a 30-request budget;
6. kills the whole process group and keeps the JSON reports in `lab/results/`.

Nothing leaves the machine: the target is a local process, so there is no
question of testing somebody else's infrastructure.

The generator and the target share this container's CPU. The numbers rank these
projects against each other honestly; they are not a capacity plan for any of
them, and a hello-world measures framework overhead, not an application.

## Load results

| Target | Throughput | p95 | p99 | Errors | SLO | Survival |
|---|---|---|---|---|---|---|
| Express `examples/hello-world` | 16,030 req/s | 122 ms | - | 0.00% | pass | stable |
| Koa `examples/hello-world` | 15,968 req/s | 122 ms | - | 0.00% | pass | stable |
| Fastify `examples/simple.js` | 15,816 req/s | 139 ms | - | 0.00% | pass | stable |
| `html5-boilerplate` (3 assets, static) | 12,018 req/s | 102 ms | - | 0.00% | pass | collapsed |
| `json-server` (3-row DB, 2 steps) | 10,798 req/s | 86 ms | - | 0.55% | pass | degraded |
| MDN `beginner-html-site` (static) | 3,477 req/s | 723 ms | - | 0.00% | **fail** | collapsed |
| `http-server` serving its own `public/` | 6,253 req/s | 133 ms | - | 1.01% | pass | degraded |
| FastAPI `first_steps/tutorial001` (uvicorn) | 4,143 req/s | 469 ms | - | 0.00% | **fail** | collapsed |
| Flask tutorial app `flaskr` (dev server) | 802 req/s | 6,048 ms | - | **56.25%** | **fail** | collapsed |

**What the spread means.** The three Node frameworks land within 1.4% of each
other at 1,000 concurrent clients - the difference between them at this scale is
noise compared with the difference between a framework and a hand-written static
handler that reads a file per request (MDN's clone: 3.5k req/s, p95 723 ms).

**Where the verdicts differ from the gate.** `html5-boilerplate` passes its SLO
gate (p95 102 ms, no errors) and is still `collapsed`: the last seconds never
recover, so the gate is telling you about the average and the verdict is telling
you about the ceiling. `json-server` is `degraded` because it dips and recovers
- its 0.55% errors are all in the 1,000-user seconds.

**The two Python targets are not close, and the reason is the server, not the
framework.** FastAPI runs under uvicorn (asyncio, one worker) and holds 4.1k
req/s with a p95 of 469 ms; the Flask tutorial runs under `flask run`, the
development server, which is single-threaded by design - it queues, then times
out, and 56% of requests fail. The honest reading: this measures `flask run`,
which the Flask docs tell you not to deploy. A gunicorn line would be a
different number and a different test.

`http-server` at 6.2k req/s with 1% errors is the static handler again: slower
than the boilerplate's handler, faster than the MDN clone, and the errors are
its own default connection limits under 1,000 clients.

## Scan results

| Target | Score | Findings | Notable |
|---|---|---|---|
| Express hello-world | 58/100 | 8 | `X-Powered-By` advertised, no CSP, no framing protection |
| Koa hello-world | 58/100 | 8 | same header profile |
| Fastify simple | 58/100 | 8 | same header profile |
| html5-boilerplate | 58/100 | 9 | public `robots.txt` paths, `package.json` reachable |
| json-server | 55/100 | 9 | `Access-Control-Allow-Origin: *`, no CSP |
| MDN beginner-html-site | 38/100 | 8 | **`.git/config` reachable** in the clone |

All six are served over plain HTTP on loopback, which the scanner reports as
`high` - correct for the target and expected in a lab.

The MDN result is the one worth reading twice: the repository ships a `.git`
directory, and serving the checkout as a site exposes it. That is a deployment
mistake people actually make, and it is the kind of finding a load test can
never produce.

## What the harness proved about the tool

- Staged runs through worker threads work across six different servers, three of
them on the same port in sequence, with no state leaking between runs.
- `capture` and templating work against a real API (`json-server`): the second
  step requests `/products/{{first}}` with an id parsed from the first response.
- A wrong expectation is reported as errors, not silently ignored - the
  `html5-boilerplate` case earlier in this repository's history was a `contains`
  check against an empty `<title>`, and the tool said so.

## Adding a target

Append an entry to `TARGETS` in `lab/lab.py`:

```python
{
    'name': 'my-target',
    'repo': 'https://github.com/owner/repo.git',
    'setup': ['npm install'],
    'start': 'node server.js',
    'port': 9200,
    'health': '/health',
    'about': 'what it is',
    'steps': [{'name': 'root', 'url': '/', 'expect': {'statuses': [200]}}],
    'thresholds': {'p95': 250, 'errorRate': 2},
}
```

Keep the port unique, keep the start command in the foreground, and do not add
a target you do not have the right to run.
