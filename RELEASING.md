# Building and releasing Clockstitch

Node 24 and npm are used for development. From this directory run the following commands.

```sh
npm ci --ignore-scripts
npm run runtime
npm run test:all
npm start
```

`npm run runtime` verifies the Electron runtime against the pinned package's SHA-256 manifest. `npm run package` creates the host build. On macOS with Xcode command line tools, `npm run package:all` builds all four packages. To run the desktop test against an extracted build, pass the full path to the application executable as the first argument to `node tests/desktop.mjs`. The test uses a temporary data directory and never sends messages to Grok.

## Build the installers on macOS

Only the build machine needs the packaging tools. Use Xcode command line tools, Python 3, NSIS 3.13 (`makensis`), OpenSSL 3 or 4 and `osslsigncode`. Installer inspection uses `7zz`. The scripts also recognize the local tools already in this workspace's ignored `.cache/tools` directory.

```sh
python3 -m pip install --require-hashes --target .cache/tools/pylib -r scripts/installers/requirements.txt
npm run installers
```

This creates the ZIPs and both installers under `release/`. Use `npm run installers:ci` to build only the Windows Setup and universal Mac disk image without portable ZIPs. To reuse an existing build, run `npm run installers:windows` with the two Windows packages present or `npm run installers:mac` with the built app assets. The latter assembles a universal binary before signing.

For local builds, the Windows script creates a one-time test key and discards it when the build finishes. The public certificate stays in the build verification directory. For a publisher build, set `CLOCKSTITCH_WINDOWS_SIGNER` to an absolute path to a trusted signing program that signs its single file argument in place. Set `CLOCKSTITCH_MAC_IDENTITY` to the appropriate Developer ID Application identity in the Mac keychain, and optionally set `CLOCKSTITCH_MAC_NOTARY_PROFILE` to a `notarytool` keychain profile to submit, staple and validate the disk image with Apple. Without `CLOCKSTITCH_MAC_NOTARY_PROFILE`, no files are submitted to Apple. See [Electron's signing guide](https://www.electronjs.org/docs/latest/tutorial/code-signing).

Run `node tests/windows-package.mjs` (or pass an explicit verification directory path) after the Windows build. To test a Mac replacement, run `node tests/mac-upgrade.mjs <previous.app> <new.app>` with paths to two app bundles. Both tests use temporary directories. Before 0.5.1, use the actual published 0.5.0 bundle as the previous app and the candidate as the new app. The same-version replacement in first-release CI only proves reinstall behavior.

Check the [workflow runs](https://github.com/clockstitch/clockstitch/actions/workflows/desktop.yml) for results on Windows x64 and ARM64, Apple silicon and Intel Macs. CI exercises a local MCP client. Live Grok Bot access needs separate verification. See the [test guide and measurements](TESTING.md).

## Publish a tested update

### Approve a release on GitHub

1. Update the version in both package files and add its changelog section. Merge through the normal PR checks.
2. After **Clockstitch desktop** passes on `main`, open [Publish Clockstitch](https://github.com/clockstitch/clockstitch/actions/workflows/publish.yml). Only a version newer than every stable `vX.Y.Z` tag requests approval. Check the proposed version, tested commit, workflow and publishing scripts before approving.
3. Choose **Review deployments**, select **release**, then **Approve and deploy**. Approve while both installer artifacts are available. The publisher rechecks the tested push, current head and tags, verifies the two downloads and signs the update. Check all five files on the resulting release.

A push to `main` with an already tagged or superseded version runs quality and visual checks only. To exercise both installers without a version bump, trigger **Actions → Clockstitch desktop → Run workflow**. These manual test builds cannot publish.

To start from GitHub, open **Actions → Publish Clockstitch → Run workflow** and keep the branch on **main**. Wait for the latest desktop push to pass, including the **attest** job. No run ID is needed.

- **Verify only** is the default. It uses read-only access and no signing secret to check the changelog, download the tested installers and verify their checksums and GitHub build provenance. It can verify an already tagged version while its full push build is still current and the artifacts are available. A push that skipped installers has nothing to verify.
- **Publish** requests your approval for a new version. Review the run summary for a link to the tested build or the reason no release was requested. If a deployment is already waiting, approve that run directly. The publisher checks the version again before creating a tag.

A newer push makes an old candidate ineligible. Use the new successful run. If the installers have expired and the version is still new, rerun the full desktop **push** run for the current commit. Pull requests and manually dispatched desktop builds cannot publish. If publication fails, check for a partial draft or existing tag before retrying. Never overwrite an existing release.

Maintain the `release` environment with only the `main` branch allowed, the release owner as required reviewer and administrator bypass disabled. Allow self-review so the owner can approve their own merge. Store the PEM as the environment secret `CLOCKSTITCH_UPDATE_PRIVATE_KEY`. For an encrypted PEM, also set `CLOCKSTITCH_PUBLISH_PASSPHRASE`. Keep a secure offline recovery copy. Only the approved publisher step receives those values. It runs without installing dependencies or writing a key file. This signs the update manifest. Windows and Apple signing remain separate.

### Local publishing and rehearsal

Keep upcoming changes under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md). When bumping the version, move those changes into exactly one heading matching the package version, for example `## 0.5.0`. Run `npm test` to check the section. Both publisher modes read the notes from the tested commit and stop on a missing, empty or duplicate section. The script adds the installation instructions, signing warning, screenshots and CI link.

Use an untagged numeric version and commit the package files with the matching changelog entry. A push runs CI. To make that version available to users, run the following from the trusted publishing checkout at the successful main commit, using GitHub CLI with release access. Replace `RUN_ID` with the Actions run number from the end of its URL. Use the run within seven days while the `main` installer artifacts are available.

```sh
npm run release:publish -- RUN_ID --publish
```

The publisher checks the run and commit, downloads the two CI artifacts into a new folder under `release/`, verifies their SHA-256 checksums and GitHub build provenance attestations bound to the release commit on `refs/heads/main`, and signs the update manifest. It tags the tested commit and attaches only the installers, checksums and manifest to the main repository's release. Use `--prepare` in place of `--publish` for a local rehearsal. Review `release-notes.md` in the printed directory before publishing. This preview stays local. The same Markdown supplies the GitHub release description.

Keep the publisher's Ed25519 key at `.publisher/updates-private.pem` outside version control and save a secure offline copy. Only the public keys from `src/update-key.json` ship with the app. Losing the private key prevents existing installations from verifying new updates. The update signature is independent of Windows publisher trust and Apple notarization.

Publish exactly five files. Include `Clockstitch-Setup.exe`, `Clockstitch.dmg`, their two `.sha256` checksums and `clockstitch-update.json`. Check the download links after publication.

## Signing and key rotation

The macOS 15 ARM build verifies the tool bottles listed in [ci-tools.mjs](scripts/installers/ci-tools.mjs) before extraction. Update those hashes after reviewing upstream changes. Installer jobs are independent of the update signing key.

An encrypted PKCS#8 Ed25519 PEM is supported. Supply its passphrase only to the publishing process using `CLOCKSTITCH_PUBLISH_PASSPHRASE` from your local secret manager. Keep both outside the repository. Never include a passphrase in the shell command or logs. Preserve a verified recovery copy before changing keys.

1. Add the successor public key to `publicKeys`. Ship that version using the old signer.
2. Allow existing installations to receive the new key. Check that the successor verifies in a rehearsal with `--prepare`.
3. Switch signers only after distributing the bridge version. Clients that missed it need a verified manual upgrade. Retire the old public key in a subsequent version.

The first signature covers the numeric version and platform hashes. A second signature covers those exact payload bytes, issuance and expiration in milliseconds. Clockstitch verifies both signatures for every release. Publish a fresh tested release before the 90-day deadline to keep automatic discovery available. Expiry never stops local tracking. Do not reuse tags.

A production release also requires Windows Authenticode with an RFC 3161 timestamp and Apple Developer ID signing, notarization and stapling for the app and image. The test workflow does not distribute trusted credentials or submit builds to Apple. Check the actual trust chain, ticket and upgrade on clean machines before changing the public test-build warning.
