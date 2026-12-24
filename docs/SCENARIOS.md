# Scenario reference

A scenario is YAML or a JS module. Everything is validated before the run starts,
with the step name in the error message.

## Top level

| Key | Meaning |
|---|---|
| `name` | required, appears in every report |
| `config` | target and transport settings (below) |
| `users` | concurrent clients, closed model |
| `rate` | arrivals per second, open model |
| `duration` | how long to run (`30s`, `2m`, `500ms`) |
| `stages` | ramp plan, replaces `users`/`duration` |
| `iterations` | stop each user after N flows (default: until the deadline) |
| `thresholds` | SLO gate, see below |
| `adapter` | `http` (default), `ws`, `browser`, `agent` |
| `steps` | required, non-empty |

## config

| Key | Default | Meaning |
|---|---|---|
| `baseUrl` | - | every relative url resolves against it |
| `headers` | `{}` | sent on every request |
| `timeout` | `10s` | per-request timeout |
| `followRedirects` | `true` | manual redirect policy, capped by `maxRedirects` |
| `verifyTls` | `true` | set `false` only for a lab |
| `keepAlive` | `true` | reuse sockets |
| `maxSockets` | unlimited | per-process socket pool |
| `thinkTime` | `0` | number, duration string, or `{min,max}` |
| `flow` | `ordered` | `random` picks one weighted step per iteration |

## Steps

```yaml
- name: add to cart
  method: POST
  url: /api/cart
  headers: { authorization: "Bearer {{token}}" }
  body: { productId: "{{firstProduct}}" }
  expect:
    statuses: [200, 201]
    contains: "cart"
    json: { path: id, equals: 7 }
  capture: { cartId: id }
  thinkTime: 400ms
  weight: 3
  onFailure: continue   # or stop
```

A step is a success only when the status is in `expect.statuses` and the
optional `contains`/`json` checks pass. Anything else is recorded as an error
with the status attached, so the report can separate `500`s from timeouts.

`capture` stores a value from the parsed JSON body in the user's context;
`{{name}}` interpolates it into later urls, headers and bodies. Values are
per-user, so a captured cart id never leaks between virtual users.

## Stages

```yaml
stages:
  - { duration: 30s, target: 50 }
  - { duration: 60s, target: 400 }
  - { duration: 30s, target: 0 }
```

`target` is a user count. Use `rate` instead of `target` to ramp arrivals per
second in the open model. The engine reconciles the plan every 250 ms: it spawns
missing users and asks surplus ones to finish their current flow and exit.

## Thresholds

```yaml
thresholds:
  p95: 400        # ms, max
  p99: 900        # ms, max
  errorRate: 1    # percent, max
  minRps: 300     # requests per second, min
  minSuccessRate: 99
```

Each configured check is reported separately, pass or fail. `--fail-fast` turns
a failed gate into exit code 1.

## Browser steps

`action: browser`, `params.op` is one of `goto`, `click`, `fill`, `type`,
`press`, `waitFor`, `waitForUrl`, `evaluate`, `reload`.

```yaml
- name: open the shop
  action: browser
  params: { op: goto, url: /, waitUntil: load }
```

`goto` and `reload` attach the browser's own navigation timing (`ttfb`,
`domContentLoaded`, `load`, `transferSize`) to the step result.

## Agent steps

`action: agent` calls the configured provider once per step. The provider and
its budget live in `config`:

```yaml
adapter: agent
config:
  baseUrl: https://shop.example.com
  provider: openai        # openai | anthropic | ollama | mock
  model: gpt-4o-mini
  goal: reach the checkout page
  maxStepsPerUser: 8
  maxRequests: 300
  maxTokens: 200000
  allowedMethods: [GET, POST]
  allowedHosts: [cdn.example.com]
```

`mock` is deterministic: it walks `mockPaths` (or a `mockPlan` of actions) and
is what the test suite uses, so the full loop runs in CI without a token bill.
