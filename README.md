# QE Bridge

Convert Karate API tests into a Playwright TypeScript project and trace each generated assertion back to its source.

[![CI](https://github.com/Maharshi-Java/qe-bridge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Maharshi-Java/qe-bridge/actions/workflows/ci.yml)
![Node.js 24](https://img.shields.io/badge/Node.js-24-417E38)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6)
![React](https://img.shields.io/badge/React-20232A)
![Playwright](https://img.shields.io/badge/Playwright-28774B)

A migrated suite can compile even when it skips a scenario or checks the wrong response. QE Bridge shows which steps translated, which assertions matched their request stage and which dependencies still need attention. **Deterministic conversion runs locally without an API key.**

[Quick start](#quick-start) ? [Project migration](#migrate-a-project) ? [Documentation](docs/README.md) ? [Contributing](CONTRIBUTING.md) ? [Security](SECURITY.md)

![Single File Migration compares the Karate source with generated TypeScript and reports two matched assertions](docs/images/single-file.png)

## Quick start

Use Node.js 24 and npm 11. From the repository root, install the locked dependencies, compile the workspaces and start the local API.

```sh
npm ci
npm run build
npm start --workspace @qe-bridge/backend
```

In a second terminal at the repository root, start the React workspace.

```sh
npm run dev --workspace @qe-bridge/frontend
```

Open [QE Bridge](http://127.0.0.1:5173). If the backend appears offline, check [API health](http://127.0.0.1:3000/api/health) and the first terminal.

### Try a two-assertion conversion

1. Select **Single File Migration** ? **Upload files** and choose [get.feature](samples/karate/get.feature).
2. Leave **Deterministic Only** selected and click **Convert**.
3. Open **Assertions**. Select either row to inspect its source and generated lines. Expect **2/2** matched and **0** unresolved for this sample.

The scenario checks the HTTP status and the ID returned by the same request.

```gherkin
Given path 'items', 1
When method get
Then status 200
And match response.id == 1
```

The corresponding [generated test](samples/playwright/get.spec.ts) checks the status, reads the JSON once and accesses the ID through a helper.

```ts
const response9 = await request.get(url9.href);
expect(response9.status()).toBe(200);
const body9: unknown = await response9.json();
expect(readField(body9, ["id"])).toEqual(1);
```

This example uses a fictional destination. **Structural parity does not prove runtime equivalence.** QE Bridge does not execute the migrated tests.

You can also paste Karate, convert independent files together, supply referenced helpers, or edit and revalidate generated TypeScript. For a terminal-only example, run `npm run --silent convert -- samples/karate/get.feature` to print the candidate test.

## Migrate a project

1. Choose **Complete Project Migration** and import a sanitized folder or ZIP. Remove local environment files and authentication state before packaging.
2. Select **Analyze project**. Inspect the file inventory, missing references, cycles and suggested migration order.
3. Supply missing dependencies when prompted. Choose **Standard Playwright**, **API Client** or **Fixture-Based** and convert eligible files.
4. Validate the candidate, compare source and generated mappings, and review outstanding findings. Revalidate after edits.
5. Preview the ZIP inventory. An incomplete review package requires acknowledgment. A review-completed package requires current validation and review evidence. Security restrictions apply to both.

![Project analysis asks for a missing JSON file and shows local security decisions and inventory counts](docs/images/project-analysis.png)

In this example, [unresolved.feature](samples/karate/unresolved.feature) references a missing `demo.json`. Supply the intended sanitized file or leave the dependency unresolved. Guessing its contents could change the test.

## How it works

```mermaid
flowchart TD
  A[React and Monaco workspace] --> B[Local Express API]
  B --> C[Scan input and parameterize supported literals]
  C -->|Blocked| D[Correct locally and rescan]
  D --> B
  C -->|Single file| E[Deterministic converter]
  C -->|Project| F[Inventory and dependency graph]
  F --> E
  E --> G[Static validation]
  E -.->|Eligible assertions with consent| H[Optional Groq assistance]
  H --> I[Check suggested mappings]
  I --> G
  G --> J[Inspect mappings and outstanding findings]
  J -->|Project| K[Review and export checks]
```

- **Deterministic conversion** uses the [conversion core](packages/conversion-core/src) to translate supported syntax. Unsupported behavior stays visible. Check the [capability matrix](docs/reference/CONVERSION-CAPABILITY-MATRIX.md) for coverage.
- **Optional Groq assistance** requires server enablement, explicit consent and approved input. Only eligible unresolved assertions can receive assistance. [Configuration and verification](docs/reference/MIGRATION-REFERENCE.md#optional-groq-assistance)
- **Local parameterization** replaces supported sensitive literals with required environment references in a working copy. Parameterized migrations stay local. Provide values outside the repository in an authorized environment. [Security and recovery](docs/security/SECURITY-BLOCKER-WORKFLOW.md)
- **Review gates** can keep a test skipped even with every assertion mapped. Check destination mappings, helper behavior and unresolved items before making any change to a skip.

## Verification and roadmap

The last recorded local regression run passed **476 Vitest checks** and **31 Playwright UI tests**. These check QE Bridge itself. See the [verification record](docs/PROGRESS.md#phase-6-local-verification) and [test commands](CONTRIBUTING.md#verify-a-change).

The current MVP covers conversion, static validation, human review and ZIP export. Future work includes controlled runtime verification. Arbitrary JavaScript, Java helpers and unverified caching lifecycles can require manual migration.

[Single-file guide](docs/guides/SINGLE-FILE-MIGRATION.md) ? [Project guide](docs/guides/COMPLETE-PROJECT-MIGRATION.md) ? [API and migration reference](docs/reference/MIGRATION-REFERENCE.md) ? [Change history](CHANGELOG.md)
