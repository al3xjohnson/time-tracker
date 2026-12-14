# Contributing

Use [Node 24 and the development setup](README.md#development). Keep patches focused. Preserve local storage, offline tracking, explicit overlap decisions and per-action approval unless the user has enabled routine changes for that connection.

1. Reproduce with synthetic data. Add a failing regression test before fixing a bug.
2. Run `npm run lint`, `npm run format:check` and `npm run test:all`. Use `npm run format` to apply formatting. See [test requirements](TESTING.md).
3. Check visible changes at narrow and full size, in both themes, with keyboard navigation. Review differences before updating visual references.
4. Describe what changed and which platforms were actually exercised. Exclude local profiles, private keys, signed artifacts, personal paths and real client data.

Use [private reporting](SECURITY.md) for security findings. See [RELEASING.md](RELEASING.md) for maintainer steps.

## Commit attribution

Keep human authors and co-authors on commits. The default branch rejects Claude and Dependabot author emails and co-author lines. The project settings turn off Claude Code’s automatic commit credit. Check the commit messages before opening a PR, including any messages copied from another branch.

Dependabot still proposes updates. Review the diff and release notes, then apply the update on a fresh branch from main with `git merge --squash <reviewed-commit>`. Inspect the staged diff, commit with a fresh message referencing the original PR, and open a maintainer PR. Close the Dependabot PR once the replacement merges.
