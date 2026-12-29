# Complete Project Migration

[Single File Migration and startup](SINGLE-FILE-MIGRATION.md) · [Test results and open issues](../history/MIGRATION-TEST-FINDINGS.md)

Use this mode when Karate features share helpers, configuration or fixtures. The output is a candidate Playwright project, static evidence and review records. No migration action establishes runtime equivalence or authorizes live execution.

## A first project you can reproduce

Start the backend and frontend using the [local setup](SINGLE-FILE-MIGRATION.md#start-locally). Create a local folder named `demo` containing two files. Keep their relative paths exactly as shown.

```text
demo/
  common/lookup.feature
  svc/items.feature
```

**common/lookup.feature**

```gherkin
@ignore
Feature: Lookup
@fetch
Scenario: Get
* url 'https://demo.invalid'
* path 'items', id
* method get
* status 200
* def value = response.id
```

**svc/items.feature**

```gherkin
Feature: Demo
Scenario: Read
* def item = call read('../common/lookup.feature@fetch') { id: 4 }
* match item.value == 4
```

The caller supplies a numeric argument. The helper checks the response and exposes an explicit return field. The caller checks that field. The synthetic address exists only to illustrate migration.

| Action | What to inspect |
|---|---|
| 1. Select Complete Project Migration | Keep Deterministic Only. Decide whether to parameterize sensitive literals before importing. The example needs no credentials. |
| 2. Select Project folder | Choose `demo`, or use Project ZIP with the same relative structure. Confirm both files appear. Import establishes inventory and revision. |
| 3. Analyze project | Expand Dependencies. Follow the call from line 3 to the tagged scenario. The plan should place the helper first. |
| 4. Select Standard Playwright and Convert Project | Expect one helper and one test. Open each generated file. Verify the argument, helper status check, returned field and caller assertion. |
| 5. Validate Project | The tested pair produced STRUCTURALLY_VALID, two matched assertions, one mapped dependency and zero TypeScript diagnostics. This is a baseline for comparison. |
| 6. Start Review | Inspect each item and its source. Check invocation scope and arguments in addition to the helper implementation. Record decisions only after inspection. |
| 7. Preview package | Select the export mode. Inspect inventory, required variables, warnings and blockers. A review package requires acknowledgment. A completed package has separate server gates. |

A single-file upload of both files does not establish the relative call. In project mode, compare the imported tree with the generated tree. A helper-only output can be legitimate, but zero generated tests for a project with a caller warrants investigation.

## Prepare the input safely

- Use an approved sanitized working copy. Folder selection sends eligible entries as relative paths with encoded bytes to the local backend. A ZIP submits an archive. Never select a home directory, real environment file, credential store or authentication state.
- Keep feature files, relevant config, helpers, test resources and build metadata in their original layout. Remove generated reports, dependency trees, build artifacts and nested archives. Duplicate filenames in different directories are valid. Conflicting normalized paths are rejected.
- Current limits are 512 entries, 256 KiB per file, 4 MiB total uncompressed data, 2 MiB ZIP and 6 MiB project input JSON. Files must be readable as bounded UTF-8 text for analysis. Binary or excessive lines can cause quarantine. ZIP paths, traversal, links and expansion are checked.
- The browser rejects ZIPs containing environment files. Remove them locally and rebuild. The backend never needs a filesystem path or repository URL.
- Work is local and in memory. Preserve evidence before clearing the project, changing mode or restarting the server. A restart can invalidate protected revisions.

### Recover blocked files

Select a blocked filename under Security findings. Check its category and line. For a folder, **Edit local copy** reads the original local file into the editor. The original can be visible there. Use a private screen. A redacted server finding does not return the quarantined file body.

Preview a supported synthetic replacement or edit locally. Applying a suggested replacement enables parameterization for the **whole folder**. A same-named replacement can also be selected. Rescan, then analyze again. For ZIPs, correct the file outside the app, rebuild and upload the corrected archive.

Independent eligible files can still convert. A blocked helper can block its callers. Security review can prevent the entire export even when one spec converts. In a three-file test, the safe file converted while the blocked title and its caller stayed blocked. See [the findings](../history/MIGRATION-TEST-FINDINGS.md).

## Supply additional inputs after analysis

**Supply a file** lists missing static resources and their callers. Choose the intended relative location, upload a matching file or paste sanitized content and choose **Add and rescan**. This works for folders, ZIPs and the inline single-file panel. Additions stay in memory, cannot overwrite existing files and undergo the same security, path, size and dependency checks. Fix a quarantined archive member in the original ZIP. Dynamic paths, missing scenario selectors and ambiguous targets need source review.

A single karate-config.js with a final, directly returned object can share static environment references across helpers and callers. Supported lookups use the Java System binding declared through Java.type('java.lang.System') or direct process.env properties. Names use TEST_, QA_, E2E_ or CONDUIT_ prefixes. Multiple configurations, computed keys, alternate returns and unsupported namespaces require manual mapping. Browser configuration and conditional setup are never executed. Review these separately.

Finish supplying files before selecting configuration mappings. Each file addition resets those choices. For an external string such as `conduitEmail` on the right side of a response equality assertion, confirm the proposed file-wide binding only if the type and scope are correct. When no shared mapping exists, the manual name uses `TEST_INPUT_` plus a stable suffix derived from the file path and identifier. Supply the value outside QE Bridge in an authorized environment. Generated configuration checks reject missing values. Review skips, configuration and generated references before considering execution. Changes require conversion, validation and review again.

## Follow each dependency before conversion

Analysis reads source declarations and resource roots without running Java, JavaScript, builds or Karate. It identifies features, configuration, JS/Java helpers, runners, JSON/CSV/XML data, build files, unsupported entries and exclusions. Parse errors belong to individual files. Complexity labels are planning hints.

1. Inspect the reference syntax, source line, scope and target. Static relative paths, supported classpath and this references, tagged targets and some constant aliases can be resolved within the inventory. A matching basename is insufficient evidence.
2. Check missing or ambiguous roots, dynamic targets, unsupported forms and security blocks. Include required resources with correct paths. Avoid guessing dynamic paths. A resolved target means the file was located.
3. Check cycles, shared dependencies and dependency-first planning. A cycle remains visible even if its files resolve. Planning order does not reorder Karate steps.
4. Confirm the generated dependency mapping after conversion. A supported call needs a representable helper contract, compatible arguments, known returned definitions and correct scope. A successful graph lookup does not prove the call was emitted.

Supported helpers are conservative. A selected scenario or simple single-scenario feature with explicit fields is easier to map. Unassigned shared state, arbitrary code, complex object arguments and mutable session setup require scrutiny. Only narrowly supported pure Background initialization can use the callonce path. Global callSingle caching and worker fixtures cannot be assumed equivalent. Java/JS declarations are not converted into invented implementations.

### Conduit-specific checklist

Include `login-helper.feature`, the caller, sanitized configuration for `baseUrl` and `conduitEmail`, and the helper's actual dependencies. Confirm the helper explicitly returns the field the caller reads. Separate scenarios can each declare `loginResult` with the same name. Keep the two calls separate. Sharing a single login could change isolation.

The project linker maps supported base URL references to `QE_BASE_URL` and other destinations to generated names. A named destination can still require manual configuration. Use `<testCase>` when the Examples header is `testCase`. The converter keeps callers skipped for destination review, including destinations used inside supported helpers. Inspect the timestamp, PUT data, both Authorization headers and negative header cases manually.

## Conversion profiles and files

| Profile | Typical output | Check |
|---|---|---|
| Standard Playwright | `tests/`, `helpers/`, `fixtures/` | Playwright request context and relative imports |
| API Client | `tests/api/`, `clients/`, helper and fixture modules | Method, parameters and payload passed through the client |
| Fixture-Based | `tests/`, `fixtures/` and helpers | Fixture registration, lifetime and user isolation |

Directories appear when applicable. Relative source paths distinguish similarly named specs. Approved data can appear under `test-data/` with readers. Supported JSON, CSV and XML are checked. Inspect exported references and data types. Configuration behavior that depends on arbitrary code or external state remains a review task.

Groq is optional and restricted to eligible assertion work with server enablement, approved classification and consent. Parameterized projects use local conversion. Import, dependency analysis, validation, review and export do not call the provider. Do not try to clear a dependency error by enabling AI.

## Validation, editing and review

Use **Validate Project** after converting. Preliminary syntax and link checks have a smaller scope. Filter the validation workspace by file, scenario, status, origin or category. Follow generated line links and compare both editors.

- Read aggregate occurrence counts. A Background can occur in multiple executions. Examples rows can each contribute checks. An indeterminate denominator means unavailable coverage. Do not average individual file percentages.
- Inspect unmatched and partial steps, assertion targets, request stages, duplicate findings, dependency calls and configuration references. Verify the expected response belongs to the same request. A helper definition alone does not prove invocation.
- Compiler diagnostics check generated TypeScript and permitted imports in a controlled workspace. Compiling a skipped or empty test is possible.
- Start Review to inspect deterministic and AI-assisted mappings, skips, configuration, helper behavior and blockers. Acceptance records a local decision. Rejection of an assisted mapping restores its baseline and requires revalidation.
- After manual corrections use **Revalidate Project**. Changes to inputs, profile, generated content or validation evidence invalidate prior readiness. Never manually remove an intentional skip or a migration gate to improve coverage.
- **Complete Review** can record blockers. Only the stronger execution-review readiness gate can support completed export. Runtime remains NOT_PERFORMED. Local records do not authenticate reviewer identity.

## Export and environment configuration

A **review package** can preserve unresolved technical work and skips when security permits. A **review-completed package** requires fresh validation and server-verified completion without required blockers. Acknowledgment cannot override security. Preview success does not establish completed-package eligibility.

Typical ZIP inventory includes `package.json`, `tsconfig.json`, `playwright.config.ts`, `README.md`, `.gitignore`, `.env.example`, tests, applicable helpers/clients/fixtures and approved data. Under `migration/` inspect the manifest, conversion, static parity, dependency, review, unresolved and mapping evidence. Parameterized exports also include `remediation-report.json`. Files and report identities are revision-bound. Fingerprints are not signatures.

Use only the names from the empty template. Supply authorized non-production strings separately through the process environment. Check `QE_NON_PRODUCTION`, destination mappings and all generated TEST names against the exported README. Keep any actual `.env` local and ignored. Playwright does not automatically load it. Even listing tests can load code. Review the archive in isolation before any separate execution decision.

## Implementation and support map

| Operation under `/api/project/` | Responsibility |
|---|---|
| `import`, `analyze` | Inventory, classification, security, revision, graph and readiness. Send original project content again where required. |
| `convert` | Reconstruct the inventory, verify revision and profile, link supported dependencies, generate the candidate and preliminary findings. |
| `validate` | Compare submitted generated files and revision to the reconstructed baseline. |
| `review`, `review/decision`, `review/complete` | Bind decisions and readiness to the current validation and review identities. |
| `export/preview`, `export` | Recheck integrity, security, mode and gating before delivery. |

All these operations use POST. The frontend workflow is in `Project.tsx`, `ProjectRecovery.tsx`, `ProjectValidation.tsx`, `ProjectReview.tsx` and `ProjectExport.tsx`. Backend entry points include `project.ts`, `link.ts`, `convert-project.ts`, `validate-project.ts`, `review-items.ts` and `export-project.ts`. For support, record the failing stage, HTTP status, redacted finding ID, source line and profile. Avoid sharing raw scripts, archives or credentials.
