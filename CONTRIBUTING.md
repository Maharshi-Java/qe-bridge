# Contributing to QE Bridge

Start with the [local setup](README.md#quick-start) and [architecture overview](docs/guides/QE-BRIDGE-GUIDE.md#5-understand-the-architecture). The npm workspace root owns the shared lockfile.

## Choose the right workspace

| Change | Start here |
| --- | --- |
| Parsing, expressions, assertions and static checks | [Conversion core](packages/conversion-core/src) |
| API, project linking, review and export | [Backend](backend/src) |
| Editors, file navigation and review screens | [Frontend](frontend/src) |
| Regression cases and browser workflows | [Vitest tests](tests) and [Playwright UI tests](frontend/e2e) |

## Start a branch

Keep `main` stable and use a short-lived branch for each change. For example, start a documentation update from a clean working tree.

```sh
git status --short --branch
git switch main
git fetch origin
git merge --ff-only origin/main
git switch -c docs/branch-workflow
```

If the first command lists edits, save them on the appropriate branch before switching. Fetch refreshes your local view of GitHub. A fast-forward moves `main` to the fetched commit without creating a merge commit. If the histories diverge, stop and inspect `git log --oneline --graph --decorate --all` before continuing.

Choose a descriptive name such as `feature/project-search`, `fix/outline-labels`, `docs/branch-workflow` or `test/header-mapping`. These prefixes describe intent. They do not enforce permissions.


## Make a focused change

1. Describe a reproducible problem with a minimal synthetic example. Use the [private reporting guidance](SECURITY.md) for security concerns.
2. Keep the branch focused on one change so reviewers can follow the diff.
3. Add a test that captures the expected behavior. Include an unsupported or unsafe case when changing conversion rules.
4. Keep source IDs, step ordering and assertion targets intact. Report any behavior that cannot be translated. Use mock transports for AI tests.
5. Review changes to [expected Playwright outputs](samples/playwright) against the corresponding [Karate inputs](samples/karate). These files are comparison fixtures. Do not execute them as part of conversion.

## Verify a change

Run from the repository root after `npm ci`. Start with the affected test file, for example `npm test -- tests/converter.test.ts`. Before submitting, run the broader checks.

```sh
npm run build -- --force
npm run lint
npm test -- --maxWorkers=2 --testTimeout=30000
npm run build --workspace @qe-bridge/frontend
npm run test:ui --workspace @qe-bridge/frontend
```

The UI suite uses Microsoft Edge when available at the configured Windows path. Otherwise, install the Playwright Chromium browser with `npx playwright install chromium`. Keep port 4177 free for the test server.

## Continuous integration

[CI runs](https://github.com/Maharshi-Java/qe-bridge/actions/workflows/ci.yml) start for pull requests targeting `main` and pushes to `main`. A topic branch without a pull request gets no automatic run. Once the workflow is on the default branch, use **Actions → CI → Run workflow** for a manual run.

The [workflow](.github/workflows/ci.yml) uses two independent Ubuntu jobs. Each checks out the same revision, restores the npm download cache, installs from the lockfile and compiles the TypeScript workspaces. A new commit to the same pull request cancels its older run.

| Check | What to inspect if it fails |
| --- | --- |
| Build, lint and Vitest | Open the first failing step. Reproduce the compiler, lint or Vitest command from the repository root. |
| Frontend build and Playwright UI | Check Chromium installation, frontend build and preview startup before investigating a failed browser assertion. The suite rejects focused tests. |

Open the PR's **Checks** tab and select the failing job. Fix the cause on the same branch and push the new commit. Confirm both jobs pass on the latest commit before merging. Enforcing required checks is a separate GitHub branch rule.

Use only synthetic fixtures and mock AI transports. CI has read-only repository access, uses no Groq secret and runs workspace tests only. It neither deploys QE Bridge nor executes migrated tests.

## Review and publish a branch

For a change to this guide, inspect the working copy, stage just the intended file and review the exact snapshot before committing.

```sh
git diff -- CONTRIBUTING.md
git add -- CONTRIBUTING.md
git diff --cached --check
git diff --cached
git commit -m "docs: explain the branch and pull request workflow"
git diff --stat origin/main...HEAD
```

The last command summarizes changes since the common ancestor of your branch and `origin/main`. Check for credentials, generated artifacts and unrelated files. If you staged a file by mistake, `git restore --staged -- path/to/file` keeps your working copy.

When ready to publish, run `git push -u origin docs/branch-workflow` with your own branch name. This creates the remote branch and sets its upstream. Open a pull request with **base** set to `main` and **compare** set to your branch. Inspect **Files changed** before requesting review. Summarize the problem, the change, tests actually run and remaining limitations. Use synthetic data in screenshots. Record user-visible changes in the [changelog](CHANGELOG.md).

## Handle conflicts and finish

If your branch conflicts with `main`, start with a clean working tree on the topic branch. Run `git fetch origin` and then `git merge origin/main`. Use `git status` to identify conflicts. Resolve each file, stage it and run `git merge --continue`, or use `git merge --abort` to cancel an unfinished merge. Recheck the result before publishing updates.

Choose a merge method that fits the history you want on `main`.

| Method | Effect |
| --- | --- |
| Squash and merge | Combines the change into one new commit. Useful for small, focused pull requests. |
| Merge commit | Preserves the branch commits and records the merge separately. |
| Rebase and merge | Replays the commits individually with new IDs in a linear history. |

After GitHub shows the pull request as merged, switch to `main` and run `git pull --ff-only origin main`. Verify the merged files before deleting the remote topic branch on GitHub. Run `git fetch --prune origin` to clear obsolete remote references. Use `git branch -d docs/branch-workflow` for local cleanup. After squash or rebase, Git may refuse because the original commit IDs are absent from `main`. Keep the branch until you have checked that no unique work remains.
