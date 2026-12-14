<img src="assets/mark.svg" width="64" alt="">

# Tandem

Track several projects at once on Windows or Mac. Start beside a project name and see how much time you actually worked, even when timers overlap.

[![Latest release](https://img.shields.io/github/v/release/trytandem/tandem?label=Download)](https://github.com/trytandem/tandem/releases/latest)
[![Desktop CI](https://github.com/trytandem/tandem/actions/workflows/desktop.yml/badge.svg)](https://github.com/trytandem/tandem/actions/workflows/desktop.yml)
[![Windows and macOS](https://img.shields.io/badge/Windows%20%7C%20macOS-454ada)](#download)
[![MIT license](https://img.shields.io/badge/license-MIT-087959)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/timers-dark.png">
  <img src="screenshots/timers.png" alt="Four project timers with two running, 3 hours 42 minutes elapsed and 4 hours 3 minutes of project time">
</picture>

[Download](#download) · [Highlights](#highlights) · [Tour](#feature-tour) · [Shortcuts](#keyboard-shortcuts) · [Data and integrations](docs/guide.md) · [FAQ](#faq) · [Development](#development)

## Download

Choose one file. SQLite, the desktop runtime, backups and the local connector are included. No account or server is required. The screenshots show the current source. [Release notes](https://github.com/trytandem/tandem/releases/latest) identify the features in the latest installer.

| System | Installer | Install |
| --- | --- | --- |
| Windows 10 or 11, x64 or ARM64 | [Download Setup](https://github.com/trytandem/tandem/releases/latest/download/Tandem-Setup.exe) · [SHA-256](https://github.com/trytandem/tandem/releases/latest/download/Tandem-Setup.exe.sha256) | Run Setup under your Windows account. It selects the architecture. |
| macOS 13 or newer, Apple silicon or Intel | [Download disk image](https://github.com/trytandem/tandem/releases/latest/download/Tandem.dmg) · [SHA-256](https://github.com/trytandem/tandem/releases/latest/download/Tandem.dmg.sha256) | Open the image, drag Tandem to Applications and eject the image. Start Tandem from Applications. |

**Test builds** use a self-signed Windows certificate and an ad hoc Mac signature without notarization. Use the official release page and compare the full hash against the matching checksum file before opening. Stop if the hashes differ, your computer reports malware, or an administrator blocks installation.

- **Windows PowerShell** — Run `Get-FileHash .\Tandem-Setup.exe -Algorithm SHA256` in the download folder. If [SmartScreen](https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/) only reports an unrecognized app and you trust the verified download, select **More info → Run anyway** if offered.
- **Mac Terminal** — Run `shasum -a 256 Tandem.dmg` in the download folder. Attempt to open the installed app. For an unidentified developer warning, follow [Apple’s instructions](https://support.apple.com/en-us/102445) in **System Settings → Privacy & Security → Open Anyway** if you trust the verified file.

Leave platform protections on. There’s no need to install a certificate.

## Highlights

- **One-click timers.** Pin frequent projects. If another timer is running, choose whether to keep both or switch.
- **Two useful totals.** Three projects running from 9 to 10 give one hour elapsed and three project hours.
- **Offline storage.** Changes go straight to local SQLite. Tandem verifies backups and saves a safety copy before a restore or CSV import.
- **Fast with a long history.** A [packaged Mac benchmark](TESTING.md#measuring-responsiveness) measured 3.7 ms at the 95th percentile from timer click to updated button with 100,000 entries on version 0.3.0. Results depend on the machine.
- **Optional Grok Bot and MCP access.** Read timer totals without sharing notes. Each request to create a project, change a timer or transfer CSV needs approval. [Connect a client](docs/guide.md#connect-grok-bot).

## Feature tour

### 1. Start and switch

Choose **New project**, name it and click **Create project**. Use **Start** beside the project. When another timer is running you can switch, keep tracking both, or cancel.

![Choice to run projects together, switch, or cancel](screenshots/switch.png)

### 2. Track from the mini timer

Click Tandem in the Windows system tray or Mac menu bar. Click a project name to edit it. The chevron hides the panel while timers keep running.

<img src="screenshots/quick.png" width="404" alt="Compact project list with Start and Stop controls">

### 3. Add or correct hours

Choose **Add time**, select a project and type hours, for example `1.5`. Review the suggested interval. Use **Set start time**, **Change day** or **Add note** only when needed. [See Add time](screenshots/add-time.png).

**Time entries → List** contains your history. Click an entry to edit hours and minutes, or select **Adjust times** for exact timestamps. **Timeline** shows overlaps by project. Select a block to edit it. A numbered block lets you pick between closely spaced entries.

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

Shortcuts apply while Tandem has focus. Number keys work on today’s Timers, Timeline and mini timer. They are ignored during text entry or when a dialog is open. Disable them in **Settings → Number shortcuts**.

## FAQ

**Do timers keep running overnight?** Yes. Closing the window, sleeping or quitting preserves a running timer. Use **Stop** or **Stop all** to finish. After a long lock or sleep you can keep the time or review the entries.

**How do I change colors?** Choose **Settings → Appearance → Light, Dark or System**. To change a project icon or color, click its name and expand **Color, icon and pin**.

**Where is my data?** Check **Settings → Local data**. Time entries stay on this computer. Installed builds contact GitHub for updates. CSV exports and backup files include notes. Keep a private copy on another drive. See [backup and restore](docs/guide.md#local-backups-and-restore), [CSV format](docs/guide.md#move-projects-and-entries-with-csv) and [security](SECURITY.md).

**Why is the connector offline?** Open Tandem and enable **Settings → Integrations → Local access**. Run **Test local helper**. Copy fresh instructions or MCP configuration if you moved the app. A client needs local execution on this computer.

**How do I update or uninstall?** Installed builds check after launch and every six hours. Choose **Settings → Check for updates** or use the update badge. Confirm **Install update**, then complete Setup or drag Tandem into Applications and choose **Replace**. For manual updates, quit the app and close connector clients first. Use Windows Installed apps or move the Mac app to Trash to uninstall. Local data stays in place.

[Report a bug](https://github.com/trytandem/tandem/issues/new/choose) · [Report a vulnerability privately](SECURITY.md)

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
