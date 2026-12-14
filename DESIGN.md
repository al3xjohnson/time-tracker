# Clockstitch · Desktop time tracker

**Use the project list as home, the tray for quick changes, and the timeline to review a day.** Each solves a different part of the same job. If only one view ships first, choose the list. A project stays in the same spot after you start it, and starting another project always asks whether to switch or keep both running.

[Archived design export](docs/design/Clockstitch.html) shows earlier concepts and can load external scripts. The installed app runs bundled assets. Its top tabs lead to Timers, Time entries, Projects, Reports and Settings. The three concepts share one sample week. The arrows below the window switch designs. Changes to projects and time entries last until reload.

## Project list

![Five projects with two timers running and three Start buttons](previews/project-list.png)

Click **Start** beside Eudoxus and choose **Run all together** to keep Coverling and Mat Draft running. The clock on each row shows the project's accumulated time today. The smaller line tells you when the current session started. Click **Stop** to finish only that project. **Stop all** asks for confirmation.

Keep the main window predictable. Pin the three projects you use most. Leave notes optional and let the project name open its settings. In the timer view, the number keys **1–9** toggle the corresponding visible rows.

## Quick tray

![Compact Windows tray panel with an active timer count](previews/quick-tray.png)

The Windows tray icon carries the active count. One click opens the short list and another starts or stops a project. Use the chevron to put it away and the Clockstitch icon to reopen it. The tradeoff is space for long names, notes and edits.

Switch **Settings → Desktop preview → macOS**, then open **Timers** in Quick tray or **Mini timer** in Project list. The panel moves under the menu bar. Keep names, order and controls identical on both platforms.

![Mac menu bar with three projects running](previews/mac-menu.png)

## Day view

![One lane per project with live intervals meeting the current time marker](previews/day-view.png)

The striped blocks are running. A vertical line marks the current time. When two blocks line up, both projects were active. Click a block to correct the project, times or note. Use **Add time** for a missed session. A duplicate interval for the same project is rejected.

Open **Time entries → Timeline** to switch from the list to this view. It earns its space during review, while routine starts can stay one click away.

## Reports

![Elapsed time and project totals with the difference explained](previews/report.png)

If three projects run from 9 to 10, show **1 hour elapsed** and **3 project hours**. The first counts time when at least one timer was running. The second adds every project's sessions. Keep both numbers visible and label them explicitly. No automatic allocation or billing rule is assumed.

**Projects** supports creating, renaming, coloring, pinning, archiving and restoring projects. Archiving keeps past time. **Time entries** supports correcting and deleting entries. **Reports** covers the sample day or week. Leave invoicing, team management, background activity capture and automatic app detection out of the first release.

## Grok Bot and local access

![Grok Bot permission preview with a request to stop one timer](previews/grok.png)

The connector screen is a simulation. In **Grok Bot**, switch on **Local MCP server**, try **What’s running?**, then enable **Request timer changes** and try a start or stop. Denying a request leaves all timers unchanged. Approving it changes the sample data shared by all three views.

For the desktop build, keep one local store on each machine and route the window, tray and connector through the same timer operations. No cross-machine sync is assumed. Before committing to the connector design, test the following two paths separately.

1. **Local clients.** Offer an opt-in local MCP server over standard input and output. Start with project names, running timers and daily or weekly totals. Leave session notes and editing history outside the tool set. Expose separate start and stop operations by project ID so repeating a command cannot toggle a timer in the wrong direction. See the [MCP transport guide](https://ts.sdk.modelcontextprotocol.io/server).
2. **Grok Bot.** Its [MCP command transport](https://docs.grok.com/grok-bot/mcp) runs on the bot’s cloud computer. A local path entered there would refer to that computer. The proposed alternative is a small desktop command that calls the same local timer operations. Grok Bot documents [separate approval for commands on your Mac or Windows PC](https://docs.grok.com/grok-bot/approvals-security-and-privacy). Start with **Ask every time**. Verify a read, an approved start, a denied stop and an offline machine on Windows first, then macOS. Results returned to Grok Bot would leave the device. No public endpoint is needed for this proposed test.

If installation through Grok Bot’s custom connector screen is essential, evaluate [Remote HTTPS](https://docs.grok.com/grok-bot/computer-and-apps) as a separate deployment decision. The prototype exposes no server and grants no permissions.

## Product references

| Product | Design idea |
| --- | --- |
| [Toggl Track](https://support.toggl.com/en-us/article/favorites-lmebfy/) | Put frequently repeated work one click away. Use project names as the saved targets. |
| [Clockify for Windows](https://clockify.me/help/apps/windows-desktop-app) | Keep a mini timer nearby. Let people fix individual entries afterward. |
| [OfficeTime](https://officetime.net/help/using-multiple-timers/) | Support concurrent timers. Ask before running multiple timers and keep all controls in one window. |
| [Timery](https://timeryapp.com/) | Make saved timers available on a compact desktop surface. |
| [WorkingHours](https://workinghoursapp.com/help) | Start with a simple project or task and add detail when needed. |
| [Timing](https://timingapp.com/help/time-entries) and [its MCP integration](https://timingapp.com/help/mcp) | Use visual review and explicit access to a local tracker. Keep automatic activity collection out of scope. |

**Original prototype validation.** The offline browser prototype was exercised in Chromium and WebKit on macOS. The desktop surfaces are mockups. Windows, native tray integration, persistence across restarts, sleep recovery and a live Grok Bot connection remain untested.
