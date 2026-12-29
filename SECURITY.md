# Security policy

## Report a security issue privately

If the repository offers **Security ? Report a vulnerability**, use that private form. If the form is unavailable, ask the maintainer for a private reporting channel without disclosing the issue publicly. No dedicated reporting address is published here.

Include the affected version or commit, component, potential impact and a minimal synthetic reproduction. Omit credentials, session cookies, personal data, private source files and raw logs. If a credential was exposed, revoke or rotate it through its issuer and notify the responsible owner.

## Handle migration data

- Run the local API and UI on loopback. Use synthetic or approved sanitized inputs. Folder and ZIP uploads reach the local backend. Remove secrets and unrelated files before import.
- Keep the backend Groq key in an untracked local environment file or shell. The [template](.env.example) contains names and non-secret settings. Never put the key in browser code.
- Deterministic migration needs no external AI provider. Optional Groq assistance transmits eligible context outside the local process. Confirm authorization before opting in. Parameterized migrations stay local.
- Treat scanner results as a safeguard. Review source, generated code, reports, screenshots and archive contents independently. [Resolve a blocked file](docs/security/SECURITY-BLOCKER-WORKFLOW.md) by correcting its source.
- Inspect generated imports, configuration, destinations, skipped tests and dependencies before installation, test discovery or execution. Test discovery can load modules. Only use an authorized isolated non-production environment.

Local review records are unauthenticated evidence. Review completion does not authorize execution, certify production readiness or establish runtime equivalence.
