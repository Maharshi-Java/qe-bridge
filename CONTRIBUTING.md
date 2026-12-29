# Contributing to QE Bridge

Start with the [local setup](README.md#quick-start) and [architecture overview](docs/guides/QE-BRIDGE-GUIDE.md#5-understand-the-architecture). The npm workspace root owns the shared lockfile.

## Choose the right workspace

| Change | Start here |
| --- | --- |
| Parsing, expressions, assertions and static checks | [Conversion core](packages/conversion-core/src) |
| API, project linking, review and export | [Backend](backend/src) |
| Editors, file navigation and review screens | [Frontend](frontend/src) |
| Regression cases and browser workflows | [Vitest tests](tests) and [Playwright UI tests](frontend/e2e) |

## Make a focused change

1. Describe a reproducible problem with a minimal synthetic example. Use the [private reporting guidance](SECURITY.md) for security concerns.
2. Create a short-lived branch for one change. For example, `git switch -c fix/outline-labels` creates a branch and switches to it.
3. Add a test that captures the expected behavior. Include an unsupported or unsafe case when changing conversion rules.
4. Keep source IDs, step ordering and assertion targets intact. Report any behavior that cannot be translated. Use mock transports for AI tests.
5. Review changes to [expected Playwright outputs](samples/playwright) against the corresponding [Karate inputs](samples/karate). These files are comparison fixtures. Do not execute them as part of conversion.

## Verify a change

Run from the repository root after `npm ci`. Start with the affected test file, for example `npm test -- tests/converter.test.ts`. Before submitting, run the broader checks.

```sh
npm run build -- --force
npm run lint
npm test -- --maxWorkers=2 --testTimeout=30000
npm run build --workspace @qe-bridge/frontend
npm run test:ui --workspace @qe-bridge/frontend
```

The UI suite uses Microsoft Edge when available at the configured Windows path. Otherwise, install the Playwright Chromium browser with `npx playwright install chromium`. Keep port 4177 free for the test server.

## Submit a pull request

Review `git status --short` and `git diff --cached` locally before committing. Check for credentials, generated artifacts and unrelated files. Summarize the problem, the change, tests actually run and remaining limitations. Use synthetic data in screenshots. Record user-visible changes in the [changelog](CHANGELOG.md).
