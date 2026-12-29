# How QE Bridge security blocking works today

**Current behavior and diagnosis · 22 December 2026**

[Single-file workflow](../guides/SINGLE-FILE-MIGRATION.md) · [Project workflow](../guides/COMPLETE-PROJECT-MIGRATION.md) · [Migration test findings](../history/MIGRATION-TEST-FINDINGS.md)

## Why the flow stops

**One unresolved scanner match can stop an entire feature, including otherwise supported scenarios.** This is a file-level admission decision. The scanner can label a match uncertain while the application still blocks it. A high severity label describes possible impact. It does not establish that a credential exists.

Three separate decisions explain most reports of being stuck.

1. **Detection.** Does any line resemble protected information? Some rules inspect unmodified text, including headings and comments.
2. **Remediation.** Can the application produce a safe, traceable working copy? This requires the whole copy to pass rescanning. Partial success is retained as redacted metadata only.
3. **Permission.** May this particular operation proceed? Parsing, conversion, external assistance, validation, review and ZIP export have different checks. Passing one check does not grant the others.

The exact Bearer title below now passes. The scanner still treats credential-shaped text in labels as security evidence. Keep real credentials out of the workspace.

## Start here if you are blocked

| What you see | What stopped | Next action |
|---|---|---|
| INPUT L2, TOKEN, AUTH_SCHEME on a descriptive title | Raw text matched an authorization scheme | Verify that it is only a title. In a working copy, rename it to `Read the current user after authentication`. Check name-based selectors. Rescan. |
| Several findings including a title and an email or password | One unresolved match may have prevented all replacements from being accepted | Correct the ambiguous context first. Analyze again with parameterization enabled. Check which findings remain before changing test data. |
| INVALID_TOKEN_FIXTURE | A negative test resembles a literal Authorization value | Preserve the intended negative case. See the Examples walkthrough below. Never substitute a working token. |
| INPUT with PRIVATE_KEY or KEY_SIGNATURE | Prohibited material or a high-risk signature | Stop. Remove the artifact from migration input. Follow the applicable credential incident process if genuine. Do not paste the value into support messages. |
| OUTPUT after an edit | Submitted generated code triggered scanning | Follow the generated line link, correct the output and revalidate. Changing only the Karate input may not address it. |
| SECURITY_BLOCKED on a project entry | The backend withheld the file body | Select the blocked file, inspect the redacted reason and use a local copy or corrected archive. |
| Project validates with SECURITY_REVIEW | A file, dependency or generated output still has a security issue | Inspect security findings and dependency edges before starting approval. A clean compiler result cannot override them. |
| Security error only at export | The final package has additional policy and integrity checks | Inspect edited files, destinations, forbidden content, package paths and skip findings. See the export section. |
| HTTP 200, INCOMPLETE, unsupported steps or zero matched assertions | Conversion ran and could not preserve behavior | Inspect missing variables, helpers and requests in the migration report. Do not keep changing security settings. |

**Keep actual values out of tickets, screenshots and exported diagnostics.** Share the file's sanitized relative name, finding ID, source line, stage, category, parameterization setting and a fictional minimal reproduction.

## Exact reproduction of the Bearer title problem

```gherkin
Feature: Demo
Scenario: Extract the user from bearer token
* url 'https://demo.invalid'
* method get
* status 200
```

The isolated example previously returned HTTP 422. It now passes Parse, Analyze, deterministic conversion and project validation. A review ZIP containing the generated title passed its final scan.

### Why it works

The scanner identifies feature, scenario, comment, generated test description, assignment, Authorization, executable, configuration, JSON and unknown contexts. Only the scheme rule recognizes narrow descriptive phrases such as `bearer token` and `Basic checks` in label contexts. Independent evidence remains visible. Header assignments, opaque scheme values and unknown contexts have stricter treatment. Provider and mapping scans do not inherit label handling.

Recovery still applies when a different phrase is ambiguous. Check the reported line before editing anything. A title change can affect selectors.

### How to distinguish this from a dynamic header

```gherkin
And header Authorization = 'Bearer ' + loginResult.authToken
```

The prefix is a quoted string and the value comes from a reference. An accepted dynamic expression suppresses the assignment signal for that shape. The scanner still checks other evidence. A reference to a literal through a local alias can still trigger AMBIGUOUS_AUTH.

A clean security scan does not create `loginResult`. The converter still needs a valid helper result and a usable URL. A dynamic header derived from `response.token` passed the isolated security check. The unresolved Conduit helper is a separate conversion problem.

## From browser to security decision

```text
Local editor, file picker or project archive
    |
    +-- Browser checks and local API request
    |     Filename, request schema, paths, encodings and limits
    |
    +-- Existing scanner on original content
    |     Prohibited signature or private key -> no automatic replacement
    |     Supported literal + opt-in -> create working copy
    |     Rescan copy, check residual values and source references
    |
    +-- Unresolved finding
    |     Single file -> reject operation with redacted details
    |     Project     -> quarantine file and propagate blocked dependencies
    |
    +-- Eligible content
          Parse and deterministic conversion
          Optional eligible AI work under separate checks
          Output validation and security review
          Project review gates and final export checks
```

The application is local, but analysis is **not browser-only**. The browser submits the working source to the local backend. Folder data is encoded for transport. Encoding is not redaction. ZIP bytes also reach the backend for inspection when the browser permits upload. Turning off Groq does not disable local scanning. Keep sensitive production material outside the migration workspace.

### Single File Migration

- **Parse** uses the current parameterization setting. **Analyze** opts the current file into parameterization and uses the parse endpoint. **Convert** runs the conversion path. All three depend on the input gate. Running Convert instead of Analyze cannot bypass it.
- `readInput` validates the request, filename, nonempty content and bounds. It scans the original source. With opt-in, and without prohibited key evidence, it calls `parameterize`. A returned copy is rescanned. If no copy is returned, the original findings are used.
- Revalidation also scans submitted generated code as OUTPUT. A retained finding raises `RequestError('SECURITY_REVIEW')`. A standalone request returns HTTP 422. With multi-file processing, inspect each individual result.
- A blocked source may have been examined internally to find safe replacements. It does not proceed to normal conversion. Existing output and review information must not be treated as a current successful result.
- A filename itself may be rejected by the mapping scanner or filename rules before line-level analysis. Size and schema errors are separate from secret detection.

### Complete Project Migration

- Folder and ZIP imports validate paths and limits. Generated files, environment files, credential stores and private artifacts can be excluded by path before text inspection. The UI can reject a ZIP containing environment files before upload.
- `inspect` reads eligible entries as bounded UTF-8. Binary content, invalid encoding or excessive line length can produce SECURITY_BLOCKED without a conventional secret line. Check the file warning too.
- The backend scans and attempts the same parameterization as single-file mode when selected. It also checks sensitive XML fields, CSV headings, certificate blocks and certain empty sensitive assignments. A project file can therefore fail a project-specific check even if a similar single-file snippet passes.
- A blocked file returns safe metadata, counts and redacted findings. Its body is withheld. EXCLUDED means policy skipped the entry. UNSUPPORTED means no supported handling. PARSE_FAILED means parsing failed. These states require different corrections.
- A dependency edge to a blocked file remains visible. The affected caller can be blocked while unrelated features continue. Imported or analyzed does not mean every file passed.
- Project validation includes quarantined entries, security-blocked edges and generated output findings. Security review takes priority over an otherwise successful static result. The full archive has a project-wide gate.

**Observed project example:** In the earlier three-file reproduction, a harmless title quarantined one feature. Its caller was blocked. The independent GET converted. Both known assertions matched, but aggregate assertion coverage was unavailable and the project remained in SECURITY_REVIEW. A summary count for safe files alone cannot certify the package.

## Reading a finding

```text
items.feature:INPUT:2:TOKEN:AUTH_SCHEME
```

| Field | Interpretation |
|---|---|
| `items.feature` | Filename or relative source identity. Check the folder for duplicate basenames. |
| `INPUT` | Original submission. OUTPUT is generated text, BASELINE is comparison code, MAPPING is metadata or scoped context, PROVIDER is an AI response. |
| `2` | One-based line in the indicated origin. Some package-level errors lack a meaningful source line. |
| `TOKEN` | Family of detected evidence. |
| `AUTH_SCHEME` | Specific detection pattern. RULE is used if there is no named subtype. |
| `HIGH` | Potential impact associated with the category. |
| `UNCERTAIN` | The evidence does not establish a real credential. This can coexist with BLOCKING. |
| `MANUAL_REVIEW_REQUIRED` | Automatic remediation was not accepted for this input. It does not offer a force-approve action. |
| `[REDACTED]` | The diagnostic deliberately withholds the line's contents. Inspect an authorized local copy if needed. |

Finding IDs combine filename, origin, line, category and pattern. They identify a location and detection class rather than the secret itself. A changed line can produce a different ID. Do not use a matching ID as proof that the underlying revision is unchanged.

The scanner combines equivalent token assignment and scheme signals where recognized. Presentation also deduplicates by finding ID. One line may still have multiple independent categories. Multiple occurrences on the same line can collapse into one displayed finding. The single-file failure serializer limits details to 100. Project inspection returns up to 20 detailed findings per file and a separate count. Rescan after corrections.

## Detection families

| Category | Examples of evidence | Default severity |
|---|---|---|
| PRIVATE_KEY | Private-key block marker | Critical |
| CREDENTIAL | API key, client secret or credential assignment | High, critical for KEY_SIGNATURE |
| TOKEN | Authorization assignment, token-shaped value, Basic or Bearer scheme text | High |
| PASSWORD | Password, password alias or passphrase assignment | High |
| ENVIRONMENT | Populated sensitive environment assignment | High |
| PERSONAL_DATA | Email-shaped text, phone-like text or long numeric identifiers | Medium |
| CONFIGURED | Additional patterns or project-specific sensitive structures | High |

These are heuristics. The scanner cannot establish ownership, validity, expiry or synthetic origin. Ordinary usernames alone are not a credential category. An email-shaped username can still match PERSONAL_DATA. An empty `.env.example` declaration and a populated environment assignment are different inputs.

Supported references include selected embedded expressions, known variable reads, generated environment references and recognized schema markers. For example, `"#(password)"` as a complete supported field reference and `match response.user.token == '#string'` do not themselves supply a literal secret. The definition that supplies a reference still needs inspection. Arbitrary composite expressions are not evaluated.

### Configuration references

A complete static `System.getenv('CONDUIT_PASSWORD')` assignment in input is a reference. It needs no literal replacement. Check **Environment mappings** for the name and line. Dynamic names, fallback expressions, hardcoded assignments and other independent evidence remain subject to scanning. Output and provider checks are separate. Only supported direct bindings are generated. The application never reads the requested value.

## How partial replacements work

With parameterization enabled, a supported email declaration plus an unsupported password expression produces a redacted recovery record for the email and a separate remaining finding. No draft source is returned or admitted. Fix the remaining expression locally and rescan. The backend rebuilds scoped mappings from the submitted copy. Changing line positions or filenames can change generated names.

- `REPLACED` identifies a literal removed in the internal draft. This says nothing about whole-file admission.
- `PENDING` can indicate a value still appears elsewhere or a candidate awaiting handling. Unsupported forms and uncertain cases require correction.
- The single-file error carries `error.recovery` alongside `error.securityFindings`. Project entries use `recovery`. Only accepted remediations feed conversion and template generation.
- Private-key markers, credential signatures, invalid source structure and workload limits can prevent any plan being produced. Existing caps still apply.

The inventory adds `migrationState` to existing statuses. A quarantined file has no source body. Required callers show `DEPENDENCY_BLOCKED` with graph reasons. Other eligible features may become `CONVERTIBLE` and then `CONVERTED`. Global setup that cannot be isolated remains a project constraint. Export rechecks the entire candidate.

Findings carry a stage, pattern, qualitative confidence and recommended recovery action. Input, output, project, provider rejection, export security and package integrity are distinct. The validation identity includes a backend instance marker. Revalidate and start a new review after restart.

### What a successful plan does

- Works on a line-preserving copy. Supported patterns include eligible quoted declarations, JSON fields, complete authorization strings, selected Examples cells, shared JSON and simple configuration assignments.
- Creates names from category, file identity, source line and ordinal. Repeated references to one declaration can share a name. Separate declarations with identical text are kept independent and may require relationship review.
- Provides redacted remediation items, scoped source references and generated locations when available. The template lists names with empty values. Required values are strings. Missing or empty values can trigger a named configuration error when used.
- Defers ambiguous expressions, uncertain scope, unsupported shapes and bounded-workload failures. The current transform accepts at most 128 items per file. A malformed or unsupported source may prevent automatic extraction.
- Never populates a real environment file. Actual environment values belong in a separately authorized local environment. A project classified as synthetic still undergoes scanning.

### Negative authorization fixtures

The current scanner recognizes a narrow Examples row containing the invalid-token label and a specific fictional Authorization value. It reports INVALID_TOKEN_FIXTURE. That is a request for review, not proof that the value is safe. A supported Examples column used as an entire `def` or `request` object can be parameterized when the row contains a supported single-property Authorization object.

Preserve the original negative-test intent. A later authorized test environment would need the complete intentionally invalid header. An empty headers object, a missing header and an invalid credential are distinct cases. Check the generated request as well as the expected 401. Static string maps and empty objects are supported for `headers requestHeaders`. Other expressions need review. Passing the scanner does not add support for that step.

## Operation-specific gates

| Operation | What permits progress | What still stops it |
|---|---|---|
| Local parse | Safe input or accepted working copy | Remaining input findings, prohibited artifacts or request checks |
| Local deterministic conversion | Admitted input and supported source structure | Unsafe generated output can be rejected. Unsupported syntax can instead produce skipped or incomplete tests. |
| Groq assistance | Backend enablement, explicit consent, approved classification, eligible item and clean minimal context | Parameterized work is kept local. Unresolved security findings, insufficient context or ineligible items prevent transmission. |
| Output revalidation | Fresh source and generated code that pass applicable checks | Output findings can reject an edited result even after the source was accepted. |
| Project review | Current revision and server-reconstructed validation | Human decisions cannot clear technical or security gates. |
| Review ZIP | Current permitted package, required acknowledgment and passing security checks | Security restrictions apply even when review mode allows incomplete technical work. |
| Review-completed ZIP | All applicable security checks plus fresh validation and completed required review | Changed content, stale evidence, missing requirements or unresolved blockers |
| Runtime | No runtime authorization is issued by this workflow | Runtime verification remains NOT_PERFORMED. |

The AI path separately scans scoped request metadata and candidate provider output. A provider-only finding can be advisory for the retained deterministic output because the unsafe proposal was rejected. It is not permission to use the rejected fragment. A provider failure, an ineligible assertion and an input security block have different causes.

### Why export can still fail

`prepareExport` checks the validated security state and candidate findings before creating a ZIP. Further checks cover unexpected files, reserved paths, permitted edits, disallowed literal destinations, unsafe XML declarations, sensitive structured data and unresolved skip integrity findings. Package assembly also scans final content as OUTPUT. Some of these return a generic security error even if the original source scan was clean. A package error does not always identify a password.

After a correction, refresh the project inventory and repeat analysis, conversion, validation, review and export preview as applicable. Project identity includes the parameterization setting and protected fingerprints of remediated or blocked entries. Same-size replacements can change the revision. Restarting the backend can change these protected revisions. Reimport if required.

## Recovery in the current UI

**Single-file or pasted source**

1. Open Security findings and identify the origin and line. If the line is not shown, scroll past the summary and use the finding link.
2. For a harmless heading, select the relevant replacement in **Review a local copy**. Preview the entire replacement. Confirm that it preserves scenario selection and meaning.
3. For supported sensitive fixtures, prefer **Analyze** or **Parameterize and rescan** before replacing test data. Use approved synthetic alternatives only when a value change is intentional.
4. Choose **Apply and rescan** for selected edits. If the feature is still blocked, inspect all remaining origins and conditions. The original can be restored after a guided replacement. Manual output edits require revalidation.
5. After admission, use **Convert** and inspect requests, assertions, unresolved dependencies and skips. Security clearance does not prove correct conversion.

**Missing helper after admission**

A missing file and a security quarantine have different recovery steps. After **Analyze** or **Convert**, supply missing files directly in **Migration prerequisites** above the single-file editors. In project mode use **Supply a file** after analysis. Add only sanitized files at the requested locations. Reanalysis can reveal nested dependencies or quarantine the new file. It cannot authorize a rejected helper. Inline dependency processing disables Groq. Confirm external string names only after supplying the files. Never paste actual environment values. See [the project workflow](../guides/COMPLETE-PROJECT-MIGRATION.md#supply-additional-inputs-after-analysis).

**Project folder**

1. Choose parameterization before import where appropriate. After import select the affected filename under Security findings, then **Edit local copy**. This reveals the local file on screen. Use a private workspace.
2. Review a supported replacement, edit the local working text or select a same-named corrected file. Guided replacement enables parameterization for the entire folder and resets prior results.
3. Rescan. Confirm that the affected helper and its callers are now eligible. Repeat downstream gates on the new revision. The file on disk is unchanged by in-memory editing.

**Project ZIP**

Correct the archive outside the app, remove prohibited artifacts, retain the relative layout, rebuild and use **Upload corrected ZIP**. Quarantined entries are not returned as editable raw text. Do not upload a real environment file.

## Focused verification for this document

The following probes used the compiled local `readInput` parse gate and project inventory function. Each synthetic case was checked with single-file parameterization off and on, then with project parameterization on. “Allowed” means admission only. The probes did not execute Karate, generated Playwright or a real provider request.

| Synthetic case | Single off | Single on | Project on |
|---|---|---|---|
| Neutral GET | Allowed | Allowed | Imported |
| Exact Bearer scenario title | Allowed | Allowed | Imported |
| Basic checks comment | Allowed | Allowed | Imported |
| Email declaration | Blocked | Allowed, 1 mapping | Imported |
| Title plus email | Email blocked | Allowed, 1 mapping | Imported |
| Bearer concatenated with previous response token | Allowed | Allowed | Imported |
| Token field checked against a string schema marker | Allowed | Allowed | Imported |
| Supported negative Examples object assigned to a definition | Blocked | Allowed, 1 mapping | Imported |
| Synthetic private-key header marker only | Blocked | Blocked | Quarantined |

These are 27 admission observations across nine cases. A tenth case with the title, an email and a password also passed with two mappings when enabled. The [earlier migration report](../history/MIGRATION-TEST-FINDINGS.md) covers browser and HTTP behavior. See [the progress log](../PROGRESS.md) for current regression evidence.

## Remaining limits

Security checks use bounded syntax analysis. Unknown aliases and unusual descriptions may still need local review. A clean scan does not establish the runtime behavior of a helper, support every expression or prove equivalent assertions. Protect secrets even when a synthetic classification is selected.

## Engineering map

| File | Role |
|---|---|
| `packages/conversion-core/src/security.ts` | `scanSecrets`, rule families, `tokenContext`, Examples handling and deduplication |
| `backend/src/security-findings.ts` | `describeFindings`, redacted IDs, severity, risk and guidance |
| `backend/src/contracts.ts`, `service.ts` | Input admission, HTTP 422 serialization, output gate and provider-only notices |
| `backend/src/parameterize.ts`, `parameter-references.ts` | Working copy, final scan, required configuration and source relationships |
| `backend/src/project-policy.ts`, `project.ts` | Path exclusions, import limits, inspection, quarantine and revision identity |
| `packages/conversion-core/src/assist.ts` | Eligibility, request and provider-response checks |
| `backend/src/validate-project.ts`, `review-items.ts` | Project security aggregation and review readiness |
| `backend/src/export-project.ts`, `package-zip.ts` | Export eligibility, content checks and final package scanning |
| `frontend/src/SecurityFindings.tsx`, `SyntheticRecovery.tsx`, `App.tsx`, `Project.tsx`, `ProjectRecovery.tsx` | Redacted presentation, local correction and rescan controls |
