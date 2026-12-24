# Rules the scanner follows

`overload scan` exists to check deployments you are responsible for. It is built
around that assumption, not around a disclaimer.

## Consent is a parameter

```js
createScope({ target, authorized: true })
```

Without `authorized: true` every code path throws before the first socket is
opened. There is no environment variable, config file or `--yes` that bypasses
it: the flag is the consent record.

## Boundaries

- **One origin.** The host from the target URL, plus hosts you list explicitly
  in `allowedHosts`. Redirects to another host are not followed by the probes.
- **Read-only methods.** `GET`, `HEAD`, `OPTIONS` by default. The scanner never
  sends a write request, never logs in, never submits a form.
- **Budget.** `maxRequests` is a hard counter; the scan stops and says so
  (`stoppedEarly: true`) instead of finishing its checklist.
- **Pacing.** `delayMs` between probes, 50 ms by default, so an audit does not
  become the outage.
- **No extraction.** Path traversal checks look for a signature (`root:x:0:0:`);
  they do not save the file. SQL injection checks look for database error
  signatures; they do not dump data.
- **Redaction.** Evidence passes through `redact()` before it is stored: long
  tokens and `password=`/`token=` pairs are masked, so a report cannot leak the
  secret it found.

## What it will not tell you

- whether an authenticated user can read another user's data (IDOR),
- whether a role can escalate,
- whether the business logic can be abused (price manipulation, coupon reuse),
- whether a dependency has a known CVE (use `npm audit`, `osv-scanner`).

Those need a human with an account and a threat model. A green scan is not a
security review.

## If you find something in someone else's system

Stop. Do not run the scanner against infrastructure you do not own, even with
"just the passive checks". Report what you saw through the project's
`SECURITY.md` contact instead.
