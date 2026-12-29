# QE Bridge migration reference

[Current quick start](../../README.md#quick-start) ? [Documentation index](../README.md)

This reference preserves the detailed migration contracts and earlier verification snapshots. For the latest run, see the [progress log](../PROGRESS.md).

QE Bridge converts a subset of Karate API features to Playwright TypeScript tests.
The local converter uses deterministic rules.

## Getting started

Use Node.js 24 and npm 11. Run these commands from the repository root.
No environment variables are required for deterministic conversion.

```sh
npm ci
npm run build
npm start --workspace @qe-bridge/backend
```

In a second terminal run `npm run dev --workspace @qe-bridge/frontend`.
Open http://127.0.0.1:5173 and try the synthetic sample. The local REST API
provides health, parse, convert and validate operations. Use Monaco to
review source and generated lines, switch between independent files,
edit output, revalidate and export TypeScript or report JSON.
Source edits invalidate previous results.

## Migration scope

Local rules support Background per execution, multiple scenarios, static
Examples rows, tags, simple variables and references, JSON payloads,
URL/path/params/headers and GET, POST, PUT, PATCH and DELETE. Assertions
include status, simple equality, response headers, supported contains,
multiline literal deep containment, match each and common type markers.
Inspect partial checks and unresolved steps for arbitrary expressions,
wildcards, complex fuzzy predicates, dynamic Examples and external calls.
Project mode supports import, dependency analysis and candidate Playwright conversion.

Structural validation does not establish runtime semantic equivalence.
Review skipped tests and unresolved items even when TypeScript compiles.
Browse the [documentation index](../README.md) or see the [application guide](../guides/QE-BRIDGE-GUIDE.md) for worked examples.

## Local security boundaries

Use only synthetic or approved sanitized files. Keep the unauthenticated
API on loopback with restricted browser origins. The single-file and batch API caps requests
at 1 MiB and five files, each with 64 KiB source and 256 KiB submitted
TypeScript. Redacted secret checks can miss sensitive content. Scripts
stay in browser memory until exported. Protect downloads and clipboard
contents. Conversion and validation do not execute migration scripts.

## Sprint 9 · Complete Project Migration

Choose **Complete Project Migration**, then **Choose folder** or **Upload ZIP**.
The import shows a relative file tree, file types, exclusions and security
warnings. Select a safe file for a read-only Monaco preview. Choose
**Analyze project** for readiness, feature counts, source steps, parser
errors and dependency candidates. Click a candidate to inspect the source
line. **Clear project** or switching back discards this project. The
single-file workspace retains its documents and conversion results.

### Project API

Send JSON to the loopback backend. Both endpoints accept the same request.
The browser resubmits the selection for analysis and checks the revision.
No server-side project storage or filesystem paths are used.

- `POST /api/project/import` screens and classifies files.
- `POST /api/project/analyze` repeats screening and runs static analysis.
- Send `{name, files: [{path, data}]}` with canonical base64 bytes and
  forward-slash relative paths, or `{name, zip}` with a base64 ZIP.
  The folder picker sends only `{path, size}` for policy exclusions.
  The server permits metadata-only entries solely for excluded paths.
- Success includes `ok`, `requestId` and `project`. The project contains
  a name-derived `projectId`, logical root `.`, inventory `revision`,
  `status`, `complexity`, `files`, `summary`, `warnings` and `references`.
  Revision covers normalized paths, sizes, import status and included
  text. Keep the project name and revision together. Quarantined and
  excluded bytes are omitted. Invalid requests use the standard error
  envelope with safe codes such as `UNSAFE_PATH`, `DUPLICATE_PATH`,
  `INVALID_ARCHIVE` and `TOO_LARGE`.
- File IDs use relative paths. A safe entry includes its source. Parsed
  features retain scenario, step and Examples row IDs and original lines.
  Each reference records path, line, category and source syntax. Multiple
  categories can describe one line. See the separate dependency graph for resolved targets.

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

| Complexity | Rule |
| --- | --- |
| UNKNOWN | Awaiting analysis, no eligible features, a blocked file, parse failure, or a feature without scenarios or usable Examples rows |
| HIGH | An unsupported step, special execution tag, or candidate involving Java, custom JS, authentication, dynamic configuration or `karate.callSingle` |
| MEDIUM | Remaining review syntax, static outlines or reference candidates. Project scoring also considers helpers, configuration and unsupported file types. |
| LOW | None of these signals found |

Apply the first matching row. File scores apply to features and project
scores include findings from helpers, configurations and runners.
Manual review counts non-LOW analyzed features. Support labels use
parser commands and conservative syntax patterns. Line scans identify
`call read`, `callonce read`, `karate.call`, `karate.callSingle`, `read`,
classpath, `Java.type` and helper/configuration references. Text inside
strings or comments can produce false positives. Dynamic and multiline
references can be missed. Readiness does not establish convertibility
or runtime semantic equivalence.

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
  Analyze before converting. Sprint 10 adds static cross-file
  dependency resolution.

### Sprint 9 verification

117/117 Vitest tests across 10 files and 10/10 Playwright UI tests passed.
`npm run build -- --force` compiled the backend and checked workspace
types. `npm run lint` and `npm run build --workspace @qe-bridge/frontend`
passed. Vite retained the existing Monaco chunk warning. Run `npm test`
and `npm run test:ui --workspace @qe-bridge/frontend` for regression checks.

## Sprint 10 · Dependency planning

Import a sanitized folder or ZIP in **Complete Project Migration**, then
select **Analyze project**. The **Dependencies** panel shows resolution
counts and grouped planning blockers. Filter by status or select a source
file to inspect direct dependencies, reachable files, reverse links and
declaration checks. Click a source line or open a target to navigate the
read-only editor. Expand **Recommended migration order** for planning
layers. A blocked caller can still have individually resolved edges.

### Resolution rules

`POST /api/project/analyze` reuses the Sprint 9 request and returns
`project.dependencies` with the same revision. Import alone does no
resolution. Keep the project ID, revision and edge ID together. The
existing `project.references` are broad review signals. The graph records
individual recognized calls and resources, so counts can differ.

- [Reference extraction](../../backend/src/references.ts) recognizes
  `call read(...)`, `callonce read(...)`, `karate.call(...)`,
  `karate.callSingle(...)`, `read(...)`, `karate.read(...)`,
  `Java.type(...)` and resource prefixes. Supported split calls span up
  to eight lines and 16,384 characters. Simple quoted Karate `def` paths,
  aliases and calls through assigned reads use scenario-local state with
  Background inheritance. Uncertain expressions remain unresolved.
- [Resolution](../../backend/src/dependencies.ts) matches normalized,
  case-sensitive inventory paths. Unprefixed references use the source
  directory with possible imported caller directories considered for
  conflicts. `this:` explicitly selects the current directory. Relative
  `file:` paths use the logical project root as a planning assumption.
  Absolute paths and attempts to escape the root are blocked. A simple
  `.feature@tag` selector requires one matching scenario. See the
  [Karate path documentation](https://docs.karatelabs.io/core-syntax/actions/).
- `classpath:` uses conventional `src/test/resources` and present
  `src/test/java` folders, literal Maven `testResource/directory` entries
  and simple Gradle test resources `srcDir` or `srcDirs` declarations.
  With no roots it uses the imported root. Multiple matching resources
  stay ambiguous. There is no basename fallback. Java types use declared
  package and class names. Runtime profiles, class loaders, dependency
  JARs, generated resources and dynamic build logic require manual review.
- Each edge retains its operation, dependency type, source and available
  scenario/step IDs, line, scope, target and tag information, reason and
  warnings. Unsafe syntax is redacted and dynamic fragments can be
  abbreviated. Call, callonce and callSingle remain distinct. Explicit
  auth bindings or feature tags provide authentication evidence. A
  login-like name alone only contributes a Sprint 9 review hint.

| Status | Meaning |
| --- | --- |
| RESOLVED | Unique inventory match. Behavior remains unverified. |
| MISSING | No matching file, class or selector |
| AMBIGUOUS | Multiple plausible targets or scenarios |
| DYNAMIC_UNRESOLVED | Value requires runtime context |
| UNSUPPORTED | Unsupported syntax, selection or file format |
| SECURITY_BLOCKED | Excluded, quarantined or unsafe resource |

### Static inspection and planning

[File inspection](../../backend/src/facts.ts) records declarations, simple
JavaScript exports, parameters, returned object keys, Java classes and
common methods. Configuration analysis records recognized variables,
environment names, base URL and authentication hints. Only selected
booleans and small integers appear as literal values. Other values,
YAML, runtime functions and dynamic settings need manual mapping.
JSON is parsed as data. CSV checks require consistent column counts and
single-line records. XML checks cover a restricted structural subset
with no external entities, DTD loading or schema validation. Scanning
cannot interpret every escape, comment, computed expression or dialect.
Review uncertain matches against the source.

The [directed graph](../../backend/src/graph.ts) keeps parallel references,
unresolved target IDs and file-level direct, transitive and reverse
lookups. Shared helpers have multiple distinct consumers. Iterative
reachability groups mutually reachable files, including self-loops.
Each group lists members and one representative cycle. Cycle membership
does not change edge resolution status. Unresolved references, circular
groups, failed parses and invalid or unsupported data block planning.
Blocks propagate to consumers. Remaining layers put dependencies before
their consumers without changing test execution order.

Unknown readiness retains precedence. Blocked features become HIGH
unless already UNKNOWN. Other LOW features with dependencies become
MEDIUM. The summary separates resolution counts, cycle groups, shared
helpers and blocked files. These results establish neither conversion
completeness nor assertion parity or runtime equivalence.

Sprint 9 limits remain in force. The graph permits 512 imported file
vertices and 5,000 references. Traversal visits a file at most once per
start. Classpath and caller expansion each have a 100,000-check budget
and alternatives have a 20,000-entry budget. Analysis uses no server
file lookups, remote requests, Groq calls, environment values, build
execution or imported code execution. Conversion is available separately
through the Sprint 11 endpoint.

### Sprint 10 verification

- `npm test` passed 131/131 Vitest checks across 11 files.
- `npm run test:ui --workspace @qe-bridge/frontend` passed 11/11
  Playwright tests, including dependency navigation and planning.
- `npm run build -- --force` passed strict compilation and backend emit.
  `npm run lint` and `npm run build --workspace @qe-bridge/frontend`
  passed. Vite retained the Monaco bundle size warning.
- Provider traffic was mocked. No imported or generated tests were executed.

## Sprint 11 · Project conversion

1. Start the backend and frontend using the setup commands above.
2. Choose **Complete Project Migration**, import a sanitized folder or ZIP,
   and select **Analyze project**. Review blocked files and dependency order.
3. Choose a framework profile. Optional **Directories and conventions**
   settings control directory names, imports and test/helper naming.
4. Keep **Deterministic Only** or explicitly confirm **AI-Assisted** for
   eligible assertions. Select **Convert Project**.
5. Review the feature results, unresolved items, dependency mappings,
   configuration and preliminary checks. Select a generated file to see
   its source and output side by side. Acknowledge manual review before
   copying or downloading an individual candidate test. Supporting files
   are separate. Validate the project to preview the complete Sprint 14 ZIP.

Changing profiles, options or input clears the previous candidate. Keep
the original source selection available for revalidation. All project
processing is in memory. The original single-file workspace remains
available separately.

### Profiles and generated files

| Profile | API value | Default organization |
| --- | --- | --- |
| Standard Playwright | `standard` | `tests/` with direct Playwright requests |
| API Client Architecture | `api-client` | `tests/api/` and a typed `clients/api.ts` forwarding the supported verbs to the current request context |
| Fixture-Based Architecture | `fixture` | `tests/` and `fixtures/api.ts` exposing the current test's request context through a test-scoped fixture |

Profiles share `helpers/`, `fixtures/` for supported authentication helper
functions, `test-data/`, `playwright.config.ts` and a blank `.env.example`.
Directories appear when populated. For example, `billing/items.feature`
becomes `tests/billing/items.spec.ts` in the standard profile. Referenced
single-scenario helpers can instead produce `helpers/billing/items.ts`.
Tagged selections from multi-scenario features can produce extra
line-qualified helper modules alongside a review-gated test file.

### Conversion API

`POST /api/project/convert` accepts JSON. Pass the original Sprint 9
import request under `project`, plus the exact `revision` returned by
analysis, and optional `profile`, `settings` and mode fields. For example,
with `originalImport` and `analysis` already in memory, construct a request
body in TypeScript as follows.

```typescript
const body = {
  project: originalImport,
  revision: analysis.project.revision,
  profile: 'api-client',
  settings: {
    testDir: 'tests/api', helperDir: 'helpers', fixtureDir: 'fixtures',
    clientDir: 'clients', dataDir: 'test-data',
    imports: 'js', naming: 'preserve'
  },
  mode: 'deterministic'
};
```

The backend reimports the data and recomputes the dependency graph.
Do not submit a client graph, file statuses or custom template code.
Revision mismatches and output collisions return 409. Directory settings
use relative slash-separated names containing letters, digits, hyphens
and underscores. Imports are `extensionless` (default) or `js`. Naming
is `preserve` (default) or `kebab`. Duplicate normalized output paths and
file/directory conflicts are rejected.

The response includes `requestId` and `candidate`. Inspect `files` for
generated content, output kind, source and dependency paths, provenance
and status. `results` contains file outcomes, scenarios, step and assertion
mappings, origins, validation and available AI decisions. Also inspect
`taggedHelpers`, `assertionOrigins`, `blockedSteps`, `dependencies`,
`unresolved`, `unresolvedItems`, `configuration`, `issues`, `securityFindings`,
`summary` and `preliminary`. The statuses are `CONVERTED`,
`PARTIALLY_CONVERTED`, `BLOCKED`, `UNSUPPORTED` and `FAILED`.
A successful request can contain incomplete files. The overall status
summarizes source migration. Configuration still requires review.

### Supported cross-file behavior

- The planner visits eligible files dependency-first. Parse failures,
  cycles and unsupported dependencies remain visible. Independent files
  can proceed. The shared renderer retains Background and Examples
  expansion, scenario tags, source IDs, execution order and assertion lines.
- Supported calls include assigned `call read('helper.feature')` and
  `karate.call('helper.feature', { id: 4 })` using consistent scalar
  object arguments and explicitly defined return fields. A unique
  `@tag` can select an ordinary scenario. Complex argument expressions,
  conflicting signatures, implicit session state and unsupported unassigned
  calls require review. A terminal call with no subsequent consumer can
  use a supported request helper. Pure shared definitions can expose
  their fields to the caller.
- Background `callonce` accepts only immutable scalar definitions with
  no arguments or side effects. Generated module constants preserve
  value sharing within the calling feature. No worker or global cache
  models network initialization. Stateful `callonce` and `callSingle`
  remain unresolved. Unsupported global authentication setup can block
  the entire project.
- Authentication helper candidates use the current request context,
  explicit response extraction and scoped header expressions such as
  `'Bearer ' + auth.access` when accepted by the security scanner.
  Sensitive assignments, including some Authorization header patterns,
  may be quarantined. No automatic login or cross-user token reuse occurs.
- Validated and screened JSON, CSV and XML files keep their relative
  paths. JSON assignments and direct JSON request reads can use generated
  readers with paths relative to the candidate project root. CSV and XML
  reads that require Karate-specific interpretation remain unresolved.
  Java and JavaScript declarations have no inferred implementations.
- Candidate configuration maps recognized base URL references to
  `QE_BASE_URL`. Other destinations receive per-source placeholders.
  Only explicit synthetic `.invalid` destinations are retained directly.
  Review the configuration report for safe literal metadata, environment
  names and dynamic values. Supply environment settings separately after
  approval. No real values are loaded. Karate connection and read timeouts
  have no automatic mapping to a whole-test deadline.

### Safety and validation

AI mode requires server enablement, `mode: "ai-assisted"`, `aiOptIn: true`
and `dataClassification` set to `synthetic` or `approved-sanitized`.
Only independent features without linked project context, Examples or
Background matches are considered. A conservative budget reserves up to
eight source match steps across eligible files. The existing provider
receives only approved unresolved assertion context. Linked features,
helpers and project files stay local. Accepted assistance remains skipped
pending review. Failed assistance retains the deterministic baseline.

The import limits still apply. Conversion allows up to 32 feature files,
64 KiB per feature, 100 executions and 500 expanded steps per feature,
2,000 expanded steps overall, 32 extra tagged helpers, 4 MiB generated
content and 16 MiB serialized candidate content. Output security checks
and import/path checks run before returning a candidate.

Standalone conversions use the existing validator before profile
adaptation. Linked conversions use the renderer's structural and syntax
checks without full type checking. Preliminary checks inspect final
TypeScript syntax, relative imports, required files and environment
placeholders. This does not establish cross-file type safety, assertion
parity after assembly or runtime equivalence. Use Validate Project for
comprehensive project-level static validation. No tests are run by
conversion. Every candidate requires human review.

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

## Optional Groq assistance

1. Open `backend/.env` in a local editor. If absent, copy the root
   `.env.example` to that location. The file is ignored by Git.
2. Set `AI_ENABLED=true` and paste the full project key from the
   [Groq console](https://console.groq.com/keys) after `GROQ_API_KEY=`.
   Use a fresh key if the old one was sent to another provider.
   Never put keys in frontend code, chat or the tracked example file.
3. Keep `GROQ_MODEL=openai/gpt-oss-20b` or select `openai/gpt-oss-120b`.
   Both support [strict structured outputs](https://console.groq.com/docs/structured-outputs).
4. Restart the backend from the workspace root with
   `npm start --workspace @qe-bridge/backend`. Existing shell variables take
   precedence over the file. Refresh the frontend at http://127.0.0.1:5173.
5. Check http://127.0.0.1:3000/api/health for `capabilities.aiEnabled`.
   This checks local configuration only. Select AI-Assisted and confirm
   transmission only for synthetic or approved sanitized content.
   Check the Assertions tab for AI-assisted origins and the report for
   attempts, accepted mappings and provider errors.

The backend now uses Groq Chat Completions. Legacy XAI settings are ignored.

The build compiles the workspaces into their respective dist directories
and type-checks the tests. Use `npm run test:watch` during development.

Default provider limits are `AI_TIMEOUT_MS=10000`, `AI_MAX_RETRIES=1` and `AI_MAX_INPUT_SIZE=4096` bytes.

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

## Convert a feature

Run from the workspace root after installing dependencies.

```sh
npm run --silent convert -- samples/karate/get.feature > get.spec.ts
```

The command builds conversion-core and writes TypeScript to stdout. Review
the output before running it. Use a UTF-8 terminal for output redirection.
The CLI never executes the generated tests.

- Exit 0 means conversion completed.
- Exit 2 means partial output. Review the JSON warnings on stderr and the
  skipped tests marked in the generated file.
- Exit 1 means a usage, input or parsing error.

For programmatic use, import `convertKarate` from `@qe-bridge/conversion-core`.
Pass feature text and check `ok` first. A parsed result has `code`, `complete`
and `warnings`. A parse failure has `errors`.

## Layout

- `backend/` hosts the local API and `frontend/` contains the migration workspace.
- Both depend on `@qe-bridge/conversion-core` in `packages/conversion-core/`.
- `tests/` covers workspace linking, parsing and conversion.
- `samples/karate/` and `samples/playwright/` are reserved for synthetic or public demo data.

See [Sprint progress](../PROGRESS.md) for verification and limitations.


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

## ISSUE-002 — Local data parameterization

Select **Parameterize sensitive literals** before parsing or converting a single file or a batch, or before importing a folder or ZIP. This opt-in preserves the existing quarantine policy by default. The API accepts `parameterize: true` on each feature input or inside the project request. Repeat the project setting for analysis, conversion, validation, review and export. Clear the inventory to change it. Changing the single-file setting clears prior outputs after confirmation for manual edits.

The local backend scans the input and uses parsed step, Background and Examples locations to prepare a line-preserving working copy. It rescans the copy before conversion. The original disk files are unchanged. The Security remediation panel shows source locations, categories, redacted mappings, scope, generated variable names and review requirements. Follow Security findings for any remaining blocks. Correct these locally or replace the file or archive and rescan.

Supported cases include plain quoted string definitions, supported JSON request and definition fields, complete Authorization header strings, quoted string Examples substitutions, supported helper arguments and returned definitions, JSON readers shared by project features and simple literal assignments in karate-config.js. Configuration binding requires a straight-line function fn with an empty config object, individual config.field assignments and return config on separate lines. Dynamic setup still requires manual review.

Names use TEST, a category, a path-derived identifier, source line and ordinal. No part is derived from the sensitive literal. References to one declaration retain that binding across requests and assertions. A Background declaration is reused across its scenarios. Separate declarations and Examples cells retain separate names even when the original text matches. Use explicit source variables to express sharing. Repeated literal text alone cannot establish an assertion relationship.

Download the empty .env.example for a converted file or use the project template and migration/remediation-report.json. In an authorized isolated test environment inject the exact required strings as process environment variables using your approved secret manager. For an Authorization header supply the entire value including its scheme. Do not commit values, populate the template or assume automatic .env loading. Absent or empty required values trigger a named configuration error on use. Existing destination checks still apply.

Parameterized conversions stay local. Groq receives no parameterized source or remediation records. Export rechecks security and technical gates. Review each mapping, including shared configuration, against its intended scope. Missing configuration declarations or changed implementations require revalidation. Project revisions include the setting and a process-keyed fingerprint of original remediated bytes. Reimport after restarting the backend. Static checks do not establish runtime equivalence or authorize execution.

Limitations include conservative pattern matching, plain unescaped nonempty strings only, 128 parameters per file and 512 per conversion project, and the existing project workload caps. Unsupported expressions, ambiguous types, private keys and high-risk key signatures retain the correction or quarantine workflow. Unrelated eligible files may still convert. Any remaining prohibited content prevents project export.

ISSUE-002 verification passed with 7 focused Vitest cases and 1 focused browser case included in the final 183/183 Vitest and 19/19 Playwright UI results. Forced TypeScript compilation, ESLint and the frontend Vite production build passed. Vite warned about large editor chunks. The suite used synthetic data and mocked transport. No generated scripts, configuration or real Groq requests ran. ISSUE-002 is complete for the supported static patterns. Sprint 15 remains deferred.

### ISSUE-002 Part 2 completed

Single files and imported projects now consume the Part 1 analysis through the shared parameterize entry point. Expand scoped references in Security remediation to navigate to request and assertion lines by execution. Confirm repeated text within a file separately. Only explicit references share a binding. Complex expressions and unsupported scopes still require local correction. Blocked dependencies remain subject to existing project gates while independent files can proceed.

Reimport parameterized projects after this update. The revision marker changed to invalidate earlier evidence. Review required configuration and source lines before export. The redacted migration/remediation-report.json carries the scoped references and review reasons. Copy the empty .env.example names and supply nonempty strings through an authorized local process environment. Never upload or commit actual values. Parameterization grants no Groq or runtime permission. Static parity cannot verify runtime behavior.

Part 1 verification passed 14/14 tests. Focused integration checks passed 52/52. Full regression passed 197/197 Vitest tests and 21/21 Playwright UI tests (218 total). Forced TypeScript build, ESLint and frontend production build passed. Vite reported a large chunk warning. No live Groq requests or generated migration tests ran. ISSUE-002 completed. Sprint 15 remains deferred.

## Form posts with JavaScript configuration helpers

Use Convert in Single File Migration and supply the requested helper at its relative path, or import the project with local parameterization enabled. Use sanitized inputs only. A supported assigned call read loads a zero-argument fn with one empty object, separate plain string assignments and a return of that object. Blank lines and standalone // comments are allowed. The converter reads these declarations as data. Computed fields, duplicate writes, arbitrary functions, session generation and cached calls require review.

A generated TypeScript reader keeps string field types intact. Check the source-line mappings and download the empty .env.example. Keep the reader with the test. Supply fresh cookies, nonces and approved non-production destinations through the local process environment only after review. All mapped helper fields require values, including unused fields in the returned object. Never paste live session values. No automatic cookie renewal or nonce generation is provided.

URL-encoded forms support an explicit application/x-www-form-urlencoded Content-Type with optional UTF-8 charset. The exact karate.fromString(response) declaration targets JSON response text only. Non-JSON responses need manual translation. Logging is redacted. Linked tests remain gated for configuration review. ZIP export separately rejects literal public URLs in generated files, including Referer headers and expected links. Use an approved isolated fixture before export and review any expectation changes.


## Single-file stabilization before Sprint 15

After updating, restart the local backend with `npm start --workspace @qe-bridge/backend`. Refresh the frontend and analyze the original feature again. Old generated previews do not update in place.

1. Choose **Analyze** for local parameterization. Review the generated names and supply only approved configuration at runtime. A supported password derived from a string variable and a quoted suffix keeps its variable reference and moves the suffix alone into an environment variable. Do not put the full password into that suffix setting.
2. Paste or upload the requested helper and JSON files under their matching paths. A split assignment followed by a literal `call read(...)` can take a previously declared flat credentials object. An external helper must still be supplied and its returned fields must be supported.
3. Choose **Convert** and check the assertion mappings. Review any environment or destination mappings and any remaining unsupported steps. An intentional `@ignore` stays skipped. An ignored HTTP test keeps its request dependencies within the skipped body. A non-HTTP scenario can omit unused Background request setup with an explicit annotation.

The converter reuses one unknown-typed JSON body per response and reads properties through a checked accessor. It supports single-field wildcard membership, negative membership, projected array checks, indexed JSON object containment, numeric increments and trimmed nonempty string checks. Safe Examples labels distinguish otherwise identical titles. Typed Examples cells are limited to supported simple literals.

Registration support includes the specific Java UUID factory, substring and hyphen removal pattern, deletion of an Examples-selected field on a known nested object, and typed status comparisons. Simple arithmetic functions accept a single numeric argument and a supported literal operation. These patterns do not enable arbitrary JavaScript or Java execution.

For JSON-driven creation the supported callback forwards one article and a helper-derived auth token, logs redacted events, returns the helper result and is immediately used by a sequential `karate.map`. The validator can expand 1–128 static JSON rows into separate helper contexts within existing project limits. Unknown counts require review. Helper logic, request destinations and credentials still require local verification. Structural matches provide no runtime guarantee.

