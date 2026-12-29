
# QE Bridge conversion capability matrix

## Phase 6 regression corpus

[Fixture definitions](../../tests/corpus.ts) and [checks](../../tests/corpus.test.ts) use synthetic values and demo.invalid destinations. Run `npm test -- tests/corpus.test.ts --maxWorkers=2` from the repository root. The corpus contains 155 unique feature bodies. The tests include inventory and combined runs, so test counts differ from fixture counts.

| Group | Fixtures | Expected and observed static behavior |
|---|---:|---|
| Request settings | 60 | Five HTTP methods crossed with twelve path, query and header combinations. All mapped the intended method. |
| Assertions | 30 | Selected type, presence, optional, nested, header, array, containment and numeric checks mapped. |
| Expressions | 30 | Supported declarations fed a request and a corresponding expected value. |
| Unsupported controls | 30 | Every scenario stayed incomplete with a skip and at least one unresolved finding. |
| Workflows | 5 | Articles, pagination with two Examples rows, profile, preferences and search passed single-file service conversion and revalidation. |

The 120 positive syntax cases also compiled as one feature with 120/120 mapped assertions. The five workflows formed one project with six expanded executions. Standard, fixture and API-client profiles each matched 17/17 assertions and all mapped steps with deterministic assertion origins and no TypeScript diagnostics. These are repeated checks of the same workflows. They do not estimate the percentage of arbitrary Karate projects that will convert.

A separate edit check rejected an outdated generated revision. After recomputing the revision, validation flagged the changed preference payload, substituted article slug, swapped profile requests and removed search assertion. The four pagination assertions remained matched. These edits were inspected statically. No test sent a request to the generated destination.

### Readiness boundary

The corpus supports planning Sprint 15. It provides no runtime comparison, environment authorization or production approval. Keep existing security, configuration, dependency, skip and review gates. Arbitrary scripts, ambiguous mutations and unsupported helper lifecycles still require review. Redacted logging intentionally omits values. Existing helper, security, review and archive suites complement the corpus. The five workflows do not represent every combination of those features.

## Phase 5 update

The Unresolved tab and project feature results show primary findings with expandable affected steps. Each group follows recorded blockedByLine references within one filename and execution. A synthetic failed declaration followed by a POST, slug extraction and GET shows one primary issue and eight dependent findings. The report retains all nine records and zero matched assertions. Examples rows and separate files do not share groups.

Use the source or Examples line links to inspect the relevant editor. Technical details retain finding IDs, statuses and expected behavior. Original conversion warnings remain under Diagnostics. A security block requires local correction and a rescan. A dependency block requires inspecting the dependency mappings and supplying or repairing required files. AI ineligibility describes assistance only.

The grouping uses explicit relationships. Independent issues and missing links remain separate. The original report, technical gates and review requirements still apply.

## Phase 4 update

The synthetic Articles caller now maps all 13 requests and matches 29/29 assertions in project validation. The destination review gate still skips CRUD. Logging preserves the event and source line with a fixed redaction marker. It intentionally omits source strings and runtime values. Unsupported calls inside print still produce partial coverage for subsequent assertions.

| Construct | Supported boundary | Requires review |
|---|---|---|
| params | Inline scalar map and typed scalar placeholders | Arrays, repeated keys across steps and dynamic maps |
| form field | String literal or string binding | Mixed body formats, explicit content type and duplicate names |
| set | One top-level field on a fresh inline request object | Aliases, nested writes and multiple writes |
| configure headers | Static Accept and Accept-Language in an execution without linked calls | Dynamic configuration, conflicts and other headers |
| assert | Response numeric or length comparison with a numeric binding | Unknown or incompatible types |
| Helper returns | Final ordinary def binding and supported document declarations | Rebinding linked results, unsupported helper steps and uncertain lifecycles |
| print | Simple literal, reference or literal label with a reference | Function calls, arbitrary expressions and raw value logging |

Earlier phase results below describe their respective baselines. These checks establish structural coverage only.

## Phase 3 update

The Phase 1 mutation reproduction now emits no stale POST and matches 0/1 status assertions. Unsupported set, remove and recognized assignment or mutator forms invalidate potentially shared bindings, including staged payloads. A fresh declaration can serve an independent request. Cookie and configure steps block subsequent requests in that execution because their effects may persist. Background state is tracked separately per scenario. In all three profiles an incomplete helper prevents false caller parity while independent tests retain their mappings.

The analysis groups potentially shared objects conservatively. Mutating a nested field may invalidate the entire containing object. Arbitrary JavaScript side effects remain outside this analysis.

## Phase 2 update

The Phase 1 observations below remain the historical baseline. The synthetic Articles caller now maps 13/13 requests and emits all 29 assertions, up from 7 requests and 16 assertions. Project validation matches 27 assertions and flags the two status checks following unsupported `print` as partial. CRUD stays skipped. The comparison fixture without that logging step matches 29/29. These are static results.

ISSUE-005 · Phase 1 · 22 December 2026

**Main finding.** The synthetic Articles case lost 13 assertion mappings because a title expression failed before the first POST. A separate defect can make a status assertion look matched when a request mutation was omitted. Prioritize request fidelity alongside expression coverage.

## Evidence and boundaries

This is an audit of the current implementation. No converter changes. Probes used the compiled conversion core and backend in memory, deterministic mode, synthetic data and .invalid URLs. No imported JS, generated migrations or external AI calls ran. Counts refer to structural mappings, including skipped tests. No runtime equivalence is asserted.

- **Probe** means a direct static conversion or validation experiment during this audit.
- **Suite** identifies existing regression evidence. **Inspection** describes a code path without claiming exhaustive testing.
- **Supported** applies only to the stated subset. **Partial** requires checking unsupported cases or review gates. **Gap** means missing translation or misleading evidence.

## Reference workflows

| Workflow | Observed evidence | Interpretation |
|---|---|---|
| Signup and duplicate signup | Probe · 4/4 assertions, 2 remediation records | Background email and password declarations reused across both request bodies. First scenario checks 200 and returned email. Second checks 422 and presence of the email error. Equal unrelated literals must stay independent. |
| Login | Probe · helper 3/3, caller 2/2, one MAPPED call | Helper checks status, token string and positive length. Caller uses returned token and checks status and email. Both files remain partially converted for configuration review. See tests/project-export.test.ts for the review ZIP case. |
| Articles | Probe · 5 scenarios, 16/29 assertions, 7/13 HTTP methods converted, 39 caller findings | The first two pages, slug lookup and cleanup had 3, 3, 5 and 5 matches. Only CRUD failed. Counts exclude the helper's own assertions. The first page retains an intentional ignore. |

### Articles isolation experiment

Reproduce with a synthetic login helper returning a token field, two pagination cases, a two-request slug lookup, a six-request CRUD scenario and a three-request cleanup. Use `convertProject` with a freshly analyzed revision. Inspect the caller's validation parity and unresolvedItems, and count converted method steps. Keep the same scenario scope throughout CRUD.

| Diagnostic variant | Methods mapped | Assertions matched | Unresolved items |
|---|---:|---:|---:|
| Prefixed Date.now() and print | 7/13 | 16/29 | 39 |
| Remove only print | 7/13 | 16/29 | 38 |
| Use only a fixed literal title instead of the dynamic title | 13/13 | 29/29 | 1 |
| Fixed title and no print | 13/13 | 29/29 | 0 |

These controls deliberately change a synthetic input to isolate causes. Never substitute a fixed title, an ISO timestamp or omitted logging in a real migration. Even the final control remains review-gated for destinations. The previously estimated 40 findings were not reproduced. The original count here is 39, including two primary issues and 37 other findings.

In the submitted example, L44 prevents L50 from resolving the payload. L61 has no POST response. L66 cannot extract the slug. The next five requests depend on it. The print at L91 is independently unsupported. Missing response checks do not establish that their individual assertion syntax is unsupported.

## Capability inventory

Paths below refer to packages/conversion-core/src unless prefixed with backend or frontend.

| Area | Status and boundary | Evidence |
|---|---|---|
| Parsing | Partial · preserves features, tags, Background, tables, doc strings and locations. Unknown commands produce warnings. Rule sections rejected. Recognized command names are not a translation guarantee. | Inspection · parser.ts, model.ts |
| Scope and Examples | Partial · execution-specific IDs, Background expansion, plain unique column names, exact placeholder spelling, scoped defs and redefinitions. A mismatched title stays unresolved. | Suite · tests/advanced.test.ts, tests/project-validation.test.ts, tracking.ts |
| Scalar and structured values | Supported subset · null, arrays, object literals, direct references, numeric indexing, nested fields and complete embedded references. Dynamic keys and arbitrary interpolation need review. | Probe and inspection · expressions.ts |
| Time and operators | Partial · exact ISO timestamp with optional quoted prefix. Standalone and prefixed Date.now(), arithmetic, literal concatenation, trim, ternary, Math.random() and karate.uuid() all failed def probes. | Probe · converter.ts convertSteps, expressions.ts expression |
| Requests | Partial · GET, POST, PUT, PATCH, DELETE, path, param, header, static headers maps, JSON request including doc strings. Unsupported method or failed required setting invalidates the response. | Suite · tests/advanced.test.ts and Articles probe |
| Side effects | Gap · set, configure, print, params and form field have no general renderer. Cookie is unknown to the command list. Some unhandled operations leave usable-looking downstream requests. | Probe and inspection · converter.ts emit |
| Assertion mapping | Partial · status, equality, static header reads, nested fields, selected markers, match each, containment and restricted plain doc-string deep containment. Numeric response comparisons and string/array length against finite decimal literals. | Suite and inspection · assertions.ts, tests/advanced.test.ts, tests/validation.test.ts |
| Complex assertions | Gap · no general deterministic !=, boolean predicate, wildcard JSONPath, computed comparator or arbitrary schema evaluation. Verify optional markers and mixed arrays separately. | Inspection · assertions.ts, expressions.ts |
| File dependencies | Partial · inventory-bound static resolution, tags, classpath, relative paths, missing, cyclic and ambiguous references. Resolution alone does not prove a helper can be emitted. | Suite · tests/dependencies.test.ts, backend/src/dependencies.ts |
| Helper calls | Partial · explicit compatible arguments and scoped return fields. Narrow pure Background callonce. Global callSingle and mutable session lifecycles require review. | Suite · tests/project-conversion.test.ts, backend/src/link.ts |
| Configuration | Partial · independent destination review, supported direct environment names from one config, empty template and missing-value guards. No arbitrary JS, conflicting config selection or live secrets. | Login probe · backend/src/facts.ts, convert-project.ts |
| Security and AI | Separate gates · scoped literal parameterization, redacted findings, quarantine and fresh output/export checks. Authorization context restricts external assistance. AI cannot supply a missing title definition. | Suite and inspection · tests/authorization.test.ts, tests/parameterize.test.ts, validate.ts, assist.ts |
| Parity | Partial · AST shape, response stage and execution identity, helper contexts and project compilation. A shared baseline omission can survive structural comparison. | Probe · validation-ast.ts, backend/src/project-parity.ts |
| Recovery UI | Partial · inline upload/paste, nested analysis and configuration, revision reset and review details. Individual downstream findings still obscure primary causes. | Suite and inspection · frontend/e2e/workspace.spec.ts, frontend/src/Review.tsx |

## Confirmed gaps and acceptance tests

### P0 · Request mutation can be lost

Reproduce with a feature, a scenario and a synthetic URL. Declare `def payload = {n:1}`, then `set payload.n = 2`, `request payload`, `method post`, `status 201`. The emitted request still references the original object containing 1. The scenario is skipped and INCOMPLETE, yet the status counts as 1/1 matched. Cookie and configure headers probes also emitted a request and counted 1/1 despite omitted setup. A control using `request unknown` emitted no POST and matched 0/1.

The failure list in convertSteps handles selected request settings but does not track writes to objects or all implicit request state. Require a supported mutation or explicit dependency blocker, invalidate affected mappings and preserve unrelated later stages. Add tests for aliases, Background, helper scope and all profiles. Keep intentional skips intact.

### P0 · Dynamic expression failure propagation

The narrow timestamp branch handles an ISO string but cannot represent epoch milliseconds. Require typed string plus number, one evaluation at the declaration, correct reuse through POST and slug extraction, and unsupported-call rejection. Cover spacing variants, reassignment, numeric addition versus concatenation, missing operands and malicious expressions. Never evaluate source during migration.

### P1 · Diagnostics and logging

Group affected steps beneath their first failed dependency with source and execution IDs. Keep every detailed finding accessible. Logging can expose response data. Preserve review requirements until a safe logging policy and mapping exist. An unsupported print alone must remain distinguishable from a failed request.

## Coverage still needed

The audit probes are observations, not newly registered tests. Promote the Articles variants, mutation controls, standalone expression cases and unsupported logging to durable synthetic fixtures. Add negative controls for altered request bodies, substituted slugs, reordered calls and lost assertions. Recheck generated AST, parity, skips, origin, revision invalidation and security. Keep runtime testing outside this initiative.

See the [phase plan](../history/ISSUE-005-IMPLEMENTATION-PLAN.md).
