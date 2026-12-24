# Case studies: real projects, run locally

Every run below was against a copy on this machine, started by me. Load testing
or scanning a site you do not own is not a test, it is an outage you caused, so
`overload` was never pointed at a third-party host.

Method: clone the project, start it locally, run the same three commands for
each one. Numbers are from one shared-CPU container, so treat the ratios as the
signal, not the absolute values.

## 1. MDN `beginner-html-site` behind a 12-line static server

A real, small teaching site: one HTML page and a few images. Served with a
plain `node:http` static handler (no framework, no caching layer).

```yaml
stages:
  - { duration: 3s, target: 50 }
  - { duration: 4s, target: 300 }
  - { duration: 3s, target: 600 }
thresholds: { p95: 300, errorRate: 2 }
```

```
$ overload run static.yaml --workers 4
  47870 requests  4599 req/s
  page    24574  0 err  p95 692 ms
  image   23296  0 err  p95 663 ms

  SLO gate: FAILED
    fail p95 latency: 663 (limit <= 300)
  survival: collapsed, held 4883 req/s, broke at 4683 req/s
```

**Reading it:** zero errors and 4.6k req/s, but the p95 is 2.2x over budget and
the verdict is `collapsed`, not `degraded`: once 600 clients are connected the
latency never comes back down. The server is the limit, not the network: a
single Node process reading files synchronously per request.

### The scan found real bugs in that server

```
$ overload scan http://127.0.0.1:8801 --authorized
  score 0/100 · 9 findings · 27 requests
  [critical] OVL-SEC-032 Path traversal reads files outside the web root
  [high    ] OVL-SEC-021 Git metadata is public
  [high    ] OVL-SEC-013 Target is served over plain HTTP
  [medium  ] OVL-SEC-002 Content-Security-Policy is not set
  ...
```

Both `critical` and the `.git/config` finding are genuine: the handler did
`path.join(root, decodeURIComponent(url.pathname))` without normalising, so
`/..%2f..%2f..%2fetc%2fpasswd` escaped the root, and the clone shipped its
`.git` directory. That is exactly the class of mistake a load test cannot see
and a human review often misses.

## 2. `json-server` (typicode) with a three-row database

A widely used open-source REST mock. Two steps: list, then read one record by
an id captured from the list.

```yaml
stages:
  - { duration: 3s, target: 50 }
  - { duration: 4s, target: 200 }
  - { duration: 3s, target: 400 }
thresholds: { p95: 200, errorRate: 1 }
steps:
  - name: list products
    url: /products
    capture: { firstProduct: 0.id }
  - name: read one product
    url: /products/{{firstProduct}}
    expect: { statuses: [200], json: { path: name, equals: laptop } }
```

```
$ overload run api.yaml --workers 2
  123653 requests  12254 req/s
  list products     62084  0 err  p95 51 ms
  read one product  61569  0 err  p95 48 ms

  SLO gate: passed
  survival: stable, held 15301 req/s
```

**Reading it:** the same machine that collapsed at 600 users on static files
held 15k req/s on JSON. Template capture works end to end: every second request
used an id parsed out of the first response, and the JSON expectation
(`name == laptop`) verified it.

Scan: `CORS allows any origin`, no CSP, no framing protection, `X-Powered-By`
advertised - the normal state of a mock server, and a useful reminder that a
mock must not be deployed as-is.

## What these runs changed in the tool

Two real defects surfaced while doing this, both fixed before the runs above:

1. **Stage plans died at the worker boundary.** `worker_threads` structured-clones
   its input, so a `StagePlan` instance arrived as a plain object and every
   staged run through `--workers` silently produced zero requests. Workers now
   rebuild the plan from `scenario.stages`, and a regression test covers it.
2. **Survival analysis counted warm-up as a break.** The first second of a run
   is connection setup and JIT, so a slow first second was being reported as
   "broke at 800 req/s" on a run that later held 15k. The analysis now skips the
   warm-up second and requires two consecutive unhealthy seconds before calling
   a break, which is why the `json-server` run reads `stable` and the static run
   reads `collapsed`.
