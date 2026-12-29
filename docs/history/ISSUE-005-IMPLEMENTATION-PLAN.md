
# ISSUE-005 · Conversion reliability and generalization

Complete one phase at a time. Stop after each phase and ask the user before starting the next. Preserve Sprints 0–14, security checks, provenance and review gates. No new AI permissions, runtime execution or Sprint 15 work.

| Phase | Scope and exit evidence | State |
|---|---|---|
| 1 · Audit | [Capability matrix](../reference/CONVERSION-CAPABILITY-MATRIX.md), synthetic workflow controls, ranked gaps and baseline regression | Completed |
| 2 · Expressions | Reuse compiler syntax infrastructure for a bounded typed subset. Verify literals, references, operator precedence, time, types, rejection of unknown calls and no evaluation. | Completed |
| 3 · Data flow | Track reads, writes, aliasing and failed request stages. Prove unsupported mutations cannot produce misleading downstream parity. | Completed |
| 4 · Karate coverage | Extend supported request, assertion, helper and logging translations. Validate behavior boundaries with negative controls. | Completed |
| 5 · Diagnostics | Group root causes and dependent occurrences, retain navigation, distinguish security from syntax and preserve review gates. | Completed |
| 6 · Regression and readiness | Build a reusable synthetic corpus, run compilation, lint, regression, UI and production builds. Record limitations and assess Sprint 15 separately. | Completed |

The 155-fixture target was met. See the [corpus results](../reference/CONVERSION-CAPABILITY-MATRIX.md#phase-6-regression-corpus). Sprint 15 awaits user confirmation. For every phase record changed files, verified outcomes and outstanding risks in [progress](../PROGRESS.md).
