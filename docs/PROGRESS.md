# Sprint 0 - Complete

Initialized three npm workspaces with strict TypeScript, ESLint, Vitest,
a lockfile, environment and ignore files, sample directories and setup documentation.

## Verification

Verified on Windows with Node.js 24.22.1 and npm 11.19.1.

- `npm ci` passed with zero reported vulnerabilities.
- `npm run build -- --force` passed for all workspaces and tests.
- `npm run lint` passed.
- `npm test` passed one smoke test verifying the local conversion-core link.

## Limitations

The entry points are empty. There is no running server, UI, conversion logic
or AI integration. The smoke test covers workspace linking only.
Sample directories contain placeholders. No Sprint 0 blockers remain.

# Sprint 1 - Complete

The conversion-core package exports parseKarate(source) and typed intermediate
models. Cucumber Gherkin parses the structure. Karate command analysis retains
step keywords, text, tables and doc strings. Features, backgrounds, scenarios,
tags, outlines and Examples rows retain one-based source lines.

Successful results contain a feature and warnings. Unknown steps stay in order
with an UNSUPPORTED_STEP warning. Failures contain errors with a code, message,
line and column. Synthetic GET, POST, guest login and multi-scenario fixtures
are in samples/karate.

## Verification

- Forced strict TypeScript build and ESLint passed.
- Vitest passed 9 tests across 2 files, including the workspace smoke test.
- The compiled npm package parsed the GET fixture through its public export.

## Limitations

Command recognition covers a subset of Karate and does not validate expressions
or execute steps. Gherkin permits free-form descriptions. Rule sections return
an explicit error. Outlines remain unexpanded. Code generation and AI integration
are outside Sprint 1. No blockers remain.

# Sprint 2 - Complete

Added deterministic API conversion and a local CLI. Each scenario includes
its Background. Requests retain the base URL and reset paths, query parameters,
headers and bodies after each call. Supported verbs are GET, POST, PUT, PATCH
and DELETE. Basic def declarations, literal bodies, status checks, equality
and simple string, number, boolean, object, array and null checks are covered.

Unsupported steps produce warnings with source lines. Incomplete output has a
file banner and skips affected tests. Parse errors remain separate. See the
README for CLI usage and exit codes.

## Verification

- Strict TypeScript build passed, including five expected Playwright outputs.
- Vitest passed 26 tests in 3 files. ESLint passed.
- CLI smoke checks passed for complete, incomplete and missing input.
- No requests were sent to the synthetic demo URLs.

## Limitations

Scenario Outlines, tables, embedded expressions, arbitrary JavaScript and
complex match patterns require manual conversion. Body access assumes JSON
responses. Use simple scalar path segments, parameters and headers. Generated
tests need review against a real API before use. No AI or frontend changes.

# Sprint 3 - Complete

The converter expands static Scenario Outlines in Examples block and row order.
Each execution has its own Background, variables and request state. Feature,
scenario and Examples tags become Playwright tags. @ignore produces a skip.
The parser continues to return the original unexpanded source model.

Supported mappings include nested variable references, JSON5 request objects,
quoted #(...) references, simple bare variable values, JSON doc strings,
response header values, shallow contains, non-empty array match each and
common type, presence and null markers. Exact object checks reject extra keys.
Optional type checks allow missing or null fields. Array containment compares
whole values and consumes matched entries.

## Conversion records

convertKarate(source, filename?) and convertFeature(feature, filename?) retain
the original output fields. Pass a filename for cross-file identity. The default
is <memory>. Source IDs use the filename and one-based source lines and change
if those locations move. An executionId distinguishes each expanded row.
Background steps share source IDs across executions.

- scenarios records tags, Examples metadata, execution IDs, status and reasons.
- steps records original step data, resolved text, source IDs, execution order,
  status, reasons and one-based generatedLines in the final spec.
- assertions links status, assert and match checks to their steps and executions.
  A partial check stays partial even if some assertions were emitted.
- unsupported, partiallyConverted and failed group the unresolved step records.
  Scenario-level issues also appear in scenarios and warnings. Incomplete output
  skips affected tests and keeps complete scenarios available.

## Verification

- npm run build -- --force passed, including seven expected Playwright specs.
- npm test passed 38 tests across four files, including earlier regressions.
- npm run lint passed.
- CLI checks returned 0 for advanced.feature and 2 for unresolved.feature.
- Generated output was compared and type-checked. Live API behavior was not tested.

## Limitations

Static Examples require unique plain headers and explicit angle-bracket
substitution. Dynamic Examples, evaluated columns, arbitrary JavaScript,
complex JSONPath, executable predicates, deep contains variants and unsupported
markers remain unresolved. Special setup, environment, parallel and report
tags require review. Header matching uses case-insensitive names and the
first value for match header. Response body access assumes JSON. No AI,
frontend or backend API changes were made.

# Sprint 4 - Complete

## Validation and revalidation

Call validateConversion(conversion) on a successful conversion from
@qe-bridge/conversion-core. To validate edits, pass the original conversion
and { code: updatedCode } as the second argument. Pass { typeCheck: false }
for syntax only. The default performs strict TypeScript checks against local
Node and Playwright declarations. Compiler errors carry numeric codes and
one-based generated positions. Zero denotes a diagnostic without a file
location. Source attribution is best effort.

Each call builds a fresh compiler program and AST comparison. No generated
code is emitted or executed. The in-memory conversion retains its original
source and baseline through a weak reference keyed by the step collection.
For persisted results provide source and originalCode in the options. Without
the full source, validation scans available mapped text and blocks AI eligibility.

## Assertion coverage

Source records are counted per execution. An assertion in Background counts
once per scenario execution, including each static Examples row. The report
also counts distinct scenario and step IDs before expansion. Generated checks
are matched to the original mapped AST within a titled test and HTTP request
stage. Normalization ignores trivia, quote style and redundant parentheses.
One source assertion may require several generated checks. A partial original
mapping cannot become matched merely because some checks are present.

- Structural coverage = matched / total expanded source assertions.
- Partial coverage = partial / total expanded source assertions.
- The denominator includes missing and unsupported assertions. Both fractions
  are null for zero assertions. Duplicate checks do not increase coverage.
- The report includes per-execution coverage. Semantic verification stays
  UNVERIFIED. Structural similarity cannot establish behavioral equivalence.

A repeated mapped check without a distinct source in the same context is a
definite structural duplicate. Distinct source steps or ambiguous ownership
produce potential duplicates. Changed setup, request stages, helper code or
execution order can require review even with full structural coverage.

## Unresolved items and security

Items include stable IDs, source and row context, original and resolved syntax
where available, status, generated locations, required behavior, reasons,
minimal context requirements and eligibility. Only bounded response checks
with valid local context can be candidates for later review. Security findings,
missing dependencies, failed checks and incomplete context restrict eligibility.
No AI calls, external sharing or secret storage were added.

scanSecrets uses deterministic credential, token, key, password, environment
and personal-data patterns plus optional secretPatterns supplied as RegExp
objects. Findings contain rule category, origin and line only, with a redacted
placeholder. A finding suppresses source snippets and compiler messages in
the report. Original conversion objects still contain source and generated
text. Do not treat them as sanitized. Pattern scanning can miss secrets and
produce false positives. A clean report is not permission to share data.

## Verification and limits

- npm run build -- --force passed, including seven expected Playwright specs.
- npm test passed 54 tests in five files, including 16 validation tests.
- npm run lint passed.
- A controlled mock status check accepted 200 and rejected 404. Generated
  programs and live API requests were not executed.
- Validation targets the converter's Playwright test, expect and helper shapes.
  Arbitrary rewrites, aliases and renamed tests may require manual remapping.
  Structural comparison is conservative and does not prove runtime behavior.
  Revalidation does not replace unsupported source mappings or regenerate code.

# Sprint 5 - Complete

## Optional backend assistance

The existing deterministic converter and CLI remain unchanged at their public
entry points. The backend exports migrateWithGrok(source, options). Set
options.filename locally and provide dataClassification only for synthetic
or explicitly approved sanitized data. Accepted values are "synthetic" and
"approved-sanitized". A caller must verify that classification before use.
The core exports migrateKarate, AIProvider and MockAIProvider for injection.

Configure the backend process environment. No credentials belong in the repo.
The example file is a template and is not loaded automatically.

| Variable | Default | Meaning |
| --- | --- | --- |
| AI_ENABLED | false | Only the exact string true enables assistance |
| XAI_API_KEY | unset | Required only for live requests |
| XAI_MODEL | grok-4.7 | Configurable Grok model ID |
| AI_TIMEOUT_MS | 10000 | Per attempt including response read, capped at 30000 |
| AI_MAX_RETRIES | 1 | Transient failures only, capped at 2 |
| AI_MAX_INPUT_SIZE | 4096 | UTF-8 bytes of per-item context, capped at 16384 |

Verified the official [Responses API](https://docs.grok.com/developers/rest-api-reference/inference/responses),
[structured outputs](https://docs.grok.com/developers/model-capabilities/text/structured-outputs)
and [model identifiers](https://docs.grok.com/developers/models) during implementation.
The transport uses Node fetch, POST https://api.grok.com/v1/responses, bearer
authentication, store=false, a strict text.format JSON schema and no redirects.
No SDK was added. Provider availability and account access were not tested live.

## Scope, provenance and safeguards

Parsing, deterministic conversion and full validation precede provider selection.
Each eligible request uses local aliases for item, step and assertion IDs and
a normalized assertion condition. No file path, full feature, generated suite,
response data or environment values are included in the prompt. Eligibility
is checked again after successful merges. Earlier unresolved dependencies
can block subsequent candidates.

Supported candidate shapes are literal deep object containment, scalar
field inequality and a single missing fixed-length array marker in a partial
exact object check. Other expressions and unsafe or insufficient context
remain unresolved. Only supported syntax trees with the required values
and statement mappings select local renderers. Raw model text is never spliced
into a spec. Unsupported fields, duplicate proposals, provider warnings,
limitations, new diagnostics, duplicate checks, security findings or lost
deterministic mappings prevent acceptance.

The result retains deterministic and originalReport, final conversion and code,
and report with AI decisions, provenance, assisted line references, remaining
items, security findings and revalidated assertion parity. Assisted tests stay
skipped for human review. Structural checks cannot verify semantic equivalence.
Secret scanning is heuristic. Treat conversion objects and source as sensitive.
No AI calls are made by the normal test suite or deterministic CLI.

## Verification

- Forced TypeScript workspace build passed.
- Vitest passed 78 tests across six files, including 24 offline Sprint 5 tests.
- ESLint passed.
- Provider and HTTP tests used synthetic fixtures and mocks. No live Grok
  calls, real credentials or generated Playwright execution were used.

# Sprint 6 - Complete

## Local REST API

Run `npm start --workspace @qe-bridge/backend` at the workspace root after
installation. The Express server builds the backend and binds exclusively to
`http://127.0.0.1:3000`. There is no authentication service. Do not publish,
proxy or tunnel this local server to a public interface.

The default browser origins are `http://localhost:5173` and
`http://127.0.0.1:5173`. Set QE_CORS_ORIGINS to a comma-separated list of
exact HTTP or HTTPS loopback origins. An empty value disables browser origin
access. Loopback requests without Origin are allowed. CORS is not authentication.
Responses include requestId and the X-Request-ID header. Access logs contain
only that generated ID, the operation, HTTP status and elapsed milliseconds.

## Contracts

Use uncompressed application/json for POST requests. Each input has a plain
.feature filename and inline source string. No server paths, remote uploads,
provider configuration, credentials or extra fields are accepted.

| Route | Request and result |
| --- | --- |
| GET /api/health | Returns healthy status, aiEnabled and limits. No external provider probe. |
| POST /api/parse | Accepts filename and source. Returns the unexpanded feature, source IDs, lines, unknown-step diagnostics and counts. |
| POST /api/convert | Accepts filename, source and optional mode settings. Returns generatedCode, scenarios, steps, assertions, warnings, summary and the Sprint 5 report. Accepted assistance also returns the original deterministic output and mappings. |
| POST /api/validate | Accepts filename, source and generatedCode. Returns baseline mappings, summary and the Sprint 4 report. Current assertion locations are in report.assertions and compiler diagnostics in report.typescript.diagnostics. |

Minimal deterministic conversion request

```json
{
  "filename": "demo.feature",
  "source": "Feature: Demo\nScenario: Check\n* url 'https://demo.invalid'\n* method get\n* status 200"
}
```

The default mode is deterministic, even on an AI-enabled server. Optional
assistance requires mode "ai-assisted", aiOptIn true and dataClassification
"synthetic" or "approved-sanitized" in addition to server-side AI_ENABLED=true.
Only request assistance for data already approved for that use. Sprint 5
security and eligibility checks apply. A disabled server reports AI_DISABLED
in modeWarnings. Missing configuration and provider failures preserve
deterministic results with safe report.ai.warnings. Assisted output requires
human review. Neither validation nor parsing makes provider calls.

Single-file success has HTTP 200 and ok true. Check complete separately for
conversion and validation. Only structurally valid results without unresolved
dependencies are marked complete. Review report.status, report.unresolvedItems,
report.securityFindings and report.parity. Structural checks cannot establish
runtime equivalence. Invalid generated TypeScript returns HTTP 200, complete
false and diagnostics. Detected sensitive input is rejected before processing
with HTTP 422 and redacted findings. Secret detection is heuristic.

All POST routes also accept a files array of one to five independent inputs.
Place conversion settings at the batch root. A valid batch returns HTTP 200
with ordered results and summary counts for total, succeeded, failed,
incomplete, scenarios and steps. Inspect each result's ok and error fields.
Duplicate filenames are rejected case-insensitively. Cross-file calls are
reported in unresolvedDependencies. No linked files are opened or executed.

Errors carry ok false, requestId, error.code and error.message. Invalid Karate
includes error.diagnostics with source positions. Batch entries share the
outer request ID. HTTP errors include 400 for syntax/schema/options, 403 for
host/origin, 404 for unknown routes, 413 for limits, 415 for media type, 422
for Karate or security findings, 429 for capacity and 500 for internal errors.

## Limits and verification

- Up to 1 MiB JSON per request, 64 KiB source and 256 KiB submitted TypeScript
  per file. Conversion and validation allow 100 executions, 500 expanded steps
  and a conservative 1,048,576-character expansion estimate per file.
- Two concurrent processing requests. Batch entries run sequentially. CPU
  work remains in-process. No persistent queue, database or file storage.
- Validation reconstructs a deterministic baseline from the original source.
  Prior AI edits and arbitrary rewrites can require manual remapping. Only
  generated-spec imports from @playwright/test and node:util are allowed.
- Forced TypeScript build and ESLint passed. Vitest passed 90 tests across
  seven files, including 12 loopback API integration tests and 78 regressions.
- A separate compiled-backend loopback check returned HTTP 200 and
  STRUCTURALLY_VALID. Mocked HTTP handled AI tests. No live Grok requests
  or generated Playwright programs were executed.

# Sprint 7 - Complete

## Local migration workspace

From the workspace root, run these commands in separate terminals.

```sh
npm start --workspace @qe-bridge/backend
npm run dev --workspace @qe-bridge/frontend
```

Open http://127.0.0.1:5173. The React application checks the loopback API
on port 3000 and requests a deterministic conversion of the bundled synthetic
sample when the backend is online. Uploaded content is processed only on
request. Use Parse, Convert or Convert all. Up to five UTF-8 .feature files
are held in memory. Convert all processes the files sequentially so each
file retains its own result, error and retry option. Reloading clears work.

The Monaco panes use local editor assets, a local worker, Karate highlighting
and TypeScript tokenization. Editing source clears stale results. Output starts
read-only. Select Edit to change it and Revalidate to request fresh compiler
diagnostics and structural mappings. Revalidation uses the server's
deterministic baseline. Original conversion origins remain available.

Review Summary, Assertions, Unresolved and Diagnostics before exporting.
Source and output line references navigate to the editors. Copy, .spec.ts
download and JSON report download require acknowledgment for incomplete,
unvalidated or review-required results. The browser never executes the code.
Clipboard and download destinations are outside the in-memory workspace.

AI assistance is off by default and requires backend availability. Each
assisted conversion asks for confirmation that the selected content is safe
and approved for transmission. Canceling sends no conversion request. Provider
access stays on the backend. No analytics, CDN or browser persistence was added.

## Verification and limitations

- Forced TypeScript workspace build and ESLint passed.
- npm test passed 95 Vitest tests across eight files, including five new
  component and file-handling tests and all 90 earlier regressions.
- npm run test:ui --workspace @qe-bridge/frontend passed seven Playwright
  tests using mocked REST and AI responses. The runner used installed
  Microsoft Edge (Chromium). Other browsers were not tested.
- npm run build --workspace @qe-bridge/frontend produced frontend/dist.
  npm run preview --workspace @qe-bridge/frontend serves it on port 5173.
- Vite warns about the lazy Monaco chunk (2.99 MB minified, 765 KB gzip).
  The Monaco-specific DOMPurify override uses 3.5.1. npm audit reported
  zero vulnerabilities.
- Desktop and narrow layouts were checked with the local compiled backend
  and synthetic sample. No live AI calls or generated tests were executed.
  Structural coverage remains distinct from verified semantic equivalence.

## Provider update after Sprint 7

Groq Chat Completions replaces the original Sprint 5 xAI transport.
The backend start script loads backend/.env if present. See README.md for
current setup. The default model is openai/gpt-oss-20b. Health reports
local configuration readiness, without contacting the provider. Strict
TypeScript compilation, ESLint and all 99 Vitest tests passed using mocked
provider traffic. Live credential validity and account quotas are unverified.

## Sprint 8 verification

Completed the local stabilization baseline. No confirmed application
defect required a production change.

| Command | Result |
| --- | --- |
| `npm test` | 99/99 Vitest tests across nine files including REST integration |
| `npm run test:ui --workspace @qe-bridge/frontend` | 9/9 Playwright tests with mocked API |
| `npm run build -- --force` | Strict TypeScript passed including backend emit to `backend/dist` |
| `npm run lint` | ESLint passed |
| `npm run build --workspace @qe-bridge/frontend` | Vite passed with a Monaco chunk warning (765 kB gzip) |

Groq tests used mock providers and HTTP transport only. Live access,
account limits and runtime behavior of migrated tests remain unverified.

### Scope and evidence

- Reviewed feature parsing, Background isolation, multiple scenarios,
  static Outline rows, variable references, JSON requests, response
  headers, status, equality, containment, match each and fuzzy checks.
  Regression tests cover source positions, step and assertion mappings,
  partial and unsupported items, stage-aware duplicates, fresh compiler
  diagnostics and structural parity. Structural validation does not
  establish runtime semantic equivalence.
- REST tests cover independent batch outcomes, access log safety,
  synthetic secret redaction, filename restrictions, CORS and size
  limits (1 MiB JSON, five files, 64 KiB source and 256 KiB output per
  file). Reviewed the loopback listener and expression handling.
  No uploaded or generated migration scripts were executed.
- UI coverage includes uploads, mode consent, errors, source and output
  navigation, unresolved work, editing, revalidation and stale results.
  Extended export checks to read report JSON and compare downloaded code
  with clipboard text after normalizing Windows line endings. Added a
  pending-request test for disabled controls and absence of the upload
  marker in web storage and of IndexedDB databases in a fresh context.
- Mock tests cover disabled and credential-free deterministic operation,
  eligibility filtering, invalid and duplicate proposals, preservation
  of deterministic code, revalidation, rollback and provider failures.

### Reproduce and operate

From the root with Node 24 and npm 11, run `npm ci` and `npm run build`.
Use separate terminals for `npm start --workspace @qe-bridge/backend`
and `npm run dev --workspace @qe-bridge/frontend`. Open the local Monaco
workspace on port 5173. Keep the unauthenticated REST service on
127.0.0.1:3000. Use synthetic or approved sanitized data only.

Groq is disabled by default. For approved use set `AI_ENABLED=true`,
`GROQ_API_KEY` and `GROQ_MODEL=openai/gpt-oss-20b` in `backend/.env`,
restart the backend and confirm AI-Assisted mode for eligible items.
Defaults are `AI_TIMEOUT_MS=10000`, `AI_MAX_RETRIES=1` and
`AI_MAX_INPUT_SIZE=4096`. Health checks configuration only.

Arbitrary expressions, wildcard projections, dynamic Examples and
cross-file dependencies may require manual work. Secret scanning alone
cannot authorize disclosure. Review accepted AI mappings and skipped
scenarios manually. The baseline is ready for Sprint 9 planning.
Project import and dependency resolution remain outside Sprint 8.

## Sprint 9 · Project import and analysis completed

Choose **Complete Project Migration**, then **Choose folder** or **Upload ZIP**.
The import shows a relative file tree, file types, exclusions and security
warnings. Select a safe file for a read-only Monaco preview. Choose
**Analyze project** for readiness, feature counts, source steps, parser
errors and dependency candidates. Click a candidate to inspect the source
line. **Clear project** or switching back discards this project. The
single-file workspace retains its documents and conversion results.

### Implementation and contract

- Added stateless `POST /api/project/import` and `POST /api/project/analyze`
  under the existing loopback, CORS, error and concurrency controls.
  Each accepts a project name and either relative file entries with
  base64 data or a base64 ZIP. Reimporting on analysis avoids persistence.
- The typed inventory returns project ID, root, revision, file paths,
  classifications, sizes, safe previews, parser output with tracked IDs,
  aggregate counts, warnings, redacted findings and line-based references.
  Parse failures and blocked files produce a partial analysis. Results for
  other files survive. Excluded and unsupported files remain visible.
- The synthetic fixture in `tests/project.test.ts` includes nested login
  features, duplicate basenames, config and helper sources, builds,
  data, missing references and sensitive samples. REST tests inject mock
  transport and verify no Groq calls. Playwright uses intercepted requests
  with the project service, a folder and an in-memory ZIP. No imported
  script or generated migration test was run.

### Inventory and readiness

Feature files, Karate base and environment config scripts, properties and
YAML configuration, JS and Java helpers, Java/Kotlin runner candidates,
JSON/XML/CSV data, Maven POM and Gradle build files are classified.
Runner detection uses filenames and common Karate annotations or calls.
Unsupported files are listed without source. Discovered files partition
into included, excluded, security-blocked and unsupported entries.
Included features with parser errors keep their diagnostics. Other
features remain available. Empty directories have no inventory rows.

Analysis counts original scenarios and static executions separately.
Ordinary scenarios contribute one execution and outlines contribute their
Examples rows. Each execution includes Background steps. Assertion totals
count `status`, `match` and `assert` steps with the same expansion.
Counts exclude failed parses and blocked files. Import-only counts for
analysis fields are placeholders until analysis completes.

Scoring uses the first matching rule below, with no AI. Only non-LOW
features contribute to the manual review count. Reference matching is
line-based and can miss dynamic targets or flag text in literals.

| Complexity | Rule |
| --- | --- |
| UNKNOWN | Awaiting analysis, no eligible features, a blocked file, parse failure, or a feature without scenarios or usable Examples rows |
| HIGH | An unsupported step, special execution tag, or candidate involving Java, custom JS, authentication, dynamic configuration or `karate.callSingle` |
| MEDIUM | Remaining review syntax, static outlines or reference candidates. Project scoring also considers helpers, configuration and unsupported file types. |
| LOW | None of these signals found |

See [the project API contract](reference/MIGRATION-REFERENCE.md#project-api) for details.
Static readiness cannot guarantee conversion or runtime equivalence.

### Import security and limits

Use synthetic or approved sanitized content. Folder exclusions include
Git and IDE metadata, dependencies, build directories, generated reports,
temporary files, binaries, environment files, authentication state, keys,
certificates and credential stores. ZIP bytes reach the local server
before filtering. Secret detection is heuristic. Suspect text, invalid
UTF-8, binary controls and lines over 8,192 characters are blocked.
Only safe metadata and up to 20 redacted findings per blocked file return.

- Project JSON limit 6 MiB, ZIP limit 2 MiB, total submitted folder
  bytes or inflated ZIP bytes 4 MiB, 256 KiB per submitted file.
- Up to 512 entries including ZIP directories, 24 path components,
  240 normalized path characters, 30,000 included lines and 5,000
  reference records. Excluded folder metadata counts toward entries.
- Strict single-disk ZIP32 accepts stored or DEFLATE entries with a
  maximum 150:1 expansion ratio. The importer checks headers, lengths,
  offsets, CRCs and entry types. It rejects unsafe paths, case or Unicode
  collisions, traversal, links, encrypted and nested archives and unknown
  ZIP extensions. ZIP64 and some otherwise valid archive variants require
  repacking. Use a clean source tree if generated files exceed limits.
- Processing stays in memory. The server never extracts files to disk,
  executes scripts, contacts Groq or fetches dependencies for these routes.
  Project conversion remains disabled. Sprint 10 will address cross-file
  dependency resolution.

### Sprint 9 verification

117/117 Vitest tests across 10 files and 10/10 Playwright UI tests passed.
`npm run build -- --force` compiled the backend and checked workspace
types. `npm run lint` and `npm run build --workspace @qe-bridge/frontend`
passed. Vite retained the existing Monaco chunk warning. Run `npm test`
and `npm run test:ui --workspace @qe-bridge/frontend` for regression checks.

Sprint 9 is complete. The inventory and candidate locations are ready
for Sprint 10 dependency resolution. Project conversion remains deferred.

## Sprint 10 · Cross-file dependency resolution completed

Extended `POST /api/project/analyze`. The same screened inventory and
revision feed candidate extraction, configuration and data inspection,
path matching, graph construction and the Dependencies panel.
See [resolution rules](reference/MIGRATION-REFERENCE.md#resolution-rules) for the full contract.

- Scoped `def` constants, simple multiline reads, calls, callonce,
  karate.call, callSingle, Java.type and scenario selectors have
  operation-specific records. Independent reference IDs retain source
  lines and available scenario and step IDs.
- Relative, `this:`, project-relative `file:` and `classpath:` paths use
  imported resources only. Conventional test resource and Java trees and
  literal Maven and Gradle test roots are supported. Caller and resource
  conflicts stay ambiguous. External URLs and unsafe paths are blocked.
- Edges use RESOLVED, MISSING, AMBIGUOUS, DYNAMIC_UNRESOLVED, UNSUPPORTED
  or SECURITY_BLOCKED. Redacted security findings remain visible. Cycles
  are separate from lookup status. Direct, transitive, reverse and shared
  dependencies support file and source-line navigation.
- The planner retains one witness path per strongly connected cycle
  group. Unresolved dependencies, failed parses, data errors and cycles
  propagate blocks to consumers. Remaining independent layers put
  dependencies first. A block raises known feature complexity to HIGH.
- Only static declarations, bounded literal metadata and limited data
  structure checks are available. Computed paths, arbitrary JavaScript,
  runtime configuration, build profiles, complex selectors and full
  CSV/XML dialects require review. Resolution does not establish
  conversion completeness, assertion parity or semantic equivalence.
- No repository fetch, host filesystem resolution, real environment
  lookup, Groq request or build-script execution occurs during analysis.
  The 512-file and 5,000-reference limits bound iterative traversal.
  Tests include a 512-file chain, independent cycles, multiple roots,
  security rejection, revision isolation and the workload guard.

### Sprint 10 verification

- `npm test` passed 131/131 Vitest checks across 11 files.
- `npm run test:ui --workspace @qe-bridge/frontend` passed 11/11
  Playwright tests, including dependency navigation and planning.
- `npm run build -- --force` passed strict compilation and backend emit.
  `npm run lint` and `npm run build --workspace @qe-bridge/frontend`
  passed. Vite retained the Monaco bundle size warning.
- Provider traffic was mocked. No imported or generated tests were executed.

Sprint 11 can consume the graph and blocked-file list for project
conversion planning. Project-level conversion remains disabled.

## Sprint 11 · Project-level conversion and framework profiles completed

The conversion service reimports the original request, checks its revision
and recomputes Sprint 10 dependencies. `POST /api/project/convert` accepts
`project`, `revision`, profile settings and the existing mode and consent
fields. The browser exposes **Convert Project** after analysis. It keeps
the original inventory available for side-by-side Monaco inspection,
shows dependency mappings and file validation, and invalidates stale
candidates when inputs or settings change.

- Standard Playwright uses `tests/`, API Client uses `tests/api/` and
  `clients/`, and Fixture-Based adds a test-scoped API fixture. Shared
  output includes helpers, fixtures, relative test data, Playwright config
  and placeholder environment names. Templates permit validated relative
  directories, two naming styles and relative extension conventions.
- The shared converter supports scoped literal helper arguments, explicit
  return fields, supported tagged calls, JSON readers and immutable
  Background callonce constants. Authentication helper candidates use the
  existing test request. Network caching, global callSingle, unsupported
  session sharing, arbitrary JS/Java and runtime environment activation
  remain blocked or manual. Mapped destinations require review. Timeout
  equivalence is not assumed.
- Validated CSV, XML and JSON can be copied. Only supported JSON reads
  become data bindings. Excluded, quarantined and invalid inputs stay out.
  Source and assertion IDs, original execution locations, file-level
  dependencies, AI decisions and blocked steps are retained.
- Import security and bounded expansion remain active. Added feature,
  output and AI workload limits. Only independent eligible assertion
  context can reach the existing Groq service after explicit opt-in.
  No project metadata, config or helper content is supplied as a prompt.
- Integrity checks cover syntax, duplicate or conflicting paths, generated
  links, imports and configuration placeholders. Review-required output
  stays visible. Independent features survive unrelated failures.
  Standalone validator results refer to the pre-profile conversion.
  Linked file checks omit full type checking. Cross-file validation and
  final project parity are deferred to Sprint 12. Structural checks
  cannot establish runtime equivalence.

See [project conversion](reference/MIGRATION-REFERENCE.md#sprint-11--project-conversion)
for contract details, limits and restrictions.

### Sprint 11 verification

- `npm test` passed 147/147 Vitest tests across 12 files.
- `npm run test:ui --workspace @qe-bridge/frontend` passed 12/12 browser
  tests. Total verified tests across both suites were 159/159.
- `npm run build -- --force` passed workspace TypeScript compilation and
  backend emit. `npm run lint` passed. The frontend production build
  (`npm run build --workspace @qe-bridge/frontend`) passed with the existing
  Monaco bundle size warning.
- Tests used synthetic inputs and mock provider transport. No live Groq
  calls or imported or generated migration scripts were executed.

The candidate file inventory, dependency mappings, preliminary issues and
per-file reports are ready for Sprint 12. No runtime execution, persistent
project storage or complete project ZIP export was introduced. Full ZIP
export remains planned for Sprint 14.


## Sprint 12 · Project static validation

After **Convert Project**, choose **Validate Project**. Inspect files, scenarios,
steps, assertions, requests, dependencies, configuration, TypeScript, duplicates
and unresolved findings. Filter the current table by source, output, scenario,
status, origin or category. Select a location to open the Monaco comparison.
**Edit generated file** changes only the in-memory candidate. The previous
report becomes stale immediately. **Revalidate Project** recomputes it.
Changing the source or profile requires conversion again.

### Contract and evidence

POST `/api/project/validate` accepts the original import payload in `project`,
the original `revision`, `profile`, `settings`, generated `files` containing only
`path` and `content`, and `generatedRevision`. Return the conversion's
`provenance` when present. It authenticates the assisted baseline with a
process-local signature and contains project data. Keep it local. A backend
restart requires fresh conversion for that baseline. The browser and backend
use the same canonical revision text and SHA-256 over the source revision,
profile, settings and sorted generated paths and contents. A mismatch returns
HTTP 409. A successful HTTP request returns `ok`, `requestId` and `report`.
Use `report.status` to determine the static result.

The server rebuilds the source inventory, dependency graph and expected
profile output deterministically, then restores authenticated AI mappings.
It accepts no client verdicts. Missing, extra, duplicate and changed files,
imports, fixtures, clients, helper arguments and returns, token extraction,
headers, paths, query settings, payloads, data readers, environment names
and skip markers are checked against the supported generator structure.
Configuration checks cover placeholders and static references only.
Dynamic configuration, caching scope and unsupported behavior need review.

### Reading parity

Coverage is matched occurrences divided by all known occurrences in each
category, aggregated across the project. A missing, partial or unsupported
occurrence contributes to the denominator only. Parsed blocked features
remain visible. Background steps repeat per execution. Examples rows and
statically mapped helper invocations carry separate contexts. A supported
constant callonce initialization is counted once per dependency. Its lifecycle
still needs review. A helper definition alone cannot establish an invocation.
Dependency coverage uses original reference records and requires all mapped
uses and targets to survive. Request coverage uses request-building steps.
Configuration coverage uses generated configuration files and known mapping
records. Zero or indeterminate denominators display N/A. Runtime call counts
are unknown.

The existing assertion AST matcher checks response stage, subject and
expected assertion structure within the mapped execution. Project checks
also compare enclosing statements, bindings, guards, order and helper
contexts. Repeated source checks retain their own identities. Unexpected
duplicates are separated into definite and potential findings. Equivalent
refactorings can require manual review. The original deterministic renderer
is the reference, so an error shared by that renderer and its baseline can
escape detection.

### Safety and limits

An in-memory, no-emit TypeScript program checks generated modules together
using preloaded TypeScript, Node and Playwright declarations. Imports are
restricted to internal relative modules and approved Playwright and Node
names. Unsafe directives, escaping imports and detected secrets are quarantined.
Diagnostics use code, safe descriptions and locations. Validation runs no
scripts, providers, build tools, config files, tests or external requests.
It reads no environment values from the candidate and persists no project.

The combined request stays within 6 MiB including encoded source and any
receipt. The generated inventory is limited to 1,100 files, 512 KiB each
and 4 MiB overall. Limits also include 30,000 AST nodes per submitted TS file,
100 AST levels, 32 invocation levels, 2,000 scenario occurrences, 5,000 step
occurrences, 1,000 diagnostics and a 16 MiB report. Large candidates may
exceed the combined request limit even when conversion succeeds.

Possible results are STRUCTURALLY_VALID, REVIEW_REQUIRED, INCOMPLETE,
INVALID and SECURITY_REVIEW. Every report requires human review. Runtime
verification stays NOT_PERFORMED. **Static validation cannot establish
complete runtime semantic equivalence**, even at full assertion parity.
Sprint 12 stopped at static validation. See Sprint 13 for local human review.

### Sprint 12 verification

Sprint 11 was checked first with a workspace build and 30 passing
project conversion and REST tests. Sprint 12 passed the following checks.

| Command | Result |
| --- | --- |
| `npm test -- --maxWorkers=2` | 159/159 Vitest tests across 13 files |
| `npm run test:ui --workspace @qe-bridge/frontend` | 12/12 browser tests |
| `npm run build -- --force` | Strict TypeScript and backend emit passed |
| `npm run lint` | Passed |
| `npm run build --workspace @qe-bridge/frontend` | Passed with the existing Monaco chunk warning |

An earlier overlapping run exceeded one existing conversion test's
five-second timeout by 92 ms. Running the suites separately passed with
that timeout unchanged. Tests used synthetic inputs and mocked provider
transport. No generated tests or imported project code were executed.
Sprint 12 static validation is complete. Sprint 13 can use the revision-bound
reports for further review work.


## Sprint 13 · Manual project review

In **Complete Project Migration**, convert and validate a candidate, then
choose **Start Review** below the validation tables. The server reconstructs
the Sprint 12 evidence. The original conversion summary remains a baseline.
Use the validation and review panels for the current candidate.

1. Filter the queue by status or AI mapping. Check the source and generated
   locations. Compare the deterministic, originally assisted and current files
   in the read-only Monaco diff. The source editor retains the Karate text.
2. Record a reason and optional comment using sanitized text. Accept a
   mapping, reject it or request manual correction. Decisions are separate
   from findings. Acceptance cannot change parity or resolve a technical error.
3. To correct a file, open its generated location and use **Edit generated
   file**. Revalidate and start review again. Changed evidence invalidates
   previous decisions conservatively across the project. History labels old
   decisions stale. A finding can be marked resolved after fresh validation
   shows it has disappeared. Unsupported semantics still need converter
   support or a source correction.
4. **Complete Review** checks the current evidence again. Use **Download
   review JSON** to preserve local records, comments, timestamps, blockers,
   skip reasons and revision fingerprints. Keep reports private. They have no
   authenticated reviewer identity, non-repudiation or regulatory audit status.

### Assisted assertions and skips

Only the original conversion can contact the configured provider. Review
uses the authenticated Sprint 12 baseline. Rejecting an assisted assertion
re-renders its standalone file from deterministic rules and the other
authenticated fragments. The rejected step becomes unresolved, affected
tests stay skipped and the changed project is revalidated. Restore conflicting
manual changes to that file before rollback. Statements for unrelated accepted
mappings remain, but decisions require confirmation on the new revision.

Original Karate @ignore behavior is protected. Migration-related skips remain
blocking. Only a clean assisted execution with all other required reviews
accepted and no technical blockers offers **Remove reviewed skip**. This
explicit decision changes the signed baseline and triggers validation and
fresh review. Direct changes to a skip marker produce a validation failure.
Other lifecycle or dependency skips require correction upstream.

### Server contract and boundaries

- POST `/api/project/review` takes `input` (the full project validation
  request), `validationId` and optionally the previous review binding.
- POST `/api/project/review/decision` takes the binding, item ID,
  fingerprint, decision, reason and optional comment. Include the same
  validation input for assisted rejection or REMOVE_SKIP.
- POST `/api/project/review/complete` takes the binding and the same input.
  Completion recomputes validation and compares the evidence server-side.

The binding contains session, version, validationId, revision,
generatedRevision and profile. The validation identity covers settings,
project content and signed assistance. The server rejects stale versions,
unknown fields, conflicting decisions and fabricated results. The frontend
hides obsolete completion status when evidence changes. Sessions are local
to the running backend. Up to eight sessions are retained with 30-minute
inactivity expiry checked on access, 8 MiB per session, 10,000 current items
and 12,000 records including history. The combined 6 MiB request limit
still applies. Reasons and comments are limited to 500 characters each and
checked for detected secrets. Scanning cannot guarantee complete redaction.
No database, browser storage, provider requests during review, script
execution or project ZIP export is involved.

Required decisions must be recorded before completion. Critical security
findings, compiler errors, incomplete structural mappings, missing dependencies,
configuration gaps, lifecycle uncertainty, migration skips and outstanding
corrections prevent readiness. Potential duplicates require inspection.
A completed review with blockers stays NOT_READY. Only a clean completed
review can reach READY_FOR_EXECUTION_REVIEW. This permits planning a separate
execution review only. Runtime verification remains NOT_PERFORMED. Local
completion provides neither authenticated enterprise approval nor proof of
behavioral equivalence or release authorization.

### Sprint 13 verification

| Check | Result |
| --- | --- |
| `npm test -- --maxWorkers=2` | 164/164 tests across 14 Vitest files |
| `npm run test:ui --workspace @qe-bridge/frontend` | 14/14 Playwright UI tests |
| `npm run build -- --force` | Strict TypeScript and backend emit passed |
| `npm run lint` | Passed |
| `npm run build --workspace @qe-bridge/frontend` | Passed with a Monaco chunk size warning |

Sprint 13 completed with 178 passing tests. Mock HTTP transport verified
selective rejection and retention of unrelated AI statements without new
provider calls during review. The browser suite covered comparison, decisions, review completion, JSON download and invalidation on edit.
No real provider calls or execution of imported or generated scripts occurred.
Sprint 14 can consume the revision-bound review results. Project ZIP export
and runtime execution remain outside this sprint.


## Sprint 14 · Playwright project export

### Download workflow

1. Choose **Complete Project Migration**, import a sanitized project,
   analyze dependencies, convert, then select **Validate Project**.
2. Inspect source and generated files side by side. Open **Start Review**
   to record decisions. After edits, revalidate and refresh review evidence.
3. In **Export Playwright project**, select a package mode and choose
   **Preview package**. Inspect the exact relative paths, byte sizes,
   SHA-256 fingerprints, required variable names and outstanding findings.
   The migration reports are also individually downloadable.
4. For a review package, acknowledge the remaining work before choosing
   **Download Project ZIP**. The browser verifies the returned archive
   against the preview before starting the download.

**Review package** supports incomplete or unreviewed candidates. It preserves
skips and documents unavailable dependencies. It is unsuitable for execution.
**Review-completed package** requires an active revision-bound Sprint 13
review with REVIEW_COMPLETED, READY_FOR_EXECUTION_REVIEW and fresh technical
checks. No human acknowledgment bypasses a security block. Neither package
provides execution authorization, production approval or runtime evidence.

### Package contents

The archive opens at the project root. Standard Playwright uses tests/.
API Client uses tests/api/ and clients/. Fixture-Based uses tests/ and
fixtures/. Supported helpers, authentication fixtures and approved data
remain under helpers/, fixtures/ and test-data/ where applicable. Custom
directories, import conventions and nested paths are preserved. No original
project tree, Java implementations or JavaScript substitutes are bundled.

The package contains the reviewed playwright.config.ts and .env.example,
a private package.json, strict tsconfig.json, .gitignore and README.md.
The configuration is generated **before** review. Reconvert older candidates
to pick up the configuration changes. Export never rewrites reviewed tests.
Unknown timeouts, unsupported dependencies and dynamic setup require manual
mapping. The package does not invent missing files.

### Isolated setup after authorization

Use Node.js 24 and npm with an approved registry. Review all files first.
The generated README documents `npm install --ignore-scripts` and
`npm run typecheck`. Dependencies are pinned to @playwright/test 1.66.1,
TypeScript 5.9.3 and @types/node 24.19.5. No standalone approved lockfile
was available. Create, inspect and retain a project lockfile locally.

Use shell environment variables only. Playwright will not automatically
read .env. Set QE_BASE_URL and every additional QE_URL_* name listed in
.env.example to separately authorized sandbox HTTPS destinations. Explicitly
set QE_NON_PRODUCTION to confirmed only after independent verification of
the environment. The README includes PowerShell and Bash examples.
No missing base URL falls back to localhost or a live environment.
The guard cannot prove that a destination is safe. Synthetic .invalid
literals remain unchanged and may require manual migration.

Even `npm run list` loads modules. Only use it and `npm test` after
separate review and authorization in an isolated non-production environment.
Never target production banking systems. The configuration uses one worker,
no retries and no fully parallel mode. Future runs can write
test-results/results.json, test-results/artifacts/ and playwright-report/.
Use `npm run report` to view an existing HTML report. QE Bridge neither
installs the exported dependencies nor runs these commands.

### API, evidence and security

POST `/api/project/export/preview` takes the Sprint 12 validation request
in `input`, its `validationId`, mode `review` or `review-completed` and
the Sprint 13 `review` binding when available. POST `/api/project/export`
requires the same request and returned `previewId`. Review packages also
require `acknowledged: true`. The server reconstructs the trusted baseline,
revalidates the submitted candidate, checks supplied session version and
evidence, and recomputes the exact archive digest. The filename is controlled
by the server. Changes require a fresh preview.

Under migration/, manifest.json records every other file's relative path,
UTF-8 size and SHA-256 digest, plus project, revision, profile, validation
and review identities. The preview covers the manifest itself. Fingerprints
check content integrity. They cannot authenticate reviewers. conversion-report.json,
static-parity-report.json, dependency-report.json, review-report.json,
unresolved-items.json and source-mapping.json contain current static
evidence. Export omits raw source snippets, free-form reviewer notes, session
handles and provider payloads. Keep archives and reports private. The
separate local review JSON retains reviewer comments.

The ZIP uses bounded in-memory ZIP32 STORE entries, fixed timestamps, CRC32,
UTF-8 names and regular files only. Limits are 1,152 entries, 16 MiB of
uncompressed contents, 18 MiB archive size and 8 MiB per evidence report.
Existing 6 MiB request and 4 MiB candidate limits still apply. Normalized
collisions, unsafe paths, nested archives, nested package control files,
unexpected modules, unsafe destinations and detected sensitive content
block export. Generated paths are checked against the reconstructed inventory.
The final scan covers scaffolding, documentation and evidence too. Scanning
cannot guarantee absence of confidential data. Use only approved inputs.

Manual code export is conservative. TypeScript changes must preserve the
rendered statement structure apart from formatting and comments. Review
packages can additionally document omitted assertion statements. Changed
configuration, data or arbitrary executable edits require reconciliation
before packaging. Runtime verification remains NOT_PERFORMED. Static parity
cannot establish behavioral equivalence. Controlled runtime execution and
runtime parity work remain deferred to Sprints 15 and 16.

### Sprint 14 verification

| Check | Result |
| --- | --- |
| `npm test -- --maxWorkers=2` | 173/173 Vitest tests in 15 files |
| `npm run test:ui --workspace @qe-bridge/frontend` | 15/15 Playwright UI tests |
| `npm run build -- --force` | TypeScript and backend production emit passed |
| `npm run lint` | Passed |
| `npm run build --workspace @qe-bridge/frontend` | Passed with the existing Monaco size warning |

Sprint 14 completed with 188 passing checks. Tests read synthetic archives
back in memory, checked sizes, CRCs and SHA-256 fingerprints and exercised
stale sessions, acknowledgment, security rejection and browser downloads.
The mocked transport recorded no new provider calls during export. No
dependencies were installed for exported packages. Generated configuration,
tests and scripts were never executed. Runtime behavior remains unverified.

## ISSUE-001 — Security findings and recovery

The scanner already returned redacted categories and lines. Single-file error handling lost those details, and quarantine removed the project editor without offering a replacement route. The revision calculation omitted quarantined bytes, so blocked replacements of equal length could share evidence.

The existing scanner now distinguishes credential signatures, authorization-like text, email and numeric patterns. API guidance adds a stable file/origin/line/rule ID, severity, risk, fully redacted line excerpt, reason, action and policy. Plain usernames alone do not trigger credential detection. Synthetic and approved-sanitized labels are declarations only. Possible credentials, ambiguous matches and personal information still block affected inputs, Groq transmission and export. Rejected provider proposals are advisory for the retained deterministic result only. Runtime use remains unauthorized.

Single File Migration links findings to the local editor. Edit and rescan before continuing. In Complete Project Migration, select the blocked path in the findings list. For a folder, inspect the browser's local copy, discard the draft to retain prior results, or submit edits or a same-name replacement for rescanning. For ZIPs, correct the archive locally and upload it again. The backend never returns quarantined source. No automatic substitutions are made.

Resubmission clears previous conversion, validation, review and export state. Analyze and convert the updated inventory again. A process-keyed fingerprint incorporates blocked bytes into project revisions, including same-size replacements. Reimport quarantined projects after a backend restart. Folder edits are in memory only and leave disk files unchanged.

Pattern detection can flag harmless examples and cannot certify that content is safe. Guidance is bounded to 100 findings per single-file scan and 20 per imported file. Rescan after correction to see remaining matches. Local editing requires bounded UTF-8 text. ZIP recovery requires a complete corrected upload.

ISSUE-001 completed. The focused checks passed (3 Vitest and 3 browser tests). Final regression results were 176/176 Vitest tests across 15 files and 18/18 Playwright UI tests, including the focused cases. Forced TypeScript build, ESLint and frontend production build passed. Vite warned about large editor chunks. Tests used synthetic data and mocked providers. No live Groq requests or generated scripts ran. Sprint 15 remains deferred.

## ISSUE-002 — Local data parameterization

Select **Parameterize sensitive literals** before parsing or converting a single file or a batch, or before importing a folder or ZIP. This opt-in preserves the existing quarantine policy by default. The API accepts `parameterize: true` on each feature input or inside the project request. Repeat the project setting for analysis, conversion, validation, review and export. Clear the inventory to change it. Changing the single-file setting clears prior outputs after confirmation for manual edits.

The local backend scans the input and uses parsed step, Background and Examples locations to prepare a line-preserving working copy. It rescans the copy before conversion. The original disk files are unchanged. The Security remediation panel shows source locations, categories, redacted mappings, scope, generated variable names and review requirements. Follow Security findings for any remaining blocks. Correct these locally or replace the file or archive and rescan.

Supported cases include plain quoted string definitions, supported JSON request and definition fields, complete Authorization header strings, quoted string Examples substitutions, supported helper arguments and returned definitions, JSON readers shared by project features and simple literal assignments in karate-config.js. Configuration binding requires a straight-line function fn with an empty config object, individual config.field assignments and return config on separate lines. Dynamic setup still requires manual review.

Names use TEST, a category, a path-derived identifier, source line and ordinal. No part is derived from the sensitive literal. References to one declaration retain that binding across requests and assertions. A Background declaration is reused across its scenarios. Separate declarations and Examples cells retain separate names even when the original text matches. Use explicit source variables to express sharing. Repeated literal text alone cannot establish an assertion relationship.

Download the empty .env.example for a converted file or use the project template and migration/remediation-report.json. In an authorized isolated test environment inject the exact required strings as process environment variables using your approved secret manager. For an Authorization header supply the entire value including its scheme. Do not commit values, populate the template or assume automatic .env loading. Absent or empty required values trigger a named configuration error on use. Existing destination checks still apply.

Parameterized conversions stay local. Groq receives no parameterized source or remediation records. Export rechecks security and technical gates. Review each mapping, including shared configuration, against its intended scope. Missing configuration declarations or changed implementations require revalidation. Project revisions include the setting and a process-keyed fingerprint of original remediated bytes. Reimport after restarting the backend. Static checks do not establish runtime equivalence or authorize execution.

Limitations include conservative pattern matching, plain unescaped nonempty strings only, 128 parameters per file and 512 per conversion project, and the existing project workload caps. Unsupported expressions, ambiguous types, private keys and high-risk key signatures retain the correction or quarantine workflow. Unrelated eligible files may still convert. Any remaining prohibited content prevents project export.

ISSUE-002 verification passed with 7 focused Vitest cases and 1 focused browser case included in the final 183/183 Vitest and 19/19 Playwright UI results. Forced TypeScript compilation, ESLint and the frontend Vite production build passed. Vite warned about large editor chunks. The suite used synthetic data and mocked transport. No generated scripts, configuration or real Groq requests ran. ISSUE-002 is complete for the supported static patterns. Sprint 15 remains deferred.

## ISSUE-002 — Security remediation and environment configuration UI

**Single File Migration.** Paste synthetic or approved sanitized Karate into the source editor and select **Analyze**. This action uses the existing local parse endpoint with parameterization enabled for the active document. It retains the original editor text, clears outdated output and keeps parameterization enabled on conversion. The existing Parse action and batch setting remain available. Analyzing over edited output requires confirmation. Editing the source clears its prior template and conversion evidence.

**Complete Project Migration.** Folder and ZIP imports now default to parameterization. Clearing the checkbox before import retains the stricter quarantine workflow. The shared panel lists redacted source links, variable names, shared relationships, mapped locations, files requiring review, blocked files and separate processing, Groq, export and runtime decisions. Check the blocked-file list for correction actions. Eligible files can proceed independently. A project correction resets the previous conversion, validation, review and export state. The initial data template expands to include destination and setup names after conversion.

**Configuration and export.** Copy Template and Download .env.example use unique validated names with empty values. No secret entry or browser persistence was added. Chromium can save env.example without its leading dot. Restore it locally if necessary. The ZIP contains the exact .env.example name, .gitignore rules excluding .env and retaining the template, and instructions listing required names. To configure an authorized environment later, create a private .env from the template, supply the values locally and load them into the test process with approved tooling. Never upload or commit the private file. Playwright does not automatically load it.

**Security and limitations.** Folder inputs omit environment file contents. The browser refuses ZIPs containing .env or its variants, including .env.example, before upload. Remove those entries and retry. Other source and ZIP data still reach the local backend for scanning. Browser checks supplement server archive validation. Unsupported and prohibited content retains the existing recovery and review gates. The panel summarizes current source findings. Generated output diagnostics and final eligibility remain in validation and export. Parameterized migrations stay local. Static remediation cannot establish runtime equivalence or authorize execution. Restart an older local backend after building to pick up API and exported README changes.

**Verification and status.** ISSUE-002 UI enhancement completed. Focused checks covered pasted input, redaction, template deduplication, clipboard and download, source edits, folder and ZIP recovery, mixed project results, mocked Groq restrictions and ZIP contents. Final regression runs passed 184/184 Vitest tests across 16 files and 21/21 Playwright UI tests (205 total). Forced TypeScript build, ESLint and the frontend Vite production build passed. Vite warned about the existing large editor bundle. No live Groq calls or generated migration scripts ran. Sprint 15 remains deferred.

## Dynamic Authorization headers — scanner stabilization

The existing token assignment rule treated an Authorization separator as evidence of a literal before recognizing runtime expressions. Its scheme rule and Examples checks could also flag the same location. Generated response reads and helper-based headers could trigger a second block during validation.

The scanner now recognizes complete Karate authorization references, including quoted scheme prefixes concatenated with scoped variables, response fields, helper properties and simple no-argument function results. It recognizes the converter's generated response reads and header wrappers. Literal aliases receive additional checks. Other signature, configured-pattern and personal-data rules still inspect the line. Equivalent scheme and assignment findings share a redacted record. Independent categories and evidence remain visible.

Supported Bearer references use the existing deterministic expression renderer. Local parsing does not imply a dynamic expression can be converted. Unresolved variables, arbitrary functions and unsupported setup continue to require mapping. Authorization-bearing executions are excluded from selective Groq assistance. Raw provider output remains subject to the strict scan. Export still checks generated content, dependencies, validation and review. No runtime authorization is granted.

A narrowly recognized negative test row receives an uncertain fixture classification. Supplying a synthetic classification alone cannot clear it. With parameterization enabled, a supported Examples cell containing a single Authorization property used as a complete def or request object can be replaced with a required environment reference and rescanned. Review the complete header and intended rejection behavior. Other shapes, mixed expressions and unresolved findings require local correction. No fixture label exempts hardcoded credentials, key signatures or private keys.

This is bounded syntax and simple local alias analysis. It cannot verify a token's validity or infer arbitrary helper behavior. No imported code, generated tests or live provider requests ran.

Verification completed. All 12 focused checks passed. Full regression runs passed 190/190 Vitest tests across 17 files and 21/21 Playwright UI tests (211 total). Forced TypeScript compilation, ESLint and the frontend production build passed with the existing Vite editor chunk warning. Restart a running backend to load the newly compiled scanner. Sprint 15 remains deferred.

## ISSUE-002 — PART 1 COMPLETED

The standalone analyzeParameters(path, source) interface returns ParameterAnalysis with redacted findings, required string configuration, blank environment declarations, manual review items and separate operation eligibility. The existing parameterize interface remains available. parameterReferences tracks scoped variable use across Background, Examples, requests and assertions. Supported declarations, request payloads and authentication headers are transformed on a working copy. Identical literals alone cannot establish shared identity. Ambiguous expressions require review and prohibited artifacts remain quarantined. Local remediation grants no Groq, export or runtime authorization.

A reproduced Examples collision appended an extra suffix that failed security rescanning. Naming now advances the existing numeric ordinal until free. The regression verifies the distinct name, row association, clean rescan and idempotency.

Verification passed 14/14 focused Vitest tests in parameterize and authorization, plus forced TypeScript compilation (tsc -b --force). Full regression deferred. Part 2 remains pending for adoption of the richer analysis in downstream workflows and integration verification.

### ISSUE-002 Part 2 completed

Single files and imported projects now consume the Part 1 analysis through the shared parameterize entry point. Expand scoped references in Security remediation to navigate to request and assertion lines by execution. Confirm repeated text within a file separately. Only explicit references share a binding. Complex expressions and unsupported scopes still require local correction. Blocked dependencies remain subject to existing project gates while independent files can proceed.

Reimport parameterized projects after this update. The revision marker changed to invalidate earlier evidence. Review required configuration and source lines before export. The redacted migration/remediation-report.json carries the scoped references and review reasons. Copy the empty .env.example names and supply nonempty strings through an authorized local process environment. Never upload or commit actual values. Parameterization grants no Groq or runtime permission. Static parity cannot verify runtime behavior.

Part 1 verification passed 14/14 tests. Focused integration checks passed 52/52. Full regression passed 197/197 Vitest tests and 21/21 Playwright UI tests (218 total). Forced TypeScript build, ESLint and frontend production build passed. Vite reported a large chunk warning. No live Groq requests or generated migration tests ran. ISSUE-002 completed. Sprint 15 remains deferred.


## ISSUE-003 — Interactive security remediation

When a scan blocks a feature, use Review a local copy. For a folder, select the blocked feature and open Edit local copy. Choose a suggested replacement, adjust the proposed synthetic text and inspect the preview before applying. The local backend rescans the working copy with parameterization enabled for that file or the whole folder. Prior results are cleared. Restore original source is available after a single-file replacement. Folder originals stay on disk. For ZIPs, correct the archive locally and re-upload it.

Supported suggestions cover simple quoted email and password declarations, selected Bearer literals and whole ambiguous headings or comments. Check scenario selectors, shared data and expected outcomes before accepting edits. A synthetic substitution can change behavior. Only use approved fictional values. Parameterized values still need separate local environment configuration. No replacement is an exemption from scanning.

For a supported negative token Examples row, keep the original input and use Parameterize and rescan. Supply an intentionally invalid complete Authorization header in the authorized test environment. Unsupported shapes, protected artifacts and remaining findings retain the existing correction and quarantine workflow.

Verification passed 199 Vitest tests and 23 Playwright UI tests, including single-file restore and folder rescan. Forced TypeScript compilation, lint and the UI production build passed. Vite retained its large chunk warning. No live provider calls or generated test execution.

## Security stabilization — 22 December 2026

The scheme detector now distinguishes narrow descriptive phrases in headings, comments and generated test titles from executable Authorization expressions. Independent credential rules remain active. Scope tracking propagates uncertain and literal aliases, while supported dynamic reads and generated configuration references pass. Provider-only discarded proposals retain advisory evidence without changing safe deterministic output to a security failure.

Both admission paths preserve redacted replacement progress and withhold failed drafts. Remaining blockers, generated output risks and package integrity failures have separate guidance. The project inventory and conversion results expose quarantine and dependency states using existing graph propagation. Independent eligible tests continue. Global configuration requirements and project-wide ZIP security checks remain in effect. Reimport existing projects after this revision change. Validation evidence expires at backend restart.

Verified 210/210 Vitest tests and 24/24 Playwright UI tests, forced TypeScript build, ESLint and the UI production build. An initial browser failure around negative-token guidance was corrected by carrying the redacted pattern through recovery. A second Node process rejected prior validation for export with STALE_PROJECT. Ten synthetic admission cases were also checked across both parameterization settings and project import. Provider transport was mocked and no migration scripts ran.

See [security workflow](security/SECURITY-BLOCKER-WORKFLOW.md) for limitations. Ambiguous expressions still require review, and the independent request-stage and helper scope defects F1–F4 remain outside this change.

## Dependency recovery and Conduit request corrections

After Analyze or Convert, Resolve dependencies opens a temporary deterministic project for the active single file. Choose Find dependencies, then supply missing static references by filename or paste. Folder and ZIP projects use the same Dependency setup after analysis. Supplemental files repeat import checks and participate in the source revision. Changing the file set clears configuration selections and invalidates prior results. Only approved, sanitized content belongs in the workspace.

The resolver now suggests bounded inventory paths. Scenario-local helper return names can repeat across scenarios. Confirm external string expectations explicitly after adding files. File-scoped TEST_INPUT names and QE_BASE_URL require nonempty environment values outside the application. Destination and expectation mappings keep affected tests under review, including callers of affected helpers.

F1–F4 follow-up fixes clear stale responses and failed URLs, suppress requests with unresolved settings, report failed request lines and isolate helper result declarations. Supported definitions include a literal prefix plus an ISO timestamp. Static string header maps include empty Examples objects. Arbitrary JavaScript, dynamic dependency paths, unverified lifecycles and mismatched outline placeholders still require manual correction. Use a full project for references above the single-file root.

Verified 51 focused tests, then 219/219 Vitest tests across 18 files and 25/25 Playwright browser tests. Forced TypeScript build, ESLint and the frontend production build passed. The synthetic Conduit case matched eight caller assertions and two occurrences of the helper assertion after supplying the helper, confirming the external string and matching the Examples title to its column. Static validation does not establish behavioral equivalence. No live Groq requests or generated tests ran. Sprint 15 remains deferred.

## Inline dependency recovery in Single File Migration

This replaces the earlier switch to project mode. Analyze and Convert now show Required dependencies above the existing editors for recognized external reads, calls and baseUrl references. Each open file has its own in-memory inputs. Upload or paste sanitized files, inspect nested references, remove blocked additions and confirm supported external string mappings. A pending Convert resumes after resolution. Analyze waits for Convert. The original source stays visible and editing it clears the session. The right editor shows the linked caller with its assertion report. Related generated files are available separately.

Linked previews are read-only and deterministic. No Groq calls, generated test execution or runtime verification occurred. A caller download alone excludes its imported helpers. Parent-directory references, full project validation, review and ZIP packaging still require project mode.

Verified 219/219 Vitest tests and 26/26 Playwright UI tests including inline nested paste/upload, source invalidation and blocked helper replacement with automatic conversion. Forced TypeScript build, lint and the frontend production build passed. Vite warned about large chunks.

## Conduit configuration and migration prerequisites

The credential rule was treating an existing JVM environment lookup as a password literal. Local scanning now recognizes a complete named lookup. Static TypeScript syntax analysis identifies supported properties on the final object returned by fn in a single karate-config.js. A recognized java.lang.System declaration is a built-in, so it does not prompt for a Java file. Generated helper and caller code share the environment names, empty template and required-value checks. The export delimiter check distinguishes generated qeEnv arguments from sensitive CSV data. Full final archive scanning remains enabled.

Ordered numeric comparisons against finite decimal literals include response string and array length checks. The synthetic Conduit integration test matched five assertion occurrences, type-checked the generated files and inspected a review ZIP. Configuration and skip review still apply. Conflicting configs, alternate returns, arbitrary JavaScript, unsupported names outside TEST_, QA_, E2E_ and CONDUIT_, and runtime behavior require review.

Migration prerequisites presents file status, upload and paste controls, environment mappings, actionable blockers and collapsed technical evidence. The browser test confirmed the supplied lookup pattern, generated caller and panel width at 1280 and 390 pixels. Verified 223 Vitest and 27 browser tests, forced TypeScript build, lint and frontend production build. Vite warned about large chunks. Only synthetic inputs were used. No generated migrations or imported configuration ran and no real Groq requests were made.

## ISSUE-005 · Phase 1 completed · 22 December 2026

[Capability audit](reference/CONVERSION-CAPABILITY-MATRIX.md) and [phase plan](history/ISSUE-005-IMPLEMENTATION-PLAN.md). Documentation only. Synthetic signup matched 4/4. Login helper and caller matched 3/3 and 2/2 with configuration review. Articles reproduced 16/29 with 39 caller findings. A diagnostic constant title restored 29/29 while print remained unresolved. Unsupported mutation, cookie and configure probes exposed misleading matched status checks inside skipped tests. No behavior changed.

Forced TypeScript compilation, lint, 223 Vitest tests and 27 Playwright UI tests including the frontend production build passed. In-memory probes inspected conversion results only. No external provider calls or generated script execution. Phase 2 awaits explicit user confirmation.

## ISSUE-005 Phase 2 completed · 22 December 2026

The converter uses definition() and scalar() for supported def values. The TypeScript parser supplies syntax only. The translator checks operand types and precedence, limits scalar input to 2048 characters, 96 visits and depth 24, and rejects unknown calls. Supported operations include arithmetic, comparisons, conditional values, selected string operations, indexing, timestamps, random numbers and UUID generation. Generated declarations preserve a single evaluation for repeated references.

Synthetic Articles now maps 13 requests and emits 29 caller assertions. Project validation matches 27 and marks two partial after unsupported print. CRUD remains skipped. A separate control without print matches all 29. Runtime equivalence remains unverified. No generated migration code ran.

Focused Vitest 43/43, full Vitest 252/252 including focused tests, Playwright workspace UI 27/27. Forced TypeScript build and ESLint passed. Phase 3 data flow awaits confirmation.

## ISSUE-005 Phase 3 completed · 23 December 2026

Added per-execution DataFlow tracking for reads, rebinding, potential aliases and pending request settings. Unsupported writes invalidate affected values and prevent stale payloads from earning assertion coverage. The synthetic set probe changed from 1/1 to 0/1 matched. Verified independent request recovery, Background isolation, earlier saved values and helper isolation under all three profiles. Cookie and configure effects conservatively block subsequent requests in scope. Nested alias analysis may block a whole object. Arbitrary JavaScript effects remain unsupported.

Focused tests 36/36. Full Vitest 273/273, Playwright workspace UI 27/27, forced TypeScript build and lint passed. No generated migration scripts executed. Phase 4 awaits confirmation.

## ISSUE-005 Phase 4 completed · 23 December 2026

Updated conversion-core converter.ts and assertions.ts for scalar params maps, string form fields, a single inline request field update, static Accept headers, typed numeric bounds and redacted print events. Updated backend link.ts for supported helper document declarations and ordinary reassignments, project.ts for readiness and validate-project.ts for request accounting. Tests in coverage-karate.test.ts and project-validation.test.ts cover positive and negative cases. See the capability matrix and implementation plan for boundaries.

Synthetic Articles project validation matched 29/29 caller assertions with 13 requests. A print with an unknown function still leaves two subsequent status assertions partial. The emitted log includes only a fixed redaction notice and source line. Original log output is intentionally not reproduced. Destination review, unsupported mutations and dynamic configuration can still block execution. No generated migration code executed.

Focused Vitest 56/56. Full Vitest 293/293 including focused cases. Playwright UI 27/27. Forced TypeScript build and ESLint passed. Phase 5 awaits confirmation.

## ISSUE-005 Phase 5 completed · 23 December 2026

Conversion-core converter.ts, tracking.ts and validate.ts carry failure locations and command metadata. Frontend diagnostics.ts and IssueGroups.tsx group findings within each file and execution. Review.tsx, App.tsx, ConversionControls.tsx, Project.tsx and style.css add recovery guidance, navigation and expandable detail. Security, dependency and syntax blockers stay distinct. No finding is removed from parity, review or export checks. Only recorded causes are grouped. See the capability matrix for the nine-record example.

Verified with frontend/src/diagnostics.test.ts, Review.test.tsx and frontend/e2e/workspace.spec.ts. Initial build found a test outside the frontend TypeScript boundary and one regression expected the Manual action label. Moved the new test and restored that label. Final focused tests 11/11 and focused UI 2/2. Full Vitest 297/297 and Playwright workspace UI 29/29 including focused cases. Forced TypeScript build, frontend production build and ESLint passed. Runtime migration verification remains outside scope. Phase 6 awaits confirmation.

## ISSUE-005 Phase 6 completed · 23 December 2026

Added tests/corpus.ts and tests/corpus.test.ts and included the reusable fixture module in tests/tsconfig.json. Updated the capability matrix and phase plan. No application logic changed.

The 155 synthetic inputs cover 120 positive syntax combinations, 30 intentional unsupported cases and five multi-step workflows. Single-file conversion and revalidation passed for every workflow. Standard, fixture and API-client projects each matched all 17 assertions in six executions. Stale evidence and edits to the payload, slug, request order and assertions were detected. See [coverage and limitations](reference/CONVERSION-CAPABILITY-MATRIX.md#phase-6-regression-corpus).

Focused Vitest 161/161, full Vitest 458/458 including focused cases, Playwright workspace UI 29/29, total 487. Forced TypeScript build including backend passed. ESLint flagged literal indentation in a test regex. The corrected regex passed lint, compilation and the focused rerun. Frontend production build passed with the existing Vite large editor chunk warning. No live Groq calls or generated migration scripts ran.

All six ISSUE-005 phases are complete. Static evidence supports proceeding to Sprint 15 planning after confirmation. Runtime equivalence remains unverified. Sprint 15 has not started.

## Cart configuration and form migration · 23 December 2026

A resolved JavaScript path previously had no supported translation. The linker now uses a bounded static string-map reader shared with parameterization. Recognized cookie, session ID and nonce literals receive credential checks. Approved substitutions produce empty environment declarations and required-value checks. The single-file prerequisites panel shows static mapping status and source lines. Unsupported dynamic calls remain unresolved and security quarantine still takes priority.

The converter supports named string fields on URL-encoded forms, explicit UTF-8 content type and JSON response parsing for karate.fromString(response). The synthetic cart matched 7/7 assertions in each of three profiles. Review skips remain in place. Confirm JSON format, destination, session lifetime and the existing export restrictions on literal public links. See README for the workflow.

10 focused tests and one paste workflow included in 468/468 Vitest and 30/30 Playwright UI tests. Forced TypeScript build, frontend build and ESLint passed. Vite reported the existing large bundle warning. Synthetic inputs only. No real Groq calls or generated test execution. Sprint 15 remains deferred.


## Pre-Sprint 15 stabilization — single-file conversions and linked helpers

Repeated JSON parsing and unsafe property access now use a per-response body binding with guarded field reads. Regenerated the deterministic sample expectations. Added bounded projection and arithmetic assertions, indexed document containment, trimmed length checks, descriptive outline labels and simple typed status cells. Preserved original ignore tags and annotated unused non-HTTP Background setup. Project validation recognizes these annotations only on the unchanged baseline.

Local Analyze can externalize a password suffix without breaking its username reference. The scanner distinguishes forwarded helper tokens and generated typed argument references from inline secrets. Split helper calls now trigger the same-page dependency prompt. The linker supports a prior flat object argument and a restricted sequential map callback. Project parity tracks the call separately from the callback definition and expands bounded static JSON rows. Added registration UUID, safe field deletion and simple arithmetic-function patterns. See README for exact scope and configuration.

Final verification passed 8 focused checks included in 476/476 Vitest tests across 25 files (two workers, 30-second test timeout), 31/31 Playwright workspace UI tests including the split-call prompt, forced TypeScript build, ESLint and the frontend production build used by Playwright. Earlier runs had two default timeouts and intermediate mapping failures. The final rerun was clean. Additional synthetic static checks matched 21/21 favorites and comments, 8/8 registration, 8/8 JSON-driven, 4/4 advanced and 1/1 reusable authentication assertions with zero TypeScript diagnostics.

No live API or Groq requests and no generated migration tests executed. Actual external helpers must be supplied. Dynamic counts, arbitrary scripts, unsupported transformations and unverified environment values remain subject to review. Static matches do not establish runtime equivalence. Sprint 15 has not started.


## Phase 5 repository documentation

The root README now includes local setup, a worked GET example and synthetic workspace screenshots. The [migration reference](reference/MIGRATION-REFERENCE.md) preserves the previous detailed contracts. Added contributor guidance, a security policy and an unreleased changelog.

The Phase 3 local baseline passed 476 Vitest checks across 25 files and 31 Playwright UI tests. Phase 5 used the local UI with AI disabled for conversion and project analysis. Generated migration tests were not executed. See the Phase 6 verification below.

## Phase 6 local verification

The clean copy contained 147 publication candidates selected with the existing ignore rules. Node.js 24.22.1 and npm 11.19.1 installed 231 packages from the local cache using `npm ci --offline --no-audit --no-fund`. Dependency tree checks, forced TypeScript compilation, ESLint and the frontend production build passed. Vite warned about chunks exceeding 500 kB after minification.

All 476 Vitest checks across 25 files passed with two workers and a 30-second timeout. All 31 Playwright workspace tests passed. With AI disabled the loopback health and conversion endpoints returned HTTP 200, both sample assertions matched, and CLI output matched the expected fixture. All 133 local documentation links passed, including 32 heading links. All 147 candidate files were byte-identical after testing, before this documentation update.

Git staging, remote access, registry downloads and dependency vulnerability auditing were outside this check. No generated migration tests were run.
