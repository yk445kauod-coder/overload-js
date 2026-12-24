# Contributing

Thanks for looking. Most of these projects are maintained by one person, so a
short, specific report is worth more than a large unreviewed patch.

## Before you start

- Open an issue for anything larger than a typo. Say what you expected, what
  happened, and how to make it happen again.
- Small fixes can go straight to a pull request.

## Running it

```bash
npm install
npm test                      # 64 tests, no browser needed
npm run test:browser          # needs Chromium: npx playwright install chromium
npm run bench                 # local generator throughput
```

Setup and run instructions live in the README. If they are wrong or missing,
that is a bug: open an issue and say which step failed.

## Adding things

- **A provider:** one file in `src/agent/providers/` exposing `complete()`, plus
  a line in the factory and a test with the mock transport.
- **A scan rule:** a function in `src/pentest/passive.js` or `active.js` that
  returns `finding({...})`. Rules must be read-only, budget-aware and carry a
  remediation and a reference.
- **A report format:** a writer in `src/report/`, wired through
  `writeReports()`.

## Pull requests

- One change per pull request. Two unrelated changes belong in two pull requests.
- Keep the existing style. Do not reformat files you did not otherwise touch.
- Say what you tested and how. "Not tested" is an acceptable answer when it is
  the truth.
- Never commit a credential, a customer record, a production dump or a
  screenshot of one.

## Issues

- **Bug:** version or commit, steps, expected result, actual result.
- **Feature:** describe the problem you have, not only the solution you want.

## Licence

By contributing you agree your work ships under the licence in `LICENSE`.
