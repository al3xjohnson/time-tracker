# Tandem

Track several projects at once from a desktop window or the system tray. Each project has its own Start and Stop buttons. The app starts empty and saves changes on this computer. The screenshots below use test data.

## Install Tandem 0.4.0

SQLite, the runtime, local backups and connector are included. Tracking works offline. You only need one file for your computer.

Get the installer from [GitHub Releases](https://github.com/al3xjohnson/time-tracker/releases/latest). Anyone with the link can download it. The release also includes SHA-256 checksums and a signed update manifest.

| Computer | Installer | Installation |
| --- | --- | --- |
| Windows x64 or ARM64 | [Download for Windows](https://github.com/al3xjohnson/time-tracker/releases/latest/download/Tandem-Setup.exe) | Run Setup. It selects the processor architecture, installs for your Windows account and creates Start menu and desktop shortcuts. |
| Mac with Apple silicon or Intel | [Download for Mac](https://github.com/al3xjohnson/time-tracker/releases/latest/download/Tandem.dmg) | Open the disk image, drag Tandem to Applications, eject the image and launch Tandem from Applications. |

**These are test builds.** The Windows installer, uninstaller and both installed executables use a self-signed test certificate. The Mac app and disk image are ad hoc signed and have no Apple notarization. Windows or macOS may warn or block launch. No test certificate is added to the computer’s trust settings. For local builds, `release/SHA256SUMS.txt` lists the checksums of the installers and ZIPs.

### Upgrade or remove the app

Starting with 0.4.0, the installed app checks GitHub Releases 30 seconds after launch and every six hours while open. **Settings → Check for updates** checks immediately. GitHub receives a download request. Tandem never includes projects, notes or time entries in update checks. If offline, you can keep tracking.

When a signed update is available, look for the badge beside **Settings** or a desktop notification if your system allows it. Choose **Install update** and confirm. Tandem verifies the signed manifest and installer checksum, opens Setup or the disk image and quits. Finish Setup on Windows or drag Tandem into Applications and choose **Replace** on Mac. Running timers keep counting.

If you have an earlier version or prefer a manual upgrade, follow these steps.

1. Quit Tandem from its tray or menu bar icon and close any running connector clients. Closing the main window alone leaves the app running.
2. Run the new Windows installer, or drag the new Mac app into Applications and choose **Replace**. If moving from a ZIP, start the installed copy from the Start menu or Applications. Keep using the same OS account to access your existing data.
3. Projects, running timers, preferences and backups stay in the [local data directory](#storage-and-access). If the path to the app changed, copy fresh instructions or MCP configuration from **Grok Bot & MCP**.

On Windows, open **Settings → Apps → Installed apps → Tandem → Uninstall**. On macOS, move Tandem from Applications to the Trash. Both leave your local data and backups in place.

### Portable ZIPs for local builds

| Computer | Package |
| --- | --- |
| Windows with Intel or AMD | `Tandem-Windows-x64.zip` |
| Windows on ARM | `Tandem-Windows-arm64.zip` |
| Mac with Apple silicon | `Tandem-macOS-arm64.zip` |
| Mac with Intel | `Tandem-macOS-x64.zip` |

On Windows, extract the whole ZIP and run **Tandem.exe**. Keep the resources and other files beside it. The portable Windows executables are unsigned. On macOS, extract the ZIP and move **Tandem.app** into Applications.

The original `Tandem.html` and `DESIGN.md` are the design exploration. Use the desktop packages for real tracking.

## Track and review time

1. Select **Create your first project**, enter a name and optionally check **Start timer now**. Open **Color, icon and pin** to customize the project. If you already have data, choose **Import CSV or restore a backup** on the welcome screen.
2. Click **Start** to the right of any project in **Timers**, **Projects** or today’s **Day view**. If another timer is active, Tandem shows the project names and when they started. Choose **Run both** or **Run all together** to leave them running. **Switch projects** or **Stop all & switch** finishes all existing sessions at the exact instant the new one starts. **Cancel** preserves the current timers. Canceling a new project's warning returns to the form.
3. Click the Windows tray icon or Mac menu bar icon for quick access. Closing the main window keeps the app available there. Right-click the icon for **Quit Tandem**. Timers keep accumulating time through sleep, quit and restart. To finish, use **Stop** or **Stop all**.
4. Open **Day view** to see overlapping sessions. Select a block or a row in **History** to edit it. Use **Save & stop** to keep a note and finish a running session together. For a missed session, open **History**, choose the date and select **Add time**. Choose a project and enter hours and minutes. To lengthen or shorten a past session, click its pencil, change the duration and select **Save**. Reports recalculate automatically. Different projects can overlap. Two sessions for the same project cannot.
5. **Reports** shows daily totals or Monday-based weeks. In **Week**, the arrows move by a full week. **This week** returns to the current week. For three projects tracked together from 9 to 10, elapsed time is one hour and the project total is three hours.

**Enter hours directly.** Enter `1.5` hours or `1` hour and `30` minutes. Decimal hours round to the nearest minute. For a new entry, Tandem previews a free interval for that project on the selected day. Today it prefers the latest available time. On past days it prefers a start near 9 AM. Other projects can overlap, so review the proposed range if you use elapsed totals.

Editing a duration keeps the start and moves the end. **Adjust times** lets you specify either timestamp, including overnight work. For an active session, edit its start and use **Save** to continue or **Save & stop** to finish.

[Add hours](screenshots/add-time.png) · [Edit duration](screenshots/edit-time.png) · [Adjust exact times](screenshots/adjust-time.png)

Shortcuts work while Tandem has focus. **1–9** toggle projects in display order from the list, today's day view or the tray. **Ctrl+Shift+T** on Windows or **Command+Shift+T** on Mac opens the mini timer. Switch off number shortcuts in **Settings**.

![Project list with three running timers](screenshots/timers.png)

[Getting started](screenshots/welcome.png) · [New project](screenshots/new-project.png) · [Day view](screenshots/day.png) · [Tray](screenshots/quick.png) · [Overlap warning](screenshots/switch.png) · [Reports](screenshots/reports.png)

## Local backups and restore

Open **Settings → Manage backups**. Tandem saves your work immediately in SQLite. It checks for changes at launch, every 30 seconds while running and when you quit. While a timer is active, it also makes an hourly backup. Backups require no account, network or background service. Each computer has its own history.

- **Back up now** saves a separate, verified SQLite file even while timers are running. It includes projects, archived projects, pinned choices, time entries, notes, and the seconds and shortcut settings.
- **Open folder** opens the `Backups` folder beside `tandem.sqlite`. Tandem keeps the 10 newest automatic files plus the latest one from each of the most recent 30 days with backups. Manual backups and **Before restore** files stay until you remove them.
- **Restore** previews a saved file. **Restore from file** opens a copy you moved elsewhere, including a backup from your other computer. Restoring replaces the local history. It does not merge two histories.

Check the date, project and session counts, and running timers before choosing **Restore backup**. A timer that was running in the backup ends at the backup time by default. Choose **Keep running** only if you want all the elapsed time since then counted. Restoring turns off local connector access. You can enable it again in **Grok Bot & MCP**.

Tandem verifies the backup again and saves a **Before restore** copy of your current work before making changes. If either check fails, it leaves your current records alone. To undo a restore, select the corresponding **Before restore** copy and review it. If the live database is unreadable and SQLite reports corruption at startup, choose **Choose a backup…**. After confirmation Tandem puts the damaged files in a separate `Recovery-` folder in the data directory and starts from the selected backup.

**Protect against drive failure.** The automatic files share the drive with the database. Use **Back up now → Open folder** and copy the new manual `.sqlite` file to a separate private drive periodically. The files include notes and have no separate encryption. Only restore files you trust.

[Backup list](screenshots/backups.png) · [Restore preview](screenshots/restore.png)

## Move projects and entries with CSV

**Settings → Export CSV** saves all projects, including archived and empty ones, and their time entries. It includes notes. Running sessions export through the time of export. The file uses UTF-8, quoted fields and UTC timestamps. Protect it like a backup.

**Settings → Import CSV** lets you pick a file up to 64 MB and review counts before merging. Tandem matches projects by name, preserves existing settings, skips duplicate entries and imports sessions as stopped. It rejects invalid dates, future entries and conflicts within a project. A failed import leaves the history intact. To undo a merge, open **Manage backups** and restore the **Before import** copy. Use a full backup to move preferences and active timers.

For a project list, use only the `Project` column. For time entries include both `Start` and `End` in ISO 8601 with a time zone. Blank dates and notes add a project without any time. Optional columns are `Note`, `Color` (0–6), `Icon` (0–7), `Pinned`, `Archived` and `Running` (flags use 0 or 1). Example file

```csv
Project,Start,End,Note
Planning,2026-01-08T09:00:00-06:00,2026-01-08T09:30:00-06:00,Review
Research,,,
```

## Connect Grok Bot

1. Start Tandem on the computer you want to track. Open **Grok Bot & MCP** and turn on **Local access**. Select **Test local helper**. This runs the packaged command locally and displays the running timer count. It does not contact Grok.
2. Choose **Copy Grok instructions** and paste the text into the Grok Bot desktop conversation you want to use. Review the local execution request on that machine. Grok Bot documents [per-command approval for local execution](https://docs.grok.com/grok-bot/approvals-security-and-privacy). Use **Ask every time** and review the command and destination. The instruction includes your app path. Results returned to Grok Bot leave your computer.
3. Try “Which projects are running?” or “How much time did I spend on each project this week?” Enable **Allow requests** to ask Grok to create a project, start or stop its timer, or import or export CSV. Approve each request in Tandem. New projects start stopped. If another timer is running, the same overlap choices appear. Changes appear immediately in the main window and tray. You choose the CSV file locally. The helper receives counts only.
4. If you move the app or switch computers, copy fresh instructions from the destination. To revoke access, switch off **Local access**. This also turns off change requests.

Grok Bot runs [custom MCP command servers on its cloud computer](https://docs.grok.com/grok-bot/mcp). Tandem uses Grok Bot's separate local command capability. A bot restricted to its cloud computer cannot reach the desktop helper. If execution is unavailable, check the local computer policy. Tandem does not create a tunnel, web endpoint or remote account.

[Connector setup](screenshots/connector.png) · [Approval example](screenshots/permission.png)

## Connect a local MCP client

Enable **Local access** and click **Copy MCP config**. Add the `tandem` server to the client's existing `mcpServers` object, keeping other servers. Clients with separate fields need the exact command, argument list and environment from the copied configuration. Restart the client and call `running_timers`. The desktop app must be running on the same computer.

| MCP tool | Helper arguments | What it returns |
| --- | --- | --- |
| `list_projects` | `projects` | Active project names, IDs and timer status |
| `running_timers` | `status` | Running projects and UTC start times |
| `time_report` with `period` set to `today` or `week` | `report today` or `report week` | Local period, elapsed milliseconds, project milliseconds and per-project totals |
| `create_project` with `name` | `create "Project name"` | New project ID and stopped status after approval |
| `export_csv` | `export` | Counts after you choose a destination or a cancellation result |
| `import_csv` | `import` | Counts after local review or a cancellation result |
| `start_timer` with numeric `projectId` | `start ID` | Result of the approved start or an unchanged status |
| `stop_timer` with numeric `projectId` | `stop ID` | Result of the approved stop or an unchanged status |

**Copy test command** gives a shell command for macOS or PowerShell on Windows. Replace the final `status` with the appropriate helper arguments. The MCP server and the command use the same local service. No client can choose the overlap policy on your behalf. Approval is single-use and expires after 45 seconds. Requests are canceled on disconnect, rejection, revocation or a conflicting local change.

## Storage and access

Each computer has its own SQLite database. There is no cloud sync. The system's local time zone determines day boundaries. **Settings** displays the storage directory.

- Windows uses `%APPDATA%\Tandem Time Tracker\tandem.sqlite`.
- macOS uses `~/Library/Application Support/Tandem Time Tracker/tandem.sqlite`.

Keep the data directory private. The app uses the permissions of your OS account. Local access is off initially. When enabled, processes running as you can use the local helper to read project names, timers and totals. The helper omits notes and offers no session editing, deletion, backup or restore commands. Other programs running as you may already have direct access to your files. The helper communicates through a per-launch local socket or named pipe.

## Build and verify

Node 24 and npm are used for development. From this directory run the following commands.

```sh
npm ci --ignore-scripts
npm run runtime
npm run test:all
npm start
```

`npm run runtime` verifies the Electron runtime against the pinned package's SHA-256 manifest. `npm run package` creates the host build. On macOS with Xcode command line tools, `npm run package:all` builds all four packages. To run the desktop test against an extracted build, pass the full path to the application executable as the first argument to `node tests/desktop.mjs`. The test uses a temporary data directory and never sends messages to Grok.

### Build the installers on macOS

Only the build machine needs the packaging tools. Use Xcode command line tools, Python 3, NSIS 3.13 (`makensis`), OpenSSL 3 and `osslsigncode`. Installer inspection uses `7zz`. The scripts also recognize the local tools already in this workspace's ignored `.cache/tools` directory.

```sh
python3 -m pip install --require-hashes --target .cache/tools/pylib -r scripts/installers/requirements.txt
npm run installers
```

This creates the ZIPs and both installers under `release/`. To reuse an existing build, run `npm run installers:windows` with the two Windows packages present or `npm run installers:mac` with the built app assets. The latter assembles a universal binary before signing.

For local builds, the Windows script creates a one-time test key and discards it when the build finishes. The public certificate stays in the build verification directory. For a publisher build, set `TANDEM_WINDOWS_SIGNER` to an absolute path to a trusted signing program that signs its single file argument in place. Set `TANDEM_MAC_IDENTITY` to the appropriate Developer ID Application identity in the Mac keychain. These scripts do not submit any files to Apple. Distribution signing and notarization are separate from local verification. See [Electron's signing guide](https://www.electronjs.org/docs/latest/tutorial/code-signing).

Run `node tests/windows-package.mjs <verification-directory>` with the directory printed after the Windows build. To test a Mac replacement, run `node tests/mac-upgrade.mjs <previous.app> <new.app>` with paths to two app bundles. Both tests use temporary directories.

Check the [workflow runs](https://github.com/al3xjohnson/time-tracker/actions/workflows/desktop.yml) for results on Windows x64 and ARM64, Apple silicon and Intel Macs. CI exercises a local MCP client. Live Grok Bot access needs separate verification. See the [test guide and measurements](TESTING.md).

### Publish a tested update

Increment the numeric app version and commit the package files. A push runs CI. To make that version available to users, run the following from the trusted publishing checkout at the successful main commit, using GitHub CLI with release access. Replace `RUN_ID` with the Actions run number from the end of its URL. Use the run within one day while the installer artifacts are available.

```sh
npm run release:publish -- RUN_ID --publish
```

The publisher checks the run and commit, downloads the two CI artifacts into a new folder under `release/`, verifies their SHA-256 checksums, and signs the update manifest. It tags the tested commit and attaches only the installers, checksums and manifest to the main repository's release. Use `--prepare` in place of `--publish` for a local rehearsal.

Keep the publisher's Ed25519 key at `.publisher/updates-private.pem` outside version control and save a secure offline copy. Only the public key from `src/update-key.json` ships with the app. Losing the private key prevents existing installations from verifying new updates. The update signature is independent of Windows publisher trust and Apple notarization.
