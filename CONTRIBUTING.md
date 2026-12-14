# Contributing

Use [Node 24 and the development setup](README.md#development). Keep patches focused. Preserve local storage, offline tracking, explicit overlap decisions and per-action approval unless the user has enabled routine changes for that connection.

1. Reproduce bugs and recurring review findings with synthetic data. Follow the regression steps below.
2. Run `npm run lint`, `npm run format:check` and `npm run test:all`. Use `npm run format` to apply formatting. See [test requirements](TESTING.md).
3. Check visible changes at narrow and full size, in both themes, with keyboard navigation. Review differences before updating visual references.
4. Describe what changed and which platforms were actually exercised. Exclude local profiles, private keys, signed artifacts, personal paths and real client data.

Use [private reporting](SECURITY.md) for security findings. See [RELEASING.md](RELEASING.md) for maintainer steps.

## Prevent repeat failures

For a significant bug or recurring review correction, include the following evidence in the PR.

1. Describe the smallest reproduction, expected behavior and observed failure. Keep a failing example or a link to the affected CI step.
2. Add a regression test that fails for that reason on the original code. For a timing issue, control the order of events or inject the failing operation.
3. Fix the cause and rerun the failing case and the relevant suites. Preserve assertions, time limits and approval boundaries.
4. Check for other entry points. Decide whether a shared abstraction or automated check can prevent the same mistake. Record the decision and any follow-up.
5. When a release is affected, name the platform and behavior to recheck. After a maintainer approves and publishes the release, repeat the check with sample data and record the version and result in the issue or PR. A passing PR alone does not establish a released fix.

Product decisions and release approval stay with people. Use private reporting for sensitive reproductions and logs.

## Desktop tests

Create the profile with `tempHome()` from `tests/desktop-fixture.mjs`. Use `openDesktop` or `launchElectron` with that profile, or `runElectron` for a fixture that exits before Playwright can attach. Only the existing installer lifecycle suites can opt into a disposable account’s default profile. Capture the error and available windows with `await captureFailure(name, app, error)` in the catch block, rethrow the original error and clean up in `finally`.

Wait for a specific event or state. Keep polling bounded. Use the test runner’s `skip` or `todo` option with a written reason when a case genuinely cannot run. Focused tests and inline ESLint overrides fail lint. Explain any coverage exclusion with `-- reason`.

## Commit attribution

Keep human authors and co-authors on commits. The default branch rejects Claude and Dependabot author emails and co-author lines. The project settings turn off Claude Code’s automatic commit credit. Check the commit messages before opening a PR, including any messages copied from another branch.

Dependabot still proposes updates. Review the diff and release notes, then apply the update on a fresh branch from main with `git merge --squash <reviewed-commit>`. Inspect the staged diff, commit with a fresh message referencing the original PR, and open a maintainer PR. Close the Dependabot PR once the replacement merges.
