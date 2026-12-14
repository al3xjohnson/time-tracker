# Clockstitch test guide

Run `npm run test:all` after the [development setup](README.md#development). The tests use synthetic projects, temporary application profiles and real SQLite files. No bot account, server or personal database is needed. The command launches several desktop windows and deliberately stops a dedicated test process.

## What the checks cover

| Command | Checks |
| --- | --- |
| `npm run check` | TypeScript and the unit test suite. These exercise timer updates, overlap decisions, reports, time zones, persistence, permission checks, retention, restore, rollback, recovery, CSV merges, project approvals, update signatures, checksums and oversized or invalid downloads. |
| `npm run test:coverage:app` | Instruments every executable TypeScript and TSX module in `src/` and combines unit tests, desktop flows, fault scenarios and the accessibility audit. Requires the Electron runtime and a graphical session. |
| `npm run desktop:test` | Builds the app and drives it with Playwright. Includes timer and tray interactions, control layout, editing, a real local MCP stdio client, restarts, undo after restore and a real 30-second backup cycle. Checks onboarding, navigating historical weeks, decimal hours, minute entry, switching to exact times, lengthening and shortening a manual session with exact report totals, saving notes while stopping a timer, and project creation, multiple assistant permissions, adding time, undo, revocation and CSV transfers via MCP and the helper, including live UI updates. Native file dialogs and an invalid update response are simulated. |
| `npm run test:crash` | Terminates the Electron test process after a committed change. Reopens the same profile and checks the running timer, new project and manual backup. |
| `npm run test:visual` | Compares eight fixture screenshots of the built renderer. Includes the overlap decision, mini timer, timeline, reports, backups, restore and narrow dark mode. |
| `npm run test:performance` | Creates 100,000 sessions over 2,000 days, exercises timer writes during backup, reads and edits old entries, and checks a historical weekly report against SQLite. |

The individual renderer, crash and performance commands use existing build files. Run `npm run build` first when testing source edits. Each of `tests/desktop.mjs`, `tests/desktop-crash.mjs` and `tests/performance.mjs` also accepts a packaged executable as its first argument. Run the performance test with `node --import tsx`.

Coverage gates require 95% lines, 85% branches and 95% functions across the core modules loaded by the Node tests. Coverage is source-mapped. The Node suite covers the standalone TypeScript modules under `src/`. It runs `backup-worker.ts` in a worker thread against a temporary SQLite database and launches `connector.ts` as both a desktop helper and an MCP server. The connector tests use a temporary local socket or Windows named pipe. The Node percentages exclude the Electron entry point compiled by the platform fixture, the isolated preload and the renderer. Use the application report for those modules.

For a per-file report, run `npm run test:coverage:app` and open [the HTML report](.cache/coverage/index.html). JSON, JSON summary and LCOV files are in the same directory. This command uses Istanbul on the original source in a temporary copy. It counts executable statements and branch alternatives. The Node gate uses V8 source maps, which can attribute a miss to a type, comment or declaration. Compare percentages within the same report format.

The application report includes child processes, the backup worker, Electron main, the isolated preload and both renderer windows. Type declaration files (`.d.ts`) have no executable code. The report starts every runtime source file at zero and fails if a module records no executed statements. Production builds contain no recorder. Coverage reflects the host OS and the scenarios exercised. Run the regular visual, crash and performance checks with `npm run test:all` to verify the uninstrumented build.

[Desktop edge tests](tests/desktop-edges.mjs) use temporary profiles, real SQLite backups and controlled native dialogs. They cover canceled recovery, newer database versions, timer recovery, overlapping requests, skipped local times and unavailable services. Login, installation and power events are simulated. Update tests cover automatic downloads, cache reuse, failed verification and explicit restarts.

[Main process tests](tests/main.test.mjs) run the application entry point with controlled macOS and Windows callbacks, a temporary SQLite profile and a simulated scheduler. They cover startup, shortcut handling, revoked requests, backup errors, and shutdown while a worker is busy. [Renderer tests](tests/renderer-cases.mjs) run in Electron with the real preload and hold replies to verify state ordering, duplicate submissions, stale history, and cleanup on unmount. These simulations do not verify native installation or operating system behavior on another platform.

The desktop audit runs axe against the main views and mini timer, including WCAG 2.1 Level A rules and best practices. It checks keyboard focus during note entry, backup navigation and deletion recovery, date and month field sizing, parallel timer and calendar labels, and project colors and switches under forced colors. In the mini timer, the audit checks that cancelling Stop all returns focus to the button and confirming it moves focus to the visible timer status. The deletion check uses 12 entries and advances the renderer clock by 15 seconds before restoring an entry with the keyboard. It also checks that consecutive deletes update the live region and Undo restores only the latest entry.

The audit uses a temporary copy of the application with an ephemeral Ed25519 public key, mock responses and intercepted OS callbacks. It pauses a download to verify that Settings shows progress and timers remain interactive. It checks the restart banner, keyboard activation, duplicate requests, failed installation, expiry and sender rejection without launching an installer, changing login settings or connecting to a real bot. The visual test also checks timeline label separation at 404, 680, 900 and 1,024 pixels. Review keyboard and screen reader behavior on the target OS separately.

After a Mac build, run `node tests/mac-one-click.mjs` to exercise the real replacement helper. The test packages two disposable builds with a temporary signing key and local download responses. A simulated relaunch failure checks cleanup of the download and staged app and verifies that backups still work. The next launch verifies that the replacement opens automatically with the same running timer even when a window blocks a normal quit. The Windows lifecycle suite checks that the silent update switch launches the installed executable and preserves shortcuts and data.

Use `npm run lint`, `npm run format:check` and `npm audit --audit-level=high` before opening a PR. CI runs the unit suite in UTC, Santiago, Havana, the Azores and Lord Howe Island. The calendar test also covers Chicago and verifies calendar boundaries across gaps and repeated hours.

[Forced shutdown tests](tests/reliability.test.ts) also interrupt dedicated child processes immediately after a timer commit, after writing an unfinished snapshot and inside an uncommitted restore. They check that committed data survives, the incomplete restore rolls back, unrelated files are untouched and the last verified copy is readable. These are process crashes. Physical media failure and power loss have different failure modes.

## Measuring responsiveness

The timer screen loads a rolling window starting on the previous Monday plus every open timer. A Sunday or Monday report uses the same week boundary in the calendar, database history and local connector. SQLite loads older weeks on demand. Starting, switching and stopping send just the committed rows to both windows. Each window fetches a fresh snapshot if it misses an update. A separate worker handles backup creation, validation and restore. During restore, Clockstitch temporarily blocks competing edits. It continues to commit timer changes with full SQLite synchronization.

Local measurements used the packaged universal Mac apps on Apple silicon. The same 100,000-entry fixture and 24 start/stop clicks were used for both versions. Timing starts at the renderer click and ends when React updates the button after the database commit. It excludes physical input and display latency.

| Measurement | 0.2.0 | 0.3.0 |
| --- | ---: | ---: |
| Median timer update | 154.8 ms | 2.4 ms |
| 95th percentile timer update | 162.8 ms | 3.7 ms |
| Slowest measured timer update | 164.6 ms | 5.8 ms |
| Launch to first available Start control | 874 ms | 324 ms |
| Session rows at startup | 100,000 | 612 |

The original build exceeded the new history and interaction budgets. On 0.3.0, a second 24-click run started alongside a manual backup measured 2.3 ms at the 95th percentile. Loading a day from several years earlier took 89 ms. These are sample measurements on one Mac. Hardware, storage, background activity and time of week affect results.

The test requires fewer than 1,000 initial session rows on this fixture, a 95th percentile below 100 ms, no individual update reaching 250 ms, and an old day loading in under 500 ms. Both timer limits also apply while a backup is requested. Startup time is reported separately.

## Visual changes

The visual test uses fixed local dates, example projects, real app styles and a test IPC fixture. It renders the production UI in Electron at a fixed scale. It ignores small color and edge differences, then fails if over 0.2% of a view changes. Inspect `.cache/visual` for captures and highlighted differences. Review deliberate changes against [the checked-in images](tests/baselines) before regenerating locally on macOS with `node tests/visual.mjs --update`. CI cannot update these images.

Windows uses [eight Windows references](tests/baselines/windows) automatically because text, colors and scrollbars render differently from macOS. To refresh these references, review the captures and differences on Windows before running `node tests/visual.mjs --update` on Windows. The test selects one set before capture and never falls back to another on failure. The `visual-windows` job runs these comparisons on Windows x64. Successful runs keep the original fixture screenshots in `visual-windows-captures` and `visual-captures` for one day so reviewers can check small branding changes even when the full image stays within tolerance. Inspect `visual-windows-failures` for captures and highlighted differences if a comparison fails.

GitHub's macOS 15 runner renders some text and icon edges differently from the local Mac. The Mac visual job uses `--macos-15-runner` to select [its own eight references](tests/baselines/macos-15-runner), captured alongside the Windows references in [run 49216102984](https://github.com/clockstitch/clockstitch/actions/runs/49216102984). Both sets were reviewed for the approved dial, text, controls and viewport sizes. All three sets use identical viewport sizes, fixtures and pixel limits. Review each affected capture and highlighted difference from the `visual-failures` artifact before committing any intentional reference changes. Only copy the reviewed original screenshots, excluding the `-diff.png` overlays.

## Desktop assistant setup

`tests/desktop.mjs` intercepts clipboard writes in the temporary test profile. It selects Grok Bot and runs the exact setup command through PowerShell on Windows or the shell on macOS. It verifies the read-only response, skill text, second suggested name, time entry, undo and revocation. It separately exercises a named MCP server. `tests/assistant-setup.test.ts` checks quoting, account paths, credential separation and each installation command.

For a live Windows acceptance check, use the [illustrated walkthrough](docs/grok-bot-windows.md) with sample data and a private bot. Verify Allow once, approve a first entry, then test routine access, undo and disconnection. Confirm the saved skill in Grok Bot and check for credentials or personal paths before reusing it. Automated local tests cannot verify the bot's interpretation, policy, approval UI or skill storage.

## CI and native installation

[Clockstitch desktop](.github/workflows/desktop.yml) runs quality checks, unit tests across time zones and Windows and Mac screenshot comparisons on every pull request, push to `main` and manual run. A new push cancels an older run on the same PR or on `main`. Manual runs are separate. Failure screenshots use only the renderer fixture.

Every PR and manual run also builds both installers on macOS and tests them on the four native runners below. On `main`, this work runs when the package version is newer than every stable `vX.Y.Z` tag, including when there are no stable tags. An unreadable tag list fails the check. PRs and manual desktop runs keep installers for one day. Release builds on `main` and runs of **Publish Clockstitch** attest both installers and retain them for seven days. The publisher always runs its own full checks on the proposed version before [release approval](RELEASING.md#publish-a-tested-update).

- Apple silicon and Intel Mac jobs check the disk image, copy the app to a temporary Applications folder, verify the signatures and architectures and exercise it. CI tests same-version replacement on a clean hosted account with the default profile path, SQLite filename and bundle identifier. There is no earlier supported release for a cross-version upgrade test. Pass two different app bundles to `node tests/mac-upgrade.mjs` for an upgrade across releases.
- Windows x64 and ARM64 jobs use the real silent installer and test the installed executable. They check the target and AppUserModelID of both shortcuts before launching the app, the uninstall registry entry, repair, removal, reinstall and retention of data and backups. They also run the desktop, crash and performance suites. On local interactive desktops the test temporarily disables input to its own window during the idle backup wait. CI keeps it enabled. The Windows test uses a disposable OS account and refuses an existing installation or profile. The default tests replace the current build. Set `CLOCKSTITCH_PREVIOUS_SETUP` to a trusted earlier Clockstitch installer to test a cross-version upgrade.
- Locally, the workflow passed `actionlint`. The Windows package test matched all 76 app files for each architecture and verified the four local test signatures. Each native job writes its measured launch, timer, backup and history timings to the Actions run summary. Compare results from the same runner architecture and inspect the job conclusion for the full test outcome.
