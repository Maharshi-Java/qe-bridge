# QE Bridge

QE Bridge is an AI-assisted Karate-to-Playwright TypeScript migration tool.

## Project objectives

- Convert Karate feature files into Playwright TypeScript tests.
- Preserve original test behavior and assertions.
- Apply deterministic conversion rules first. Use AI only for complex cases.
- Report unsupported syntax explicitly.

## Technology stack

- Use Node.js, TypeScript, Express, React, Vite, Monaco Editor, Vitest, and Playwright.
- Keep databases and retrieval-augmented generation (RAG) out of the MVP.

## Development rules

- Implement only the requested sprint scope.
- Inspect only relevant files.
- Reuse existing code and dependencies.
- Avoid unnecessary abstractions and dependencies.
- Do not modify unrelated files.
- Write modular, readable, strongly typed code.
- Add focused unit tests for new functionality.
- Run relevant tests and compilation checks.
- Never silently drop Karate steps or assertions.
- Use only synthetic or public demo data.
- Never include credentials or confidential banking information.
- Do not automatically execute untrusted AI-generated code.
- Keep responses concise.

## Task reports

After each task, report only the following items in order.

1. Files created or modified.
2. Implementation summary.
3. Test results.
4. Known limitations or blockers.


## Token and Context Efficiency

- Inspect only files directly relevant to the current task.
- Do not repeatedly scan the entire repository.
- Exclude node_modules, dist, coverage and generated reports
  from repository searches.
- Read existing documentation instead of reconstructing
  completed architecture.
- Reuse existing implementations whenever possible.
- Run focused tests during development.
- Run full regression tests at task completion.
- Limit tool output to relevant diagnostics.
- Do not print complete source files unnecessarily.
- Edit files directly rather than reproducing implementation
  code in chat.
- Avoid lengthy explanations when implementation is requested.
- Keep completion summaries concise.
- Do not implement features outside the requested scope.