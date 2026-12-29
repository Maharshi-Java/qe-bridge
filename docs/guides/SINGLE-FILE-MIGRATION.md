# Single File Migration

[Complete Project Migration](COMPLETE-PROJECT-MIGRATION.md) · [Test results and known issues](../history/MIGRATION-TEST-FINDINGS.md)

Use this mode to translate a self-contained Karate API feature and inspect each generated request and assertion. Use project mode when a feature needs another feature, configuration or data file. Uploading several files here runs independent conversions. A neighboring file does not supply variables to its caller.

## Start locally

Use Node.js 24 and npm 11. In the repository root, install the application's locked dependencies once and build the workspace. On Windows use npm.cmd if PowerShell blocks npm.ps1.

```sh
npm ci
npm run build
npm start --workspace @qe-bridge/backend
```

In another terminal run `npm run dev --workspace @qe-bridge/frontend`. Open http://127.0.0.1:5173. Check http://127.0.0.1:3000/api/health if the UI cannot connect. Keep the service on loopback. Deterministic conversion needs no provider credentials. Use synthetic or approved sanitized content only.

## First walkthrough

Paste this into the left Karate editor or upload it as `items.feature`. The editor is for static migration. It does not send the GET to the demo host.

```gherkin
Feature: Demo
Scenario: Read
* url 'https://demo.invalid'
* path 'items', 1
* method get
* status 200
* match response.id == 1
```

1. Choose **Deterministic Only**. Use **Parse** to inspect source structure with the current settings. **Analyze** opts this file into local sensitive-data parameterization and runs the parse path. It does not generate the final test. Confirm before discarding edited output.
2. Select **Convert**. Look for a URL and encoded path, a GET and two checks in the right editor. The above example returned 5 converted steps, 2/2 matched assertions and zero unresolved items.
3. In **Assertions**, follow a source line and a generated reference. Check that status uses the GET response and that the body assertion compares the field to the number 1. Confirm the origin for each mapping.
4. In **Unresolved** look for the earliest missing definition, URL or helper. **Diagnostics** also includes conversion warnings. A warning count is not a TypeScript error count. Inspect the TypeScript status separately.
5. Enable output editing if needed. Revalidate after edits. Removing a check should be investigated even if the code still compiles. A new source edit invalidates the previous output. Reconversion can replace manual edits.
6. Inspect the whole test before copying or downloading the `.spec.ts` file and report JSON. Keep the incomplete warning and skips while blockers remain. A single spec needs a separate Playwright workspace. For project scaffolding use project migration.

## What happens behind the buttons

| Stage | Data and decisions |
|---|---|
| Input | The browser holds each file and its latest result in memory. Convert all handles files independently. Save any needed reports before reloading. |
| Local security | The local Express backend receives the submitted source. It checks metadata, size and scanner findings. With parameterization selected it attempts a line-preserving working copy and rescans. Unsupported sensitive content stops this file. |
| Parse | POST `/api/parse` builds the feature, Background, scenarios, outlines, Examples, tags and line references. A successful parse only describes structure. |
| Convert | POST `/api/convert` expands executions, tracks variables, assembles requests and emits supported TypeScript. A path or header may only produce code at a later method line. |
| Validate | The converter examines generated syntax, types and assertion structure. POST `/api/validate` rechecks edited code against its source without asking an AI provider. |
| Optional assistance | With server enablement and explicit consent, eligible unresolved assertions can receive scoped Groq proposals. The backend checks candidates and keeps deterministic fallback. Parameterized content stays local. |

For API troubleshooting, use the browser Network tab on local requests. Inspect status, line numbers, origins and counts. Do not share raw request bodies. HTTP 200 can include `complete: false`. HTTP 422 with `SECURITY_REVIEW` means scanning stopped that operation. Check `report.ai.attempted`, accepted and rejected mappings and reasons. Choosing AI mode alone does not prove a call occurred. Groq cannot reconstruct missing project inputs.

The local API limits one source to 64 KiB and generated text to 256 KiB. A batch is limited to five files. The JSON limit is 1 MiB. Execution expansion and step limits also apply. Split independent files rather than splitting a scenario from its setup.

## Make sense of security findings

**Descriptive title now admitted**

```gherkin
Scenario: Extract the user from bearer token
```

This title and the comment `# Basic checks` now pass local scanning. If a different title triggers AUTH_SCHEME, inspect the exact context. See [security recovery](../security/SECURITY-BLOCKER-WORKFLOW.md) for details.

- Confirm the line really is a description. In **Review a local copy**, select the replacement and enter a meaningful title such as `Read the current user after authentication`. The entire heading text is replaced. Check name-based filters and reporting. Preview and apply, then rescan. Restore original source is available after this change.
- If the finding is a real credential, remove it from the source under your organization's security process. Never paste a live value into a replacement field. For supported synthetic declarations, keep the binding and use **Parameterize and rescan**.
- For an intentional invalid-token Examples object, preserve the negative test. Only supported full-cell uses can be parameterized. Verify that the intended header is actually generated. `headers requestHeaders` supports static string maps and empty objects from supported definitions or Examples rows. Unsupported expressions still need review.
- For ambiguous expressions, use the line link, inspect locally, correct the working copy and rescan. Private keys remain prohibited. A synthetic label cannot override the scanner.

**Parameterization example**

```gherkin
Feature: Account
Background:
* url 'https://demo.invalid'
* def email = 'sample@example.invalid'
Scenario: Submit
* request { email: '#(email)' }
* method post
* match response.email == email
```

Analyze the file. Expand the scoped references in Security remediation. A supported declaration gets a stable environment name derived from category, file identity, line and ordinal. A Background binding can serve more than one scenario. Equal literal text in another declaration does not imply shared identity. Review repeated values and verify intended duplicate-signup behavior. Arbitrary JavaScript and ambiguous expressions require manual mapping.

Copy or download `.env.example`. Entries have empty values. Use the exact names and supply approved nonempty strings through a local process environment only for a later authorized run. A complete Authorization parameter needs its scheme too. A local `.env` requires an explicitly configured loader. Never upload or commit it. Missing values trigger named configuration errors on use. Parameterization protects migration artifacts but does not establish runtime equivalence.

## Supply missing files

Choose **Analyze** or **Convert**. For recognized external references, **Migration prerequisites** appears on this page above the editors. The active file is treated as the root of a local, deterministic analysis. Use a folder or ZIP instead when relative references require a parent directory.

Under **Supply a file**, select a suggested path. Upload the matching file or paste sanitized text and choose **Add and rescan**. Repeat for nested dependencies. Add optional sanitized configuration before confirming any external string expectations. After Analyze, choose **Convert**. If you started with Convert, it resumes after the missing inputs and mappings are supplied. Choose Convert again to leave an unconfirmed string for manual review. The right editor shows the caller. Inspect its imports under **Related generated files and configuration**. The linked preview is read-only and downloading the caller alone omits its dependencies. Editing the primary source clears the supplied files and results. Full project validation and ZIP packaging remain in Complete Project Migration.

When a supported login helper uses environment references, supply the sanitized `karate-config.js` before confirming manual expectations. The mapping table should show the same `CONDUIT_EMAIL` for the helper and caller. Check the password name only. Zero replacements is expected for existing references. Expand **Security checks and .env.example** for the empty template. The preview stays under review for configuration and runtime behavior.

## Diagnosing the Conduit login feature

| Symptom | What to check first |
|---|---|
| Zero converted steps and 29 unresolved items | The reproduction has 28 step occurrences and one additional outline context issue. Fix prerequisites before treating every warning as a separate syntax failure. |
| No HTTP request | `baseUrl` has no local binding. A method requires a resolved URL. Without a method, queued path data and subsequent checks lack their context. |
| Bearer construction fails | `loginResult.authToken` needs a mapped helper return. A dynamic Bearer expression using a known previous response worked in isolation. |
| Missing payload | The converter supports a timestamp declaration using `new Date().toISOString()` alone or with a quoted literal prefix. Other JavaScript can still block the request. Inspect the PUT body before trusting any following status checks. |
| Outline title still contains angle brackets | Use `<testCase>` for the column `testCase`. A trailing backslash in a feature name is literal. Commented-out scenarios are excluded. |
| 401 appears matched | Verify whether the missing-header and invalid-header variants were actually represented. A status check alone cannot distinguish them. |

The test report contains reproductions for stale URL and stale response reuse. Do **not** remove `test.skip` simply because assertions are matched. Compare each request's destination, method, body, headers and response variable with the source.

## Code map

- `frontend/src/App.tsx`, `api.ts`, `SecurityFindings.tsx` and `SyntheticRecovery.tsx` manage actions, working copies and recovery.
- `backend/src/contracts.ts`, `parameterize.ts` and `service.ts` handle input, sanitized mappings and orchestration.
- `packages/conversion-core/src/security.ts`, `tracking.ts`, `converter.ts`, `expressions.ts`, `validate.ts` and `validation-ast.ts` implement scanning, execution identity, output and structural comparison.
