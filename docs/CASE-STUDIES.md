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

## 3. `html5-boilerplate` (h5bp) served by the same static handler

The most widely used HTML starter there is: a page, a stylesheet and icons.
Three steps, 100 → 500 → 1000 users, budget p95 250 ms and 2% errors.

```
$ overload run h5bp.yaml --workers 4
  139265 requests  10398 req/s
  page    48535   385 err  p95 2895 ms
  css     45841     0 err  p95  133 ms
  icon    44889     0 err  p95  133 ms

  SLO gate: passed
    ok   p95 latency: 145 (limit <= 250)
    ok   error rate: 0.28 (limit <= 2)
  survival: degraded, held 15775 req/s, broke at 14717 req/s
```

**Reading it:** the CSS and icons stay flat at 133 ms while the HTML step climbs
to 2.9 s. The difference is the `contains` check: the page step reads and scans
the body, the other two only count bytes. At 1,000 users the generator itself
starts paying for that comparison, which is why the page step is the one that
errors (385 of 48,535, all timeouts at 6.2 s).

A first run of this scenario failed every page request with a 200 status: the
expectation said the body contains `html5-boilerplate`, and the starter ships an
empty `<title>`. The tool reported 100% errors on a healthy server, which is the
correct behaviour - a wrong assertion is a bug in the test, not in the target.

The scan is unremarkable in the useful sense: no CSP, no framing protection, no
`X-Content-Type-Options`, and a public `robots.txt`.

## 4. Express `examples/hello-world`

The reference example of the framework, unchanged, on the same machine.

```
$ overload run express.yaml --workers 4
  167713 requests  14833 req/s
  hello   167713  1033 err  p95 97.7 ms  p99 3297 ms  max 7035 ms

  SLO gate: passed
    ok   p95 latency: 97.7 (limit <= 250)
    ok   error rate: 0.62 (limit <= 2)
  survival: collapsed, held 19046 req/s, broke at 15921 req/s
```

**Reading it:** 14.8k req/s with a p95 of 98 ms looks healthy, and the SLO gate
agrees. The p99 of 3.3 s and the `collapsed` verdict are the honest part: at
1,000 concurrent clients the tail never comes back, so the same run that passes
the gate also tells you the ceiling is near. That is the argument for reporting
both a gate and a survival verdict instead of one number.

Scan: `X-Powered-By` advertised (true of Express by default), no CSP, no framing
protection, no rate limiting - a framework default, not a vulnerability.

## Summary

| Target | Throughput | p95 | Verdict |
|---|---|---|---|
| MDN beginner-html-site (static) | 4,599 req/s | 663 ms | collapsed |
| html5-boilerplate (static, 3 assets) | 10,398 req/s | 145 ms | degraded |
| Express hello-world | 14,833 req/s | 98 ms | collapsed |
| json-server (JSON API) | 12,254 req/s | 51 ms | stable |

All four ran on the same container, with the target and the generator sharing
its CPU. The numbers rank the targets honestly against each other; they are not
a capacity plan for any of them.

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
