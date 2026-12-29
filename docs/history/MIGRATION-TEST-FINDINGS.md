# QE Bridge migration test report and improvement backlog

[Single-file guide](../guides/SINGLE-FILE-MIGRATION.md) · [Project guide](../guides/COMPLETE-PROJECT-MIGRATION.md)

**Security follow-up.** F5 and the original blocked-title observations below describe the earlier build. The exact title and Basic checks comment now pass. See [current security behavior](../security/SECURITY-BLOCKER-WORKFLOW.md). The F1–F4 observations below are historical. Regression tests now cover failed request stages, destination invalidation, missing settings and scenario-local helper names. See [the updated project workflow](../guides/COMPLETE-PROJECT-MIGRATION.md#supply-additional-inputs-after-analysis).

**Assessment:** The simple standalone and linked-helper controls worked. The supplied style of Conduit login migration is unreliable in both modes. Prioritize request/response correctness and scope before runtime work. Keep incomplete tests skipped. This investigation changed documentation only.

## Evidence and boundaries

| Verification | Observed result |
|---|---|
| `npm run build -- --force` | TypeScript workspace compilation passed |
| `npm run lint` | ESLint passed |
| `npm test -- --maxWorkers=2` | 199 tests passed across 18 files |
| `npm run test:ui --workspace @qe-bridge/frontend` | 23 browser tests passed, including the production frontend build in the Playwright setup |
| Additional local HTTP experiments | Built Express app on a temporary loopback port, provider configuration empty. Results below are separate from the 222 automated tests. |
| Additional browser walkthrough | Built frontend in Edge with browser API traffic forwarded to the temporary real Express instance. Local origin headers adapted for this setup. Exercised blocked single-file analysis and folder import through review start and export preview. |

The automated UI suite uses intercepted responses and local services. It covers multi-file selection, failure recovery, AI consent and mock failures, editing, copy and downloads, folder and ZIP imports, dependencies, conversion, review, ZIP evidence and security recovery. The additional browser walkthrough did not independently exercise every button, ordinary CORS deployment, completed approval or real external services. The new exploratory cases are documented reproductions, not permanent automated tests.

All examples used synthetic inputs, including an adapted Conduit flow. No credentials, live Groq calls, target HTTP calls, generated scripts or imported helpers were executed. No real Conduit project archive was supplied. Findings about helper contracts refer to the constructed example. No accessibility certification, production security assessment or runtime parity is implied.

## Observed results

| Case | Result |
|---|---|
| Single-file guide GET | HTTP 200, complete, 5 converted steps, 2/2 matched, 0 unresolved |
| Same GET with simple `assert` instead of `match` | Complete, 2/2 matched |
| Exact user-provided scenario title | HTTP 422 SECURITY_REVIEW, INPUT L2 AUTH_SCHEME with parameterization both on and off |
| Safe GET preceded by `# Basic checks` | HTTP 422, INPUT L1 AUTH_SCHEME |
| Successful GET then dynamic Authorization from `response.token` and another GET | Complete, 8 steps, 3/3 matched. Dynamic Bearer code was emitted. |
| Conduit-shaped single file with unresolved URL and mismatched outline | HTTP 200, incomplete, 0 converted steps, 0/8 matched, 29 unresolved |
| Same case changing URL and outline key only | 17 converted steps, 5/8 matched, 11 unresolved. Requests generated without all required inputs. |
| Standalone PUT depending on unsupported date expression | Incomplete, 2/2 matched, 2 unresolved. PUT emitted without body. |
| Empty map via `def h = {}` and `headers h` | Incomplete, 2/2 matched, 1 unresolved |
| Project guide tagged lookup pair | 1 test, 1 helper, 2/2 assertions and 1/1 dependency matched, STRUCTURALLY_VALID, zero compiler diagnostics |
| Blocked helper title, dependent feature, independent GET | Title file and dependent blocked, independent GET converted. SECURITY_REVIEW, 0/1 dependency matched, 2 known assertions matched, aggregate assertion coverage unavailable. |
| Conduit-shaped project with two login assignments | 1 helper, 0 tests, caller blocked. INCOMPLETE with 0/9 assertions, 0/2 dependencies mapped and zero TypeScript diagnostics. |
| Same project after correcting outline and renaming second scoped result | 1 test, both calls mapped, caller partially converted |

## Highest priority findings

These priorities are recommendations. A generated fragment inside a skipped test is a latent migration error, even when the product visibly marks the file incomplete.

### F1 · High · A failed method can attach an assertion to an earlier response

Append the following to the single-file guide GET after its two checks.

```gherkin
* method head
* status 201
```

Observed one unresolved item and **3/3 matched assertions**. The unsupported HEAD did not produce a request. The generated status 200 and status 201 checks both read `response5.status()`. The test was skipped. As a control, a second supported GET followed by status 200 produced its own second response.

In `packages/conversion-core/src/converter.ts`, a rejected method can exit before a new response is assigned. The prior response remains available. Structural validation can agree with an already incorrect generated baseline.

**Acceptance test:** Start a new request stage even when emission fails. A check dependent on that failed stage must remain unresolved and never count as matched against an earlier response. Retain legitimate repeated assertions in the same stage. Check all profiles and helper bodies.

### F2 · High · Failed URL reassignment can leave the previous destination active

Append these lines to the same baseline.

```gherkin
* url missing
* method post
* status 201
```

Observed a skipped test with a POST using the earlier `https://demo.invalid` base and 3/3 matched assertions. Only one item was unresolved. The URL handler returns on an unresolved expression before replacing the previous base. Reusing an unchanged URL between calls can be legitimate. Reusing it after an explicit failed reassignment is unsafe.

**Acceptance test:** Mark the destination unresolved on a failed reassignment. Suppress the affected executable request and its dependent checks until a fresh valid URL is provided. Keep prior valid requests intact. Never insert a guessed destination.

### F3 · High · Missing body or headers can coexist with full assertion coverage

In the single-file guide, replace the GET method line with the following block.

```gherkin
* def stamp = 'Bio ' + new Date().toISOString()
* request {bio:'#(stamp)'}
* method put
```

Observed a PUT with only the URL, without the intended body. The status and response ID checks still counted as 2/2 matched. In another run, inserting `* def h = {}` and `* headers h` before GET produced one unsupported step. The empty object exercises syntax support. It does not establish the behavior of a nonempty authentication fixture.

**Acceptance test:** Track failed required request settings as a group. Show the missing field or header next to the affected method. Keep unsafe requests non-runnable. Evaluate response mappings against source stages independently from the emitted baseline. Add narrowly typed support for safe dynamic header maps before claiming negative-token coverage. Never execute arbitrary JS during conversion.

### F4 · High · Scenario-local result names conflict across a project file

Create a caller with two separate scenarios, each containing the following steps. Use different scenario titles. Include the helper and configuration below.

```gherkin
* def loginResult = call read('login-helper.feature')
* url baseUrl
* path 'api','user'
* header Authorization = 'Bearer ' + loginResult.authToken
* method get
* status 200
```

`login-helper.feature`

```gherkin
@ignore
Feature: Login
Scenario: Sign in
* url 'https://demo.invalid'
* method post
* status 200
* def authToken = response.user.token
```

`karate-config.js` for this controlled case, with parameterization selected

```js
function fn() {
var config = {};
config.baseUrl = 'https://demo.invalid';
config.conduitEmail = 'demo@example.invalid';
return config;
}
```

| Controlled change | Generated result |
|---|---|
| One caller scenario | One mapped call, one partial test |
| Two caller scenarios, same local variable name | Both calls unresolved, caller BLOCKED, zero tests |
| Rename only the second local variable and its read to `otherLogin` | Both calls mapped, one partial test |

The scope check in `backend/src/link.ts` walks later steps from `stepsOf(file)`. A later scenario's assignment is seen as a bare use of the earlier result. The linker returns no plan. `convert-project.ts` blocks the caller with a generic scope message. This also reproduced without an outline.

**Acceptance test:** Limit reads to the owning scenario and visible Background bindings. Respect shadowing. Preserve distinct login invocations and isolation. Keep unsupported return fields blocked. A missing mapping in one scenario should be reported with its own source and dependency location.

### F5 · High usability impact · Descriptive prose triggers credential quarantine

```gherkin
Feature: Demo
Scenario: Extract the user from bearer token
* url 'https://demo.invalid'
* method get
* status 200
```

The title contains a scheme word followed by an ordinary word. The AUTH_SCHEME rule in `packages/conversion-core/src/security.ts` tests the original line, including prose. The second word satisfies the token-shaped character class. The source never reaches request conversion. The same title blocked a project file and its dependent. **There is no credential in this example.**

**Immediate recovery:** Rename only the descriptive heading in a working copy, for example `Scenario: Read the current user after authentication`. Check selectors. Parameterization alone cannot replace this label. Do not strip real Authorization headers.

**Recommended policy:** Use existing parser location information where available and a conservative fallback for malformed input. Distinguish narrow natural-language labels from credential assignments. Recognize this exact prose case locally. Preserve independent scans for key signatures, opaque credentials, tokens embedded in comments, private keys and other evidence. Do not grant Groq or export permission from a local label decision. Tests should cover title, comment, quoted header, invalid fixture, dynamic reference, real-looking synthetic token and multiple findings on one line. Avoid blanket exemptions for comments or headings.

## Reproducing the Conduit comparison

Use the two-call example above. Add two checks after the first status, comparing `response.user.email` with `conduitEmail` and `response.user.username` with a fictional string using `assert`. In the second scenario, define `newBio` using the same timestamp pattern as F3. Perform PUT with `{user:{ bio: '#(newBio)' } }`, status 200 and a bio comparison. Repeat URL, path and dynamic header for GET, status 200 and the same bio comparison. Append the following outline.

```gherkin
Scenario Outline: Reject <test-case>
* url baseUrl
* path 'api','user'
* headers requestHeaders
* method get
* status 401
Examples:
| testCase | requestHeaders |
| missing token | {} |
```

In single-file mode the 28 step occurrences could not produce complete mapped requests. The extra unresolved outline context brings the count to 29. The input uses `<test-case>` while the table supplies `testCase`. Correct it to `<testCase>`. For a diagnostic copy only, changing `url baseUrl` to the synthetic literal URL together with this correction produced the 5/8 variant. This is not a fix for missing authentication, dynamic payloads or header maps.

In project mode supply the helper and config above. The 0/9 result includes the helper status in addition to the eight caller checks. Fixing only the outline still left the caller blocked. The isolated variable-name experiment identifies another independent cause. Do not interpret the differences as proof that single-file migration is more accurate.

## UI walkthrough and recommendations

Measured in Edge at an 800 CSS-pixel viewport height. Positions are document coordinates after layout, rounded to the nearest pixel. The project page contained the two-file example with review started and preview requested. These are observations from one run, not a formal usability study.

| Measurement | 1280 px wide | 390 px wide |
|---|---:|---:|
| Blocked single-file page height | 1,667 | 2,548 |
| Parameterize and rescan button position | 938 | 1,377 |
| Project review page height | 4,733 | 7,880 |
| Preview package button position | 2,964 | 4,716 |

Neither measured state showed document-wide horizontal overflow. The remediation action was below the initial viewport in both. Project import, analysis, conversion, validation, review start and preview each returned HTTP 200 in this browser flow. That did not complete human approval.

| Priority | Current friction | Proposed change and success criterion |
|---|---|---|
| High | A generic blocking banner offers parameterization even for prose. | Show the first finding, why it blocked, and the applicable action above the fold. For a title, offer Rename label. For dynamic headers, identify the missing binding. |
| High | 29 diagnostics read like 29 independent failures. | Group by first failed prerequisite. Show downstream impact and retain every original source line on expansion. Separate compiler errors, security findings and conversion warnings. |
| High | A skipped test can show every assertion matched. | Display runnable candidate count, unresolved requests, skipped scenarios and response stage beside structural counts. Highlight wrong-stage and omitted-request risks. Never represent static coverage as execution success. |
| High | A blocked caller can produce only a helper. | Show a persistent “0 generated tests” warning and link to the precise failing call, even when the helper compiles. |
| Medium | Analyze has different implications in each mode. | Explain Parse, Scan and parameterize, Analyze dependencies and Convert beside each action. Indicate whether one file or the whole folder will be rescanned. |
| Medium | Users scroll between inventory, validation, review and export. | Provide a compact stage navigator and one visible next action. Collapse completed panels while keeping blockers visible. Test keyboard navigation, focus after an error, and a 390 px viewport. |
| Medium | Uploading several independent features looks like supplying dependencies. | Detect calls and suggest project mode with the required relative paths. Warn before clearing in-memory work. |

## Suggested release checks

1. Add the F1–F5 reproductions to converter, validator, project and browser tests. Include negative controls proving genuine credential patterns still block.
2. Run the two documented controls plus the adapted Conduit caller under all profiles, first from a folder and then a ZIP. Verify the exact generated request and assertion mappings, not just counts.
3. Recheck edited output, missing environment declarations, stale approvals and security-blocked exports. Verify recovery preserves unrelated file results and cannot bypass scanning.
4. Repeat the UI walkthrough with a first-time tester. Record whether they can identify the first blocker and reach the right action without inspecting raw JSON.

These are proposed follow-up checks. No fixes or runtime verification were performed in this documentation task.
