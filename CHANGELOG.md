# Changelog

This file summarizes user-visible changes. The [progress log](docs/PROGRESS.md) records implementation details and historical verification.

## Unreleased

### Migration MVP

- Convert single Karate features and independent batches into Playwright TypeScript with source and assertion mappings.
- Import folders and ZIP files, inspect dependencies and generate candidates using three framework profiles.
- Validate project structure and TypeScript, compare mapped assertions, record local review decisions and preview ZIP exports.
- Optionally request Groq assistance for eligible unresolved assertions with explicit consent.

### Stabilization

- Added redacted security findings, correction workflows and local environment parameterization.
- Added same-page dependency prompts, reusable JSON response bodies, array projections and selected helper and registration patterns.
- Organized the [documentation](docs/README.md) and added illustrated migration examples.

Runtime equivalence testing remains outside the current release scope.
