# Project instructions

## Pull requests and versioning

- Before creating a PR, ensure `package.json` has an appropriate SemVer bump relative to the target branch. While below 1.0, use a minor bump for new features or breaking changes and a patch bump for compatible fixes.
- Move the PR's changes from `Unreleased` into an exact `## [X.Y.Z]` section in `CHANGELOG.md` matching `package.json`; describe all user-visible changes.
- Include the version and changelog changes in the PR. When updating an existing PR, do not bump again if its version already covers the changes.
- Run `npm test` and `npm run check` before pushing. Report any checks that could not be completed.
- Creating a PR does not authorize creating release tags or publishing a release.
