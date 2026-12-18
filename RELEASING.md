# Building and releasing Clockstitch

Node 24 and npm are used for development. From this directory run the following commands.

```sh
npm ci --ignore-scripts
npm run runtime
npm run test:all
npm start
```

`npm run runtime` verifies the Electron runtime against the pinned package's SHA-256 manifest. `npm run package` creates the host build. On macOS with Xcode command line tools, `npm run package:all` builds all four packages. To run the desktop test against an extracted build, pass the full path to the application executable as the first argument to `node tests/desktop.mjs`. The test uses a temporary data directory and never sends messages to external assistants.

## Calendar sign-in

[Register Clockstitch with Microsoft and Google](docs/calendar-setup.md) and configure the public desktop IDs before building installers with built-in sign-in. Check both sign-in buttons and live read-only sync on each platform. A missing ID disables the default sign-in for that provider on that platform. Advanced setup, file imports and existing accounts remain available.

## Build the installers on macOS

Only the build machine needs the packaging tools. Use Xcode command line tools, Python 3, NSIS 3.13 (`makensis`), OpenSSL 3 or 4 and `osslsigncode`. Installer inspection uses `7zz`. The scripts also recognize the local tools already in this workspace's ignored `.cache/tools` directory.

```sh
python3 -m pip install --require-hashes --target .cache/tools/pylib -r scripts/installers/requirements.txt
npm run installers
```

This creates the ZIPs and both installers under `release/`. Use `npm run installers:ci` to build only the Windows Setup and universal Mac disk image without portable ZIPs. To reuse an existing build, run `npm run installers:windows` with the two Windows packages present or `npm run installers:mac` with the built app assets. The latter assembles a universal binary before signing.

For local builds, the Windows script creates a one-time test key and discards it when the build finishes. The public certificate stays in the build verification directory. For a publisher build, set `CLOCKSTITCH_WINDOWS_SIGNER` to an absolute path to a trusted signing program that signs its single file argument in place. Set `CLOCKSTITCH_MAC_IDENTITY` to the appropriate Developer ID Application identity in the Mac keychain, and optionally set `CLOCKSTITCH_MAC_NOTARY_PROFILE` to a `notarytool` keychain profile to submit, staple and validate the disk image with Apple. Without `CLOCKSTITCH_MAC_NOTARY_PROFILE`, no files are submitted to Apple. See [Electron's signing guide](https://www.electronjs.org/docs/latest/tutorial/code-signing).

Run `node tests/windows-package.mjs` (or pass an explicit verification directory path) after the Windows build. To test a Mac replacement, run `node tests/mac-upgrade.mjs <previous.app> <new.app>` with paths to two app bundles. Both tests use temporary directories. Use the latest published app as the previous bundle and the candidate as the new one. Testing two copies of the same build only verifies reinstallation. CI also [tests direct database upgrades](TESTING.md#direct-upgrades) from every supported stable release.

Check the [workflow runs](https://github.com/clockstitch/clockstitch/actions/workflows/desktop.yml) for results on Windows x64 and ARM64, Apple silicon and Intel Macs. CI exercises a local MCP client. Live assistant access needs separate verification. See the [test guide and measurements](TESTING.md).

## Publish a tested update

### Approve a release on GitHub

1. Open [Actions → Publish Clockstitch](https://github.com/clockstitch/clockstitch/actions/workflows/publish.yml) and click **Run workflow**. Keep **main**, select **Publish** and choose **patch**, **minor** or **major**. Start the run whenever the changes you want are on main.
2. Review the proposed version, release notes and [What’s new preview](#release-notes) in the run summary. GitHub builds both installers from the selected main commit with the proposed version and runs the full desktop checks, including Windows x64 and ARM64 and both Mac architectures.
3. Once the installers and their provenance pass verification, review the final notes, source and workflow. Choose **Review deployments → release → Approve and deploy**. Check the five files on the resulting GitHub release.

**Verify only** is the default. It builds and tests the same candidate and previews the notes without requesting approval, using the signing key, pushing a tag or publishing. To publish later, start a fresh **Publish** run. A merge by itself never creates a release.

The workflow calculates the next version from the highest stable `vX.Y.Z` tag. For example, from `v0.5.0`, patch gives `0.5.1`, minor gives `0.6.0` and major gives `1.0.0`. Every job checks the same Git tree. After approval the publisher rechecks main, the last tag, installer hashes and attestations. It pushes a new tag pointing to a child of the tested main commit. Only that child carries the updated package versions, accumulated changelog and in-app highlight history. The workflow never pushes to main or opens a version PR.

Regular pushes to main with an already tagged or superseded version run only quality and visual checks. A manual **Clockstitch desktop** run exercises both installers without publishing.

If main or the previous release changes, start a new run to publish. Installer artifacts are available for seven days. After a publishing failure, inspect tags, drafts and uploads before retrying. If a tag was created, verify its tree and recover the matching draft and assets before starting another release. Never move or reuse a release tag.

### Release notes

#### What’s new in the app

[Feature PRs](CONTRIBUTING.md#reviewing-whats-new) add unversioned entries to [highlights.json](src/ui/highlights.json). Both **Verify only** and **Publish** run [stage-release.mjs](scripts/stage-release.mjs) to compare those IDs with [highlight-history.json](src/ui/highlight-history.json) from the latest stable tag. For tags predating this file, the checked-in history supplies the baseline. When the previous tag is v0.10.0, the planner retains its two published IDs and fills in the missing v0.10.0 features from that baseline. Subsequent tags carry the corrected ledger.

The workflow groups every new ID under the computed version in catalog order. The summary previews the new entries and setup actions. The same version assignments ship offline in the tested app. Existing IDs keep their original release even when the copy or setup shortcut changes. The What’s new overview starts a new page only for a major version. Minor and patch releases add their highlights to the page for the current major version, so 0.x releases stay together until 1.0.0. With no new IDs, the workflow preserves the history and the unread marker.

Compare the changelog with the catalog, including separate features from the same PR. Before approval, check the preview for missing features, duplicates and outdated actions. Correct any problems in the catalog on main and start a new run. A preview or failed run never consumes pending IDs. There is no manual version assignment or cleanup after publishing.

#### GitHub release notes

No PR title convention or label is required. For a user-facing highlight, add one bullet under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md). Use a heading such as `### Added`, `### Changed` or `### Fixed`. Include the PR number in parentheses, for example `(#123)`, to replace its automatic entry. Keep each bullet on one line. Unchanged bullets from the previous release are omitted.

For changes without a highlight, Git supplies up to ten recent first-parent commit titles touching `src/` or `assets/` since the previous release source. A comparison link covers every change, including dependencies, packaging and CI. Mention important changes outside those directories explicitly in the changelog. The preview and published notes share the installation instructions, signing warning, screenshots and test link.

### Approval and credentials

Maintain the `release` environment with only the `main` branch allowed, the release owner as required reviewer and administrator bypass disabled. Allow self-review so the owner can approve their own merge. Store the PEM as the environment secret `CLOCKSTITCH_UPDATE_PRIVATE_KEY`. For an encrypted PEM, also set `CLOCKSTITCH_PUBLISH_PASSPHRASE`. Keep a secure offline recovery copy. Only the approved publisher step receives those values. It runs without installing dependencies or writing a key file. This signs the update manifest. Windows and Apple signing remain separate.

### Local publishing and rehearsal

The optional local path uses a normal desktop push build. On a clean release branch with the stable tags available, run the same planner before committing the version bump. It stages both package files, the changelog and the in-app history together. Choose `patch`, `minor` or `major` for the bump.

```sh
mkdir -p .cache
RELEASE_BUMP=patch GITHUB_OUTPUT=.cache/release-plan GITHUB_STEP_SUMMARY=.cache/release-preview.md node scripts/stage-release.mjs --plan
git diff --cached
```

Review the staged changes and the latest preview in `.cache/release-preview.md`. The version must be untagged and have exactly one non-empty changelog section. Once the release commit reaches main, a push runs CI. To publish that version, run the following from the trusted publishing checkout at the successful main commit, using GitHub CLI with release access. Replace `RUN_ID` with the Actions run number from the end of its URL. Use the run within seven days while the `main` installer artifacts are available.

```sh
npm run release:publish -- RUN_ID --publish
```

The publisher checks the run and commit, downloads the two CI artifacts into a new folder under `release/`, verifies their SHA-256 checksums and GitHub build provenance attestations bound to the release commit on `refs/heads/main`, and signs the update manifest. It tags the tested commit and attaches only the installers, checksums and manifest to the main repository's release. Use `--prepare` in place of `--publish` for a local rehearsal. Review `release-notes.md` in the printed directory before publishing. This preview stays local. The same Markdown supplies the GitHub release description.

Keep the publisher's Ed25519 key at `.publisher/updates-private.pem` outside version control and save a secure offline copy. Only the public keys from `src/update-key.json` ship with the app. Losing the private key prevents existing installations from verifying new updates. The update signature is independent of Windows publisher trust and Apple notarization.

Publish exactly five files. Include `Clockstitch-Setup.exe`, `Clockstitch.dmg`, their two `.sha256` checksums and `clockstitch-update.json`. After publication, **Check public Clockstitch downloads** checks the live Mac and Windows links on clockstitch.com, the latest release tag, the signed update and its expiration, and both checksum files. It follows the versioned download paths used by the app and hashes the public installers without saving or executing them. The hosted publisher calls this read-only workflow after approval and publication. A release published locally triggers it through the GitHub release event.

If this check fails, the release may already be public. Inspect the public assets and rerun the download check alone from Actions or run `npm run release:verify -- --tag v0.8.0` with the intended tag. Do not republish or move a tag to retry verification.

The existing daily dependency workflow has a separate job that runs `npm run release:verify -- --metadata-only`. It checks the same links, signatures and checksum files without transferring installer bodies. The job annotates offers with 14 days or less remaining, fails on expiry and never signs or renews an offer. Plan an approved release before expiration.

## Signing and key rotation

The macOS 15 ARM build verifies the tool bottles listed in [ci-tools.mjs](scripts/installers/ci-tools.mjs) before extraction. Update those hashes after reviewing upstream changes. Installer jobs are independent of the update signing key.

An encrypted PKCS#8 Ed25519 PEM is supported. Supply its passphrase only to the publishing process using `CLOCKSTITCH_PUBLISH_PASSPHRASE` from your local secret manager. Keep both outside the repository. Never include a passphrase in the shell command or logs. Preserve a verified recovery copy before changing keys.

The publisher checks that **Check workflows with zizmor**, **Scan dependencies with OSV** and **Verify npm signatures** all passed in the candidate's own quality job. A nightly scan cannot qualify a release. If a check fails, review the [security checks](TESTING.md#security-checks) and run the full candidate again after resolving the failure.

The publisher requires a successful **Test direct upgrades** step in the same desktop run and checks the tagged public keys against the candidate. A missing tag, a changed tag commit or an empty set of shared signers stops the release. For a local run, fetch all release tags first. See [direct upgrade tests](TESTING.md#direct-upgrades).

Existing clients accept a single signature. You can distribute a successor public key alongside the current key. Keep signing with a key trusted by **every** supported stable release, including users who missed the transition. **Verify only** checks public compatibility. The approved publish step also verifies the actual signature against that shared set before creating a tag. If no safe common signer remains, stop publishing and plan a separate recovery or trust transition. Never restore a compromised key to pass the check.

The first signature covers the numeric version and platform hashes. A second signature covers those exact payload bytes, issuance and expiration in milliseconds. Clockstitch verifies both signatures for every release. Publish a fresh tested release before the 90-day deadline to keep automatic discovery available. Expiry never stops local tracking. Do not reuse tags.

A production release also requires Windows Authenticode with an RFC 3161 timestamp and Apple Developer ID signing, notarization and stapling for the app and image. The test workflow does not distribute trusted credentials or submit builds to Apple. Check the actual trust chain, ticket and upgrade on clean machines before changing the public test-build warning.
