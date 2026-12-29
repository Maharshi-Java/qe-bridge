# QE Bridge user and developer guide

**Scope** · Local MVP through Sprint 7, including the later assertion fixes and the switch to Groq  
**Last reviewed** · 20 December 2026

QE Bridge helps QA engineers migrate Karate API tests to Playwright TypeScript. It reads a `.feature` file, creates reviewable TypeScript, and reports which original steps and assertions have corresponding output. It can ask Groq for help with a small set of unresolved assertions when both the backend and the user explicitly allow it.

**Start with Deterministic Only.** Review the mappings, skipped tests and unresolved items before deciding whether to enable assistance. QE Bridge never runs the generated tests or calls the API described by a feature during conversion. A valid report establishes structural checks only. A reviewer still needs to verify actual behavior in an approved environment.

## Contents

1. [Install and start](#1-install-and-start)
2. [Walk through a migration](#2-walk-through-a-migration)
3. [Use the frontend](#3-use-the-frontend)
4. [Read the report](#4-read-the-report)
5. [Understand the architecture](#5-understand-the-architecture)
6. [Understand deterministic conversion](#6-understand-deterministic-conversion)
7. [Configure and verify Groq](#7-configure-and-verify-groq)
8. [Resolve incomplete work](#8-resolve-incomplete-work)
9. [Use the REST API](#9-use-the-rest-api)
10. [Use the CLI and core library](#10-use-the-cli-and-core-library)
11. [Protect data and review exports](#11-protect-data-and-review-exports)
12. [Troubleshoot](#12-troubleshoot)
13. [Maintain and test the application](#13-maintain-and-test-the-application)
14. [Delivery history and boundaries](#14-delivery-history-and-boundaries)

## 1. Install and start

Use Node.js 24 and npm 11. Run commands from the repository root, for example `C:\Projects\qe-bridge` on Windows. The deterministic workflow needs no key.

On a fresh checkout, install the locked dependencies and compile the workspaces.

```powershell
npm ci
npm run build
```

**Terminal 1 · backend**

```powershell
npm start --workspace @qe-bridge/backend
```

This builds the backend, loads `backend/.env` if present and starts the loopback server. Open [backend health](http://127.0.0.1:3000/api/health). Expect `ok: true` and `status: "healthy"`. A healthy server with `capabilities.aiEnabled: false` can still convert files.

**Terminal 2 · frontend**

```powershell
npm run dev --workspace @qe-bridge/frontend
```

Open [QE Bridge](http://127.0.0.1:5173). The browser checks backend health and requests a deterministic conversion of the bundled synthetic sample when connected. The sample uses `demo.invalid` so reviewers can inspect a migration without a live target.

Keep both terminals open. Stop a service with Ctrl+C in its terminal. Restart the backend after changing its environment or rebuilding server code. If PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm`.

## 2. Walk through a migration

### First run without AI

Save the following as `item.feature` or paste it into the left editor. The filename shown on the editor tab becomes part of the identifiers. The example assumes the uploaded filename.

```gherkin
Feature: Read an item

  Background:
    * url 'https://demo.invalid'

  Scenario: Check an item
    Given path 'items', 1
    When method get
    Then status 200
    And match response.id == 1
    And match response.id != 4
```

Select **Deterministic Only**, then **Parse** to inspect the source and **Convert** to generate the test. The feature has one scenario, six executable steps and three assertions. The Background runs before the scenario.

| Source line | Karate behavior | Deterministic result |
| --- | --- | --- |
| 4 | Set the base URL | Captured for the next request |
| 7 | Add the path and item ID | Encoded into the request URL |
| 8 | Send GET when the test eventually runs | Emits `await request.get(...)` |
| 9 | Require HTTP 200 | Emits `expect(response8.status()).toBe(200)` |
| 10 | Require ID 1 | Emits an equality check on the JSON body |
| 11 | Require ID different from 4 | Remains unresolved in this mode |

The converter keeps the first five steps, leaves an unsupported-step comment for line 11 and marks the affected test `test.skip`. It does not silently replace the last check with a weaker assertion.

### Compare the two modes

The following results were reproduced on the same source using the local converter and an offline mock provider. The assisted column illustrates an accepted proposal. Live provider output can differ.

| Report value | Deterministic Only | AI-Assisted with an accepted proposal |
| --- | ---: | ---: |
| Scenario executions | 1 | 1 |
| Executable steps | 6 | 6 |
| Deterministic steps | 5 | 5 |
| AI-assisted steps | 0 | 1 |
| Unresolved items | 1 | 0 |
| Matched / original assertions | 2 / 3 | 3 / 3 |
| Structural parity | 66.67% | 100% |
| TypeScript checks | Passed | Passed |
| Semantic verification | Unverified | Unverified |
| Report status | `INCOMPLETE` | `REVIEW_REQUIRED` |
| REST `complete` | `false` | `false` |

The accepted version contains these checks inside a skipped Playwright test.

```typescript
expect(response8.status()).toBe(200);
expect((await response8.json()).id).toEqual(1);
expect((await response8.json()).id).not.toEqual(4);
```

The first two checks came from local rules. Groq can propose the third check. QE Bridge validates the proposal, then emits the approved syntax locally. It keeps the test skipped until a reviewer accepts responsibility for the change. This explains why **100% parity can coexist with `complete: false`**.

### Trace one assertion

Open **Assertions** and find the row for line 11. Click the source and generated line links to highlight the matching code. In **Report JSON**, find the original assertion and join it to its origin using both `stepId` and `executionId`.

```json
{
  "stepId": "item.feature:feature:1:step:11",
  "executionId": "item.feature:feature:1:scenario:6",
  "origin": "AI_ASSISTED",
  "generatedLines": [11],
  "assistedLines": [11]
}
```

This is an excerpt from `report.origins` for the accepted example. The two line numbers happen to be equal here. Generated lines commonly differ from source lines because of imports, helper functions, comments and expanded Examples rows.

## 3. Use the frontend

### Work with files

| Control | Behavior |
| --- | --- |
| **Upload files** | Reads local UTF-8 `.feature` files into browser memory. The first upload normally replaces the untouched demo. Review any file warnings. |
| File tabs | Switch between independent source text, generated code, errors and results. Closing a file asks for confirmation. |
| **Parse** | Sends the selected source to the local parser. Shows scenario and step counts and unknown-step locations. |
| **Convert** | Converts the selected file using the selected mode. |
| **Convert all** | Submits open files sequentially and retains successes, incomplete results and failures separately. Inspect each tab after completion. |
| **Retry** | Repeats the failed action manually. Check the mode before retrying. |
| **Reconnect** | Checks the local server again after an outage. |

Open up to five files. Use unique names such as `catalog.feature` and `orders.feature`. Names are compared case-insensitively. The normal source limit is 64 KiB per file. Empty content, invalid encoding, oversized files and unsafe or duplicate names require correction. The application does not follow folders or fetch referenced features.

### Edit and validate

1. The left Monaco editor holds the editable Karate source. Editing it clears that file's previous output and report immediately.
2. The right Monaco editor shows generated Playwright TypeScript. It starts read-only. Choose **Edit** before changing it. **Lock** returns to read-only mode.
3. Editing output changes the state to **Unvalidated**. Choose **Revalidate** to submit the original source and edited TypeScript. This action never calls Groq.
4. Review compiler errors in **Diagnostics** and follow the generated line links. Check assertion mappings again after every edit.
5. Revalidation reconstructs the deterministic baseline from the original input. The initial conversion origins remain visible. A manual repair or an earlier AI supplement may still need manual mapping review.
6. Converting again can replace edited output. Save changes first.

The browser keeps files in memory. Refreshing or closing the page clears the workspace. Monaco's editor code, language highlighting, font and worker are bundled locally. On smaller screens the two editors stack vertically.

### Review and export

- **Summary** shows scenario executions, deterministic and assisted work, unresolved count, assertion coverage, compiler state and semantic verification.
- **Assertions** shows original syntax, filename, locations, classification, origin and validation notes. A single assertion can link to multiple generated checks.
- **Unresolved** shows the item ID, scenario, source, reason, eligibility and requested manual action. It distinguishes deterministic gaps, AI rejections and remaining work.
- **Diagnostics** lists TypeScript errors, conversion warnings and definite or potential duplicate findings.
- **Copy** copies output. **Download** saves a sanitized `.spec.ts` filename. **Report JSON** saves a `.report.json` review artifact. After edits, the report can also include the initial conversion report.

Incomplete, unvalidated or review-required exports prompt for acknowledgment. Acknowledgment only permits export. It does not validate the code or remove skips.

## 4. Read the report

### What the main terms mean

| Term | Meaning | Example |
| --- | --- | --- |
| Step | One executable Karate instruction, including setup and assertions | `Given path 'items'` |
| Assertion | A step that checks expected behavior | `Then status 200` |
| Deterministic step | A step translated successfully by local rules without a model | `method post` becomes an awaited Playwright POST |
| AI-assisted step | An eligible step for which a proposed mapping passed all acceptance checks | A supported scalar inequality gains its missing check |
| Unresolved step | A step with unsupported, partial or failed conversion and no accepted complete repair | A custom Karate command |
| Unresolved item | A specific problem requiring action. It can involve a step, assertion, dependency, duplicate or compiler error | A missing assertion after editing output |
| Origin | How the final step mapping was produced | `DETERMINISTIC`, `AI_ASSISTED` or `UNRESOLVED` |
| Execution | One scenario instance after Background and Examples expansion | The second data row of an outline |

**An unresolved item is a review task.** One step may have several tasks, and a scenario can have a problem without a single responsible step. Do not add the unresolved-item count to the two step-origin counts to deduce total steps.

### Step and assertion classifications

| Step status | Meaning |
| --- | --- |
| `CONVERTED` | The supported mapping was emitted. Inspect origin separately. |
| `PARTIALLY_CONVERTED` | Some useful output exists, but part of the behavior or execution context remains unresolved. |
| `UNSUPPORTED` | There is no supported mapping for the syntax or request setting. |
| `FAILED` | A required condition failed, for example a status check without a prior HTTP response. |

| Assertion classification | Meaning |
| --- | --- |
| `MATCHED` | The expected mapped assertion structures were found in the correct execution and request stage. |
| `PARTIALLY_CONVERTED` | The original mapping was incomplete or some mapped checks changed or disappeared. |
| `MISSING` | A corresponding generated check could not be located for a previously mapped assertion. |
| `UNSUPPORTED` | The original assertion could not be converted or lacked required context. |

Duplicate findings are separate annotations. A **definite duplicate** is an extra identical occurrence of a mapped check in the same context. A **potential duplicate** has distinct source steps or ambiguous ownership. Identical checks after different requests or in different Examples executions are considered separately.

### Counts and parity

`report.scenarios.original` counts source scenarios. `report.scenarios.total` counts executions. `report.steps.original` counts distinct source step IDs. `report.steps.total` counts step occurrences after expansion. A Background step in three executions counts once in the original source and three times in the execution total.

`report.steps.converted` includes both fully deterministic and successfully assisted steps. For the split, inspect `report.origins` and `report.ai.accepted`. `assistedLines` identifies just the added statements when a partial deterministic mapping was preserved.

The validator starts from original assertion occurrences, including repeated Background and Examples executions. A multi-check assertion contributes one occurrence to the denominator.

```text
total = matched + partial + missing + unsupported
structuralCoverage = matched / total
partialCoverage = partial / total
```

Partial checks receive no full-match credit. Duplicates add no coverage. With zero assertions, both ratios are `null` and structural parity displays as **N/A**. The report also calculates parity for each execution. Semantic verification stays `UNVERIFIED` because structural analysis cannot prove that the migrated test behaves correctly against real responses.

### Overall result

| `report.status` | Interpretation and next action |
| --- | --- |
| `STRUCTURALLY_VALID` | The expected structures were found and compiler checks passed. Review the generated test before using it. |
| `INCOMPLETE` | Review `unresolvedItems`, affected scenarios and conversion warnings. |
| `INVALID` | Inspect compiler diagnostics and fix the output. |
| `REVIEW_REQUIRED` | Review accepted AI changes, potential duplicates or a validation pass that omitted type checking. |
| `SECURITY_REVIEW` | Stop and inspect redacted findings. API input screening can also reject the request before conversion. |

The API can return HTTP 200 and `ok: true` for a successful conversion request that still needs work. Check `complete`, `report.status`, `humanReviewRequired` when present, and `unresolvedDependencies` before treating the result as ready for review.


## 5. Understand the architecture

```text
Browser on port 5173
  React workspace → local Monaco editors → review and export
          │ JSON over loopback
          ▼
Express on port 3000
  Host, origin, body, schema, security and workload checks
          │ one independent file at a time
          ▼
conversion-core
  Gherkin parser → tracked steps → deterministic renderer → validation
          │                                   │
          │ eligible item + consent only      │ default path
          ▼                                   │
  Provider interface → backend Groq client    │
          │ constrained proposal              │
          ▼                                   │
  Local checks → tentative merge → revalidate │
          └───────────────┬───────────────────┘
                          ▼
            Code, mappings and report → browser
```

### Where to follow a request

| Component | Responsibility |
| --- | --- |
| [App.tsx](../../frontend/src/App.tsx) | Keeps file revisions, selection, consent, progress, results and errors in React state. |
| [Editor.tsx](../../frontend/src/Editor.tsx) and [Review.tsx](../../frontend/src/Review.tsx) | Manage local Monaco models, markers, navigation and report views. |
| [api.ts](../../frontend/src/api.ts) | Sends typed JSON requests without browser credentials. Health has a 5-second timeout. Processing requests have a 120-second timeout. |
| [server.ts](../../backend/src/server.ts) and [app.ts](../../backend/src/app.ts) | Bind locally, gate requests, assign request IDs, handle routes and sanitize errors. |
| [contracts.ts](../../backend/src/contracts.ts) and [service.ts](../../backend/src/service.ts) | Validate fields and limits, preflight the feature, choose the operation and assemble per-file responses. |
| [Core exports](../../packages/conversion-core/src/index.ts) | Provide shared parsing, conversion, tracking, validation and assistance to callers. |
| [Backend entry](../../backend/src/index.ts) and [groq.ts](../../backend/src/groq.ts) | Read server configuration and implement communication with Groq. |

Parse stops after source analysis. Convert runs deterministic conversion and validation before any optional assistance. Validate rebuilds the deterministic reference and compares submitted TypeScript against it. There is no background worker executing uploaded scenarios. The application needs no database, retrieval index or login service.

## 6. Understand deterministic conversion

A deterministic step has a known translation rule. For example, after a GET, `Then status 200` becomes a Playwright expectation on that specific response. A setup step such as `Given path 'items', 1` contributes to the URL built at the following method. Several steps can therefore point to the same generated line.

### Parse and track

1. [parser.ts](../../packages/conversion-core/src/parser.ts) uses Cucumber Gherkin for structure and analyzes the Karate command in each step. It keeps tags, keywords, line numbers, attached text blocks, tables and unknown steps. A syntactically valid Gherkin step can contain unsupported Karate.
2. [model.ts](../../packages/conversion-core/src/model.ts) defines the intermediate data. Parse errors include `EMPTY_INPUT`, `INVALID_SYNTAX`, `MISSING_FEATURE` and `UNSUPPORTED_RULE`. Fix structural errors before conversion.
3. [tracking.ts](../../packages/conversion-core/src/tracking.ts) identifies features, scenarios, steps and Examples rows. IDs use filename and source positions. Moving a step or renaming a file can change its ID. Keep mappings with the corresponding revision.
4. [converter.ts](../../packages/conversion-core/src/converter.ts) expands each supported Examples row separately. A fresh execution runs Background first, then scenario steps in order. The same Background step ID can occur in many executions. Each occurrence retains source text, resolved values, execution order and generated locations.

For example, a Scenario Outline with two Examples rows and one Background step produces two executions. The Background has one source ID and two execution-specific mappings. If one row fails, inspect its `executionId` and `examplesRowId` before changing the shared step.

### Translation reference

| Karate | Supported behavior and boundaries |
| --- | --- |
| Feature, Scenario, Scenario Outline | Group tests by feature and isolate executions. Use unique static Examples headers and explicit `<name>` placeholders. Dynamic Examples need review. |
| Tags | Preserve ordinary feature and scenario tags. `@ignore` skips tests. Special behavior such as `@setup`, `@env`, `@envnot`, `@parallel` and `@report` requires separate handling. |
| `url`, `path`, `param`, `header`, `request` | Build a URL with encoded segments and request options. Retain the base URL across calls in one execution. Reset request-specific path, parameters, headers and body after a call. |
| `method get/post/put/patch/delete` | Emit an awaited Playwright request and remember its response for subsequent checks. A missing URL or missing prior response can block dependent steps. |
| `def` and JSON | Resolve supported literals, local variables, response fields, indexed values, JSON5-style objects and supported `#(id)` references. Generated variable names include a source line to distinguish declarations. |
| `status`, `match ... ==`, simple `assert` | Check status or supported equality expressions. Preserve whole-object and array comparisons where equality is required. |
| `match ... contains` | Check a supported substring, object subset or array membership. Plain JSON objects can follow the step in a triple-quoted block. Shallow containment does not imply arbitrary recursive matching. |
| `match response contains deep` | Supported multiline plain nested literal objects can use deterministic recursive containment. Complex arrays, dynamic expressions and markers require separate review. Some inline objects qualify for assistance. |
| `match each` | Check every element of a supported nonempty array. Review empty-array expectations explicitly. |
| `match header Content-Type` and `responseHeaders['Content-Type'][0]` | Look up the first header value case-insensitively. Review multi-value requirements. |
| Fuzzy markers | Supported forms include `#string`, `#number`, `#boolean`, `#object`, `#array`, `#[]`, `#null`, `#notnull`, `#present` and `#notpresent`, plus selected optional `##` forms. |

**Missing and null differ.** For `{"id":null}` the field exists and has a null value. For `{}` it is absent. A presence check can accept the former while a missing-field check accepts the latter. Optional markers may permit both. Keep the original marker when reviewing the intended behavior.

[expressions.ts](../../packages/conversion-core/src/expressions.ts) and [assertions.ts](../../packages/conversion-core/src/assertions.ts) restrict expressions and generate checks. Arbitrary JavaScript, wildcard projections such as `response[*].email` and custom predicates such as `#?` cannot be assumed safe or equivalent. Unsupported steps remain visible in the output and report.

### How validation works

[compiler.ts](../../packages/conversion-core/src/compiler.ts) checks syntax and, by default, TypeScript types without emitting or running the file. Diagnostics include codes and generated positions, with source references where identifiable. Check `typeChecked` before interpreting `typeValid`.

[validation-ast.ts](../../packages/conversion-core/src/validation-ast.ts) reads the TypeScript syntax tree. [validate.ts](../../packages/conversion-core/src/validate.ts) compares normalized assertion structures with expected mappings in the correct scenario, request stage and enclosing control flow. Removing a check, changing its expected value or placing it after another request can break the mapping even if the assertion count stays constant. A valid alternative implementation may still require manual review.

## 7. Configure and verify Groq

**The current provider is Groq.** Earlier Sprint 5 notes describe xAI Grok. The current client calls `https://api.groq.com/openai/v1/chat/completions`. Legacy `XAI_*` settings do not configure this client.

### Backend setup

1. Keep the key in `backend/.env`. If the file is absent, copy the root `.env.example` there once. Preserve any existing settings. Never put the key in frontend files or a `VITE_*` variable.
2. Use the settings below. Paste the full secret for the Groq project key into the blank `GROQ_API_KEY` field locally. The key name and masked console preview cannot authenticate a request.
3. Restart the backend and refresh the browser. The backend startup script loads its local environment file. Existing shell environment variables take precedence.
4. Check `GET /api/health`. A true `capabilities.aiEnabled` means local configuration allows assistance. Authentication and model access are checked when a request reaches the provider.

```dotenv
AI_ENABLED=true
GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-20b
AI_TIMEOUT_MS=10000
AI_MAX_RETRIES=1
AI_MAX_INPUT_SIZE=4096
```

The default is `AI_ENABLED=false`. Use exactly `true` to opt in on the server. The alternate configured model is `openai/gpt-oss-120b`. Maximums are 30,000 ms per attempt, two retries and 16,384 input bytes per context. The client limits completion tokens to 2,048 and response size to 32 KiB. Provider access and quotas depend on the account.

### What can be assisted

| Candidate example | Possible outcome |
| --- | --- |
| `match response.id != 4` | A bounded scalar inequality after a valid request may qualify. |
| `match response contains deep { id: 3 }` | A small inline literal object may qualify for a nested subset check. |
| `match response == { id: '#number', tags: '#[2]' }` | A partial mapping may retain the deterministic field check and add an approved fixed-length array check. |
| `match response[*].email contains ...` | Projection and expression semantics may be ambiguous. Leave for manual review. |

Eligibility depends on the complete local context. An unresolved earlier step in the same execution can prevent assistance for later checks. A tag such as `@ai-test` does not force a provider request.

### What leaves the machine and what comes back

1. [assist.ts](../../packages/conversion-core/src/assist.ts) starts with the validated deterministic result. It checks opt-in, classification, eligibility, security findings, request context and size.
2. [candidates.ts](../../packages/conversion-core/src/candidates.ts) limits the available translations. Only the specific syntax, local identifier aliases, required behavior, needed context and approved target form are prepared for that item.
3. The backend sends a constrained chat request with a strict JSON schema. The [provider contract](../../packages/conversion-core/src/provider.ts) expects a candidate mapping with item, step and assertion references, a fragment, statement mappings, warnings and limitations.
4. Local checks reject unexpected fields, wrong or duplicate IDs, secrets, invalid fragments, arbitrary calls, new dependencies and conflicting edits. The proposed structure must match an approved local form. The trusted renderer produces the edit at the unresolved location.
5. The engine revalidates the whole candidate result. A regression rolls back that edit. Accepted changes retain provenance and require human review. The original deterministic output remains available for comparison.

### Verify a request

Use the synthetic example in section 2 only with permission to transmit it. Select **AI-Assisted**, convert and confirm. Open browser developer tools, select **Network**, then inspect the response to `POST /api/convert`. The backend owns the provider connection, so the browser shows the local request.

| Observation | Meaning |
| --- | --- |
| `report.ai.enabled: true`, `attempted: false` | No provider attempt. Inspect `modeWarnings`, eligibility reasons and local rejections. |
| `attempted: true` | The provider was invoked. Check errors or account usage to determine whether the remote service received and processed it. |
| `rejected[].reason: "UNAUTHORIZED"` | Authentication or access failed. No mapping was accepted for that item. |
| `accepted` contains the item | Locate its `stepId` and `executionId` in `report.origins`. Inspect `AI_ASSISTED` and `assistedLines` alongside the corresponding assertion and generated code. |

For independent confirmation, compare the Groq project's usage and last-used information for the correct key around the request time. One conversion can trigger zero, one or several calls because eligibility and retries apply per item. Never share a key or a raw network capture.

## 8. Resolve incomplete work

Start with the earliest unresolved step in each execution. Fix a missing request or definition before tackling the checks that depend on it.

| Item fields | How to use them |
| --- | --- |
| `id`, `stepId`, `assertionId` | Identify the review task and link it to a step and, when applicable, an assertion. |
| `filename`, `sourceLine`, `scenarioId`, `executionId`, `examplesRowId` | Find the exact source occurrence and row. |
| `originalSyntax`, `resolvedSyntax`, `generated` | Compare the source, substituted values and existing partial locations. |
| `category`, `conversionStatus`, `requiredBehavior`, `reason` | Determine what still needs to be preserved. |
| `aiEligible`, `eligibilityReason`, `contextRequirements` | Decide whether the backend can safely prepare an assisted request. Eligibility alone grants no consent. |

**Unsupported step or assertion** — inspect the syntax, supported rules and preceding context. Preserve the intended behavior when simplifying a feature. A cross-file `call`, `callonce` or `read` dependency needs separate review. QE Bridge does not fetch or execute it.

**Partial conversion** — retain the checks already generated. Identify each remaining condition, including array lengths, presence and type requirements. A partial check is insufficient evidence of complete coverage.

**Missing assertion or invalid code** — compare edited output with the original conversion at the correct request stage. Restore missing checks or fix compiler errors, then revalidate. Review duplicate findings separately.

**AI rejected** — read the rejection reason. A rejected mapping leaves the original issue open. A local rejection can occur before a network call. For a provider error, fix configuration or wait for service recovery before a manual retry.

For manual translations outside the supported rules, record the decision in your migration review. Revalidation against the deterministic baseline can still flag those items. Never remove a skip or weaken an assertion just to improve a score.

## 9. Use the REST API

The local base URL is `http://127.0.0.1:3000`. Send plain UTF-8 JSON with `Content-Type: application/json` for POST requests. Supply file contents directly. A filename is metadata, never a filesystem path or URL.

| Method and route | Request | Main response |
| --- | --- | --- |
| `GET /api/health` | No body | Health, request ID and safe capabilities including local AI availability |
| `POST /api/parse` | `filename` and `source` | Indexed feature, scenarios, steps, Examples rows, source positions, diagnostics and summary before expansion |
| `POST /api/convert` | Same fields plus optional mode settings | `generatedCode`, `scenarios`, `steps`, `assertions`, `warnings`, `modeWarnings`, `unresolvedDependencies`, `report`, `summary` and `complete` |
| `POST /api/validate` | `filename`, `source` and `generatedCode` | Reconstructed `baseline` and a fresh validation report for the supplied output. No provider call. |

### Single-file requests

Omitting mode settings selects deterministic conversion. This body also works for parsing.

```json
{
  "filename": "item.feature",
  "source": "Feature: Item\n  Scenario: Read\n    Given url 'https://demo.invalid'\n    When method get\n    Then status 200"
}
```

For explicit assistance, the conversion request must include all three consent fields shown below. Use `synthetic` only for invented data and `approved-sanitized` only for reviewed, approved material. The client cannot select a provider URL or supply credentials.

```json
{
  "filename": "item.feature",
  "source": "Feature: Item\n  Scenario: Read\n    Given url 'https://demo.invalid'\n    When method get\n    Then status 200\n    And match response.id != 4",
  "mode": "ai-assisted",
  "aiOptIn": true,
  "dataClassification": "synthetic"
}
```

A conversion response contains source-level mappings at the top level and validation results under `report`. For example, `assertions` describes emitted mappings while `report.assertions` describes how validation classified them. When assistance is accepted, `deterministic` preserves the earlier result. `summary` gives scenario, step and unresolved counts.

### Try a local deterministic round trip

Start the backend first. This PowerShell example reads a repository sample locally, submits text and sends the returned code back as data. It never executes the Playwright output.

```powershell
$api = 'http://127.0.0.1:3000/api'
$inputFile = @{
  filename = 'get.feature'
  source = Get-Content -LiteralPath 'samples/karate/get.feature' -Raw -Encoding UTF8
}
$options = @{
  Method = 'Post'
  ContentType = 'application/json'
  Body = ($inputFile | ConvertTo-Json)
}
$parsed = Invoke-RestMethod -Uri "$api/parse" @options
$parsed.summary
$result = Invoke-RestMethod -Uri "$api/convert" @options
$result.report.parity
$inputFile.generatedCode = $result.generatedCode
$options.Body = $inputFile | ConvertTo-Json
$checked = Invoke-RestMethod -Uri "$api/validate" @options
$checked.report.typescript
```

### Batch requests

The REST API accepts up to five independent files. Place conversion options on the outer object. For validation, include each file's own `generatedCode`. The frontend's sequential file queue also works with single-file requests.

```json
{
  "mode": "deterministic",
  "aiOptIn": false,
  "files": [
    {
      "filename": "first.feature",
      "source": "Feature: First\n  Scenario: Read\n    Given url 'https://demo.invalid'\n    When method get\n    Then status 200"
    },
    {
      "filename": "second.feature",
      "source": "Feature: Second\n  Scenario: Review\n    * print 'synthetic sample'"
    }
  ]
}
```

A valid batch can return HTTP 200 with mixed per-file results. Inspect each entry in order using its filename and `ok`. The aggregate summary covers total, succeeded, failed, incomplete, scenarios and steps. A malformed envelope can fail before file processing. Files never share variable state.

### Limits and errors

| Limit | Current behavior |
| --- | --- |
| JSON body | 1 MiB, uncompressed. JSON escaping counts toward the whole request. |
| Per file | 64 KiB of source and 256 KiB of submitted TypeScript |
| Names | Unique case-insensitive simple `.feature` names. Avoid paths, URLs and reserved Windows device names. |
| Expansion | At most 100 executions and 500 expanded steps per file, plus an estimated 1,048,576-character expansion limit |
| Concurrent work | Two active processing requests. Batch entries run sequentially. |

Use `requestId` or the `X-Request-ID` header to correlate a response with local logs. A request error has `ok: false` and an `error` object containing a code and safe message, with diagnostics or redacted findings when applicable.

| HTTP status | Typical action |
| --- | --- |
| 400 | Check JSON, fields, nonempty content, filename, mode, opt-in and permitted TypeScript references. |
| 403 / 404 | Verify loopback host, browser origin and route. |
| 413 / 415 | Reduce payload or expansion, or send uncompressed JSON. |
| 422 | Review Karate parse diagnostics or security findings. |
| 429 | Wait for current local conversions to finish. |
| 500 | Retain the request ID and inspect safe server logs. |

A provider authorization failure can be reported inside an HTTP 200 conversion response because deterministic output is still available. Invalid submitted TypeScript can also produce a successful validation request with an invalid report.

## 10. Use the CLI and core library

The [CLI](../../scripts/convert.mjs) converts one local file deterministically. From the repository root, after building, choose an unused output path. Redirection can overwrite an existing file.

```powershell
npm run --silent convert -- samples/karate/get.feature > get.spec.ts
$LASTEXITCODE
```

TypeScript goes to standard output. Review warnings on standard error. Exit code `0` indicates successful conversion, `2` indicates partial conversion and `1` indicates an error. CLI conversion alone does not provide the full validation and assistance workflow.

| Core entry point | Use |
| --- | --- |
| `parseKarate` | Obtain the Gherkin representation and parse diagnostics. |
| `convertFeature` and `convertKarate` | Render an already parsed feature or start from source text. Keep the code and mappings together. |
| `validateConversion` | Validate a conversion or recheck edited code using the original mappings. |
| `migrateKarate` | Run deterministic conversion, validation and optional assistance through the provider interface. |
| `migrateWithGroq` | Backend wrapper that provides Groq configuration and transport. |

For in-memory revalidation, retain the original conversion object. If reloading serialized data, preserve the exact source and original generated code as well. The in-memory baseline associated with the step collection cannot survive JSON serialization.

```typescript
const report = validateConversion(conversion, {
  source: originalKarate,
  originalCode: originalGeneratedCode,
  code: editedTypeScript
});
```

Use `typeCheck: false` only for a syntax-only compiler pass. Library callers can add `secretPatterns` as regular expressions. The REST API restricts accepted request fields and reconstructs its own baseline.

## 11. Protect data and review exports

- Keep this unauthenticated MVP on loopback. The default browser origins are `http://localhost:5173` and `http://127.0.0.1:5173`. `QE_CORS_ORIGINS` configures a comma-separated origin list. CORS cannot authenticate users. Local clients without an Origin header can also reach the API.
- [security.ts](../../packages/conversion-core/src/security.ts) checks for patterns such as credentials, authorization values, passwords, private keys, sensitive environment assignments and personal data. Findings use redacted values with category, location and origin. A clean scan cannot establish permission to share data.
- Keep real customer records, banking details, credentials, environment files and authentication material out of the workspace inputs. Use synthetic or explicitly approved sanitized fixtures. Never bypass a security block by disguising a secret.
- API responses use no-store caching controls. Request logs contain operational metadata such as request ID, operation, status and elapsed time. Uploaded scripts and generated code are held in browser memory. Refreshing or closing the tab can lose work.
- The validator restricts external references, compiler directives and imports in submitted code. Approved generated imports include `@playwright/test` and `node:util`. Passing these checks is insufficient authorization to run a script.
- Downloads, clipboard content and report JSON leave the application's in-memory controls. Reports can contain source excerpts and identifiers even when security findings are redacted. Store and share them only in approved locations.

### Reviewer checklist

- [ ] Match each scenario, Background and Examples row to the intended execution.
- [ ] Check method, destination, encoding, headers, query values and payloads.
- [ ] Verify every assertion's target response, expected value, type, missing-field behavior and array semantics.
- [ ] Review AI-assisted lines, unsupported comments, dependencies, duplicate findings and every `test.skip`.
- [ ] Revalidate edits and inspect both syntax and type diagnostics.
- [ ] Preserve manual decisions and obtain approval before any separate test execution. If permitted, compare known-good synthetic responses with intentionally defective ones to verify that the checks fail for the intended reasons.

## 12. Troubleshoot

| Symptom | What to check |
| --- | --- |
| Backend unavailable | Check the backend terminal and health URL. Confirm ports 3000 and 5173 and the allowed origin. Restart the service and retry manually. |
| AI button disabled | Check `capabilities.aiEnabled`. Verify the location of `backend/.env`, the enable flag, supported model and key configuration. Restart the backend and refresh the frontend. |
| AI enabled but no attempt | The deterministic pass may have finished everything. Otherwise inspect each item's eligibility, security findings and earlier unresolved steps. |
| `AI_DISABLED`, `CONFIGURATION` or `APPROVAL_REQUIRED` | Check server settings, request opt-in and permitted data classification. |
| `UNAUTHORIZED` | Provider returned 401 or 403. Verify full Groq key, project access and model permission locally. Never post the secret. |
| `RATE_LIMIT`, `TIMEOUT`, `NETWORK` or `PROVIDER_ERROR` | Inspect provider access, quota and connectivity. Transient failures have bounded retries. Permanent authorization and validation failures require correction. |
| `INPUT_TOO_LARGE` or `OUTPUT_TOO_LARGE` | Reduce the scope of the item or review manually. Do not send an entire feature as a workaround. |
| `INSUFFICIENT_CONTEXT` or `SECURITY_BLOCK` | Resolve missing prerequisites or use approved sanitized data. |
| `MALFORMED_RESPONSE`, `INVALID_FRAGMENT`, `MAPPING_CONFLICT`, `REVIEW_LIMITATIONS` or `VALIDATION_FAILED` | The candidate failed an acceptance check. Review the preserved deterministic mapping and outstanding behavior. |
| 100% parity with a skipped scenario | Inspect assisted origins, manual skips and non-assertion work. Structural parity covers assertion mappings only. |
| Revalidation changes the counts | The validator compares current code with a rebuilt deterministic baseline. Compare the initial report with the current one before interpreting the difference. |

## 13. Maintain and test the application

Run these commands from the repository root as appropriate. Automated provider tests use mocks. No real Groq key or paid call is needed.

| Command | Purpose |
| --- | --- |
| `npm run build -- --force` | Rebuild TypeScript projects and check project references. |
| `npm run lint` | Check the repository's ESLint rules. |
| `npm test` | Run Vitest regression tests, including core, backend and frontend coverage. |
| `npm run test:watch` | Repeat relevant tests during development. |
| `npm run build --workspace @qe-bridge/frontend` | Produce the Vite production bundle with local Monaco assets. |
| `npm run preview --workspace @qe-bridge/frontend` | Preview the built frontend. Keep the backend running for local API use. |
| `npm run test:ui --workspace @qe-bridge/frontend` | Run Playwright UI tests with mocked API responses and a supported browser installation. |

### Reference fixtures

These deterministic results were checked locally while preparing the guide. Counts include expanded executions. The files are in [samples/karate](../../samples/karate). Review corresponding expected output where available in [samples/playwright](../../samples/playwright).

| File | Executions | Expanded step mappings | Matched / original assertions |
| --- | ---: | ---: | ---: |
| `get.feature` | 1 | 5 | 2 / 2 |
| `multiple.feature` | 3 | 11 | 3 / 3 |
| `advanced.feature` | 4 | 65 | 26 / 26 |
| `unresolved.feature` | 2 | 9 | 1 / 4 |

The unresolved fixture has one partial and two unsupported assertions, plus seven unresolved items in total. Use it to check that the review process includes issues beyond assertion counts. These checks analyzed generated code without running the generated tests.

## 14. Delivery history and boundaries

| Stage | Delivered capability |
| --- | --- |
| Sprint 0 | npm workspaces, strict TypeScript, checks, sample directories and smoke tests |
| Sprint 1 | Gherkin parsing, Karate step analysis, source lines and structured errors |
| Sprint 2 | Deterministic API conversion, Playwright output, warnings, expected fixtures and CLI |
| Sprint 3 | Background, multiple scenarios, outlines, tags, references, advanced matches and per-execution tracking |
| Sprint 4 | Compiler and syntax-tree validation, structural parity, duplicate detection, secret scanning and unresolved-item records |
| Sprint 5 | Optional selective provider workflow, mock transport, constrained merging, rollback and human review |
| Sprint 6 | Loopback REST API, strict contracts, request limits, batch results and safe errors |
| Sprint 7 | React and Monaco workspace, uploads, conversion modes, review, editing, revalidation and downloads |
| Subsequent updates | Additional multiline assertion support and migration of the active provider from xAI Grok to Groq |

See [PROGRESS.md](../PROGRESS.md) for the implementation timeline, historical test runs and sprint-specific limitations. Earlier provider instructions describe their release dates. Use section 7 for the current backend.

The application targets local API-test migration. It does not provide unrestricted Karate execution, cross-file dependency resolution, automatic proof of equivalent behavior, persistent project storage, a hosted multi-user service or automatic execution of generated tests. The final migration decision stays with the reviewer.
