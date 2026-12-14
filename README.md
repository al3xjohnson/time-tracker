<img src="assets/mark.svg" width="64" alt="">

# Clockstitch

Track several projects at once on Windows or Mac. Start beside a project name and see how much time you actually worked, even when timers overlap.

[![Desktop CI](https://github.com/clockstitch/clockstitch/actions/workflows/desktop.yml/badge.svg)](https://github.com/clockstitch/clockstitch/actions/workflows/desktop.yml)
[![Windows and macOS](https://img.shields.io/badge/Windows%20%7C%20macOS-454ada)](#download)
[![MIT license](https://img.shields.io/badge/license-MIT-087959)](LICENSE)

[![Four project timers with two running](screenshots/timers.png)](screenshots/README.md)

[Download](#download) · [Highlights](#highlights) · [Tour](#feature-tour) · [Screenshots](screenshots/README.md) · [Release notes](CHANGELOG.md) · [Shortcuts](#keyboard-shortcuts) · [Data and integrations](docs/guide.md) · [FAQ](#faq) · [Development](#development)

## Download

**The first Clockstitch release is in preparation.** [GitHub Releases](https://github.com/clockstitch/clockstitch/releases) will list the installers when they are available.

**Coming from 0.4.0?** Install 0.5.0 manually. Clockstitch starts with a new profile, backup format, connector and update feed. [Move projects and time entries by CSV](docs/guide.md#moving-from-040) before removing the earlier test app.

Choose one file. SQLite, the desktop runtime, backups and the local connector are included. No account or server is required. The screenshots show version 0.5.0 with example data.

| System | Installer | Install |
| --- | --- | --- |
| Windows 10 or 11, x64 or ARM64 | `Clockstitch-Setup.exe` | Run Setup under your Windows account. It selects the architecture. |
| macOS 13 or newer, Apple silicon or Intel | `Clockstitch.dmg` | Open the image, drag the app to Applications and eject the image. Start it from Applications. |

**Test builds** use a self-signed Windows certificate and an ad hoc Mac signature without notarization. Use the official release page and compare the full hash against the matching checksum file before opening. Stop if the hashes differ, your computer reports malware, or an administrator blocks installation.

- **Windows PowerShell** — Run `Get-FileHash .\Clockstitch-Setup.exe -Algorithm SHA256` in the download folder. If [SmartScreen](https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/) only reports an unrecognized app and you trust the verified download, select **More info → Run anyway** if offered.
- **Mac Terminal** — Run `shasum -a 256 Clockstitch.dmg` in the download folder. Attempt to open the installed app. For an unidentified developer warning, follow [Apple’s instructions](https://support.apple.com/en-us/102445) in **System Settings → Privacy & Security → Open Anyway** if you trust the verified file.

Leave platform protections on. There’s no need to install a certificate.

## Highlights

- **One-click timers.** Pin frequent projects. If another timer is running, choose whether to keep both or switch.
- **Two useful totals.** Three projects running from 9 to 10 give one hour elapsed and three project hours.
- **Offline storage.** Changes go straight to local SQLite. Clockstitch verifies backups and saves a safety copy before a restore or CSV import.
- **Fast with a long history.** A [packaged Mac benchmark](TESTING.md#measuring-responsiveness) measured 3.7 ms at the 95th percentile from timer click to updated button with 100,000 entries on version 0.3.0. Results depend on the machine.
- **Optional assistant access.** [Connect one or more assistants](docs/guide.md#connect-an-assistant) and choose what each can do. Allow routine changes, review each request or keep access read-only. [Setup guides](docs/guide.md#connect-an-assistant) include an illustrated [Windows walkthrough](docs/grok-bot-windows.md).

## Feature tour

### 1. Start and switch

Choose **New project**, name it and click **Create project**. Use **Start** beside the project. When another timer is running you can switch, keep tracking both, or cancel.

![Choice to run projects together, switch, or cancel](screenshots/switch.png)

### 2. Track from the mini timer

Click Clockstitch in the Windows system tray or Mac menu bar. Click a project name to edit it. The chevron hides the panel while timers keep running. [See all six mini timer states](screenshots/README.md#mini-tracker).

<img src="screenshots/quick.png" width="404" alt="Compact project list with Start and Stop controls">

### 3. Add or correct hours

Choose **Add time**, select a project and type hours, for example `1.5`. Review the suggested interval. Use **Set start time**, **Change day** or **Add note** only when needed. [See Add time](screenshots/add-time.png).

**Time entries → List** contains your history. Click an entry to edit hours and minutes, or select **Adjust times** for exact timestamps. **Timeline** shows overlaps by project. Select a block to edit it. A numbered block lets you pick between closely spaced entries.

After deleting a finished entry from an active project, choose **Undo** near the top of **Time entries** to restore it. Undo stays available until you dismiss it, the data changes, or you quit Clockstitch.

![Timeline with one row per project](screenshots/day.png)

### 4. Review totals

Open **Reports**. Choose **Day** or **Week**. The arrows move one day or one week. Weeks start on Monday by default. Turn on **Start weeks on Sunday** in Settings to change both Reports and the local connector. Click the range to [pick another week](screenshots/week-picker.png).

![Weekly report with elapsed time and time per project](screenshots/reports.png)

## Keyboard shortcuts

| Action | Windows | macOS |
| --- | --- | --- |
| Toggle a project by visible order | 1–9 | 1–9 |
| Open Timers | Ctrl+1 | ⌘1 |
| Show or hide the mini timer | Ctrl+Shift+T | ⌘⇧T |
| Open Settings | Ctrl+, | ⌘, |
| Close a dialog or hide the mini timer | Esc | Esc |
| Hide the current window | Ctrl+W | ⌘W |
| Zoom in, out or reset | Ctrl+Plus, Ctrl+Minus, Ctrl+0 | ⌘Plus, ⌘Minus, ⌘0 |

Shortcuts apply while Clockstitch has focus. Number keys work on today’s Timers, Timeline and mini timer. They are ignored during text entry or when a dialog is open. Disable them in **Settings → Number shortcuts**.

## FAQ

**Do timers keep running overnight?** Yes. Closing the window, sleeping or quitting preserves a running timer. Use **Stop** or **Stop all** to finish. After a long lock or sleep you can keep the time or review the entries.

**How do I change colors?** Choose **Settings → Appearance → Light, Dark or System**. To change a project icon or color, click its name and expand **Color, icon and pin**.

**Where is my data?** Check **Settings → Local data**. Time entries stay on this computer. Installed builds contact GitHub for updates. CSV exports and backup files include notes. Use **Settings → Backup destination** for [automatic copies to a private OneDrive or Google Drive folder](docs/guide.md#copy-backups-to-onedrive-or-google-drive). See [backup and restore](docs/guide.md#local-backups-and-restore), [CSV format](docs/guide.md#move-projects-and-entries-with-csv) and [security](SECURITY.md).

**Why is my assistant offline?** Keep Clockstitch open. In **Settings → Integrations**, choose **Connect an assistant** or **Add assistant**. If you already have a named connection, choose **Set up** and copy fresh instructions. Older commands without a profile need a named connection. Your assistant must be able to run commands on this computer.

**How do I check my version and update?** Open **Settings** to see **Current version** or choose **Check for updates**. Installed copies check 30 seconds after launch and every six hours while running. Clockstitch downloads and verifies newer releases in the background. You can keep working and see download progress in Settings. When the update is ready, choose [**Restart to update**](screenshots/update.png) below the navigation bar. Clockstitch waits for you to restart and keeps your timers running.

If the update expires, choose **Check for updates** in the banner to get a fresh offer. When automatic installation is blocked, such as after an expired offer, a read-only installation or a failed replacement, **Settings → Current version** shows **Open releases** for a manual download from [GitHub Releases](https://github.com/clockstitch/clockstitch/releases). For manual updates, quit the app and close connector clients first.

**How do I uninstall?** Use Windows Installed apps or move the Mac app to Trash. Local data stays in place.

[Report a bug](https://github.com/clockstitch/clockstitch/issues/new/choose) · [Report a vulnerability privately](SECURITY.md)

## Development

Use Node 24.6 and npm. From a checkout, run

```sh
npm ci --ignore-scripts
npm run runtime
npm run test:all
npm start
```

[Contributing](CONTRIBUTING.md) · [Tests and benchmarks](TESTING.md) · [Build and release](RELEASING.md) · [Changes](CHANGELOG.md) · [MIT license](LICENSE)

**Roadmap.** Priorities are reliable offline tracking, quick entry correction and verified upgrades. Trusted installer signing remains a separate distribution milestone.
