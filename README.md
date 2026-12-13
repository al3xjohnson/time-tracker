# Tandem

Track several projects at once from a desktop window or the system tray. Each project has its own Start and Stop buttons. The app starts empty and saves changes on this computer. The screenshots below use test data.

## Install Tandem 0.3.0

SQLite, the runtime, local backups and connector are included. Tracking works offline. You only need one file for your computer.

Open a successful [Tandem desktop run](https://github.com/al3xjohnson/time-tracker/actions/workflows/desktop.yml) and download **setup** for Windows or **disk-image** for macOS under **Artifacts**. Extract the archive to get the installer and its SHA-256 checksum. These private artifacts expire after one day. [Local builds](#build-and-verify) write the installers and portable ZIPs to `release/`.

| Computer | Installer | Installation |
| --- | --- | --- |
| Windows x64 or ARM64 | `Tandem-Setup.exe` | Run Setup. It selects the processor architecture, installs for your Windows account and creates Start menu and desktop shortcuts. |
| Mac with Apple silicon or Intel | `Tandem.dmg` | Open the disk image, drag Tandem to Applications, eject the image and launch Tandem from Applications. |

**These are local test builds.** The Windows installer, uninstaller and both installed executables use a self-signed test certificate. The Mac app and disk image are ad hoc signed and have no Apple notarization. Windows or macOS may warn or block launch. No test certificate is added to the computer’s trust settings. For local builds, `release/SHA256SUMS.txt` lists the checksums of the installers and ZIPs.

### Upgrade or remove the app

1. Quit Tandem from its tray or menu bar icon and close any running connector clients. Closing the main window alone leaves the app running.
2. Run the new Windows installer, or drag the new Mac app into Applications and choose **Replace**. If moving from a ZIP, start the installed copy from the Start menu or Applications. Keep using the same OS account to access your existing data.
3. Projects, running timers, preferences and backups stay in the [local data directory](#storage-and-access). If the path to the app changed, copy fresh instructions or MCP configuration from **Grok Bot & MCP**.

On Windows, open **Settings → Apps → Installed apps → Tandem → Uninstall**. On macOS, move Tandem from Applications to the Trash. Both leave your local data and backups in place. Updates are installed manually. Tandem has no hosted update service.

### Portable ZIPs

| Computer | Package |
| --- | --- |
| Windows with Intel or AMD | `Tandem-Windows-x64.zip` |
| Windows on ARM | `Tandem-Windows-arm64.zip` |
| Mac with Apple silicon | `Tandem-macOS-arm64.zip` |
| Mac with Intel | `Tandem-macOS-x64.zip` |

On Windows, extract the whole ZIP and run **Tandem.exe**. Keep the resources and other files beside it. The portable Windows executables are unsigned. On macOS, extract the ZIP and move **Tandem.app** into Applications.

The original `Tandem.html` and `DESIGN.md` are the design exploration. Use the desktop packages for real tracking.

## Track and review time

1. Select **Create your first project**, enter a name and optionally check **Start timer now**. Pin projects to keep them at the top.
2. Click **Start** to the right of any project. If another timer is active, Tandem shows the project names and when they started. Choose **Run both** or **Run all together** to leave them running. **Switch projects** or **Stop all & switch** finishes all existing sessions at the exact instant the new one starts. **Cancel** preserves the current timers. Canceling a new project's warning returns to the form.
3. Click the Windows tray icon or Mac menu bar icon for quick access. Closing the main window keeps the app available there. Right-click the icon for **Quit Tandem**. Timers keep accumulating time through sleep, quit and restart. To finish, use **Stop** or **Stop all**.
4. Open **Day view** to see overlapping sessions. Select a block or a row in **History** to edit it. Use **Add time** for a missed session. Different projects can overlap. Two sessions for the same project cannot.
5. **Reports** shows daily totals or Monday-based weeks. For three projects tracked together from 9 to 10, elapsed time is one hour and the project total is three hours.

Shortcuts work while Tandem has focus. **1–9** toggle projects in display order from the list, today's day view or the tray. **Ctrl+Shift+T** on Windows or **Command+Shift+T** on Mac opens the mini timer. Switch off number shortcuts in **Settings**.

![Project list with three running timers](screenshots/timers.png)

[Day view](screenshots/day.png) · [Tray](screenshots/quick.png) · [Overlap warning](screenshots/switch.png) · [Reports](screenshots/reports.png)

## Local backups and restore

Open **Settings → Manage backups**. Tandem saves your work immediately in SQLite. It checks for changes at launch, every 30 seconds while running and when you quit. While a timer is active, it also makes an hourly backup. Backups require no account, network or background service. Each computer has its own history.

- **Back up now** saves a separate, verified SQLite file even while timers are running. It includes projects, archived projects, pinned choices, time entries, notes, and the seconds and shortcut settings.
- **Open folder** opens the `Backups` folder beside `tandem.sqlite`. Tandem keeps the 10 newest automatic files plus the latest one from each of the most recent 30 days with backups. Manual backups and **Before restore** files stay until you remove them.
- **Restore** previews a saved file. **Restore from file** opens a copy you moved elsewhere, including a backup from your other computer. Restoring replaces the local history. It does not merge two histories.

Check the date, project and session counts, and running timers before choosing **Restore backup**. A timer that was running in the backup ends at the backup time by default. Choose **Keep running** only if you want all the elapsed time since then counted. Restoring turns off local connector access. You can enable it again in **Grok Bot & MCP**.

Tandem verifies the backup again and saves a **Before restore** copy of your current work before making changes. If either check fails, it leaves your current records alone. To undo a restore, select the corresponding **Before restore** copy and review it. If the live database is unreadable and SQLite reports corruption at startup, choose **Choose a backup…**. After confirmation Tandem puts the damaged files in a separate `Recovery-` folder in the data directory and starts from the selected backup.

**Protect against drive failure.** The automatic files share the drive with the database. Use **Back up now → Open folder** and copy the new manual `.sqlite` file to a separate private drive periodically. The files include notes and have no separate encryption. Only restore files you trust.

[Backup list](screenshots/backups.png) · [Restore preview](screenshots/restore.png)

## Connect Grok Bot

1. Start Tandem on the computer you want to track. Open **Grok Bot & MCP** and turn on **Local access**. Select **Test local helper**. This runs the packaged command locally and displays the running timer count. It does not contact Grok.
2. Choose **Copy Grok instructions** and paste the text into the Grok Bot desktop conversation you want to use. Review the local execution request on that machine. Grok Bot documents [per-command approval for local execution](https://docs.grok.com/grok-bot/approvals-security-and-privacy). Use **Ask every time** and review the command and destination. The instruction includes your app path. Results returned to Grok Bot leave your computer.
3. Try “Which projects are running?” or “How much time did I spend on each project this week?” To allow timer requests, enable **Request timer changes** in Tandem, then ask Grok Bot to start or stop a named project. Tandem asks for approval. If another timer is running, the same overlap choices appear.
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

The 0.3.0 app copied from the disk image passed desktop tests on Apple silicon, including the tray, backups, restore, local helper and an MCP stdio client. Upgrading from 0.2.0 and reinstalling preserved the test records and every backup byte. Windows payloads and test signatures were verified after extraction. For native Windows and Intel Mac results, check the [workflow runs](https://github.com/al3xjohnson/time-tracker/actions/workflows/desktop.yml) for your commit. CI exercises a local MCP client. Live Grok Bot access needs separate verification. See the [test guide and measurements](TESTING.md) for what runs locally and in CI.
