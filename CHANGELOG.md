# Changelog

## 0.5.0

Track several projects at once on Windows or Mac. Clockstitch keeps your time entries and backups on this computer. You can work offline without an account or a separate database installation.

**Upgrading from 0.4.0?** Quit the previous app and install Clockstitch manually under the same account. Leave your data folder in place. For Grok Bot or MCP, copy the new command from **Settings → Integrations**.

### Tracking time

- Move between Timers, Time entries, Projects and Reports from the top of the window. Find your history under **Time entries → List**, or use **Timeline** to see overlapping work.
- Open the mini timer from the system tray or menu bar. Select a project name to edit it. The chevron and Escape hide the panel while your timers continue.
- Click the pencil by a running timer to write a note. Keep your draft when a timer stops elsewhere or a shortcut opens another view.
- Use **Add time** to enter hours, such as `1.5` or `1:30`. Choose the start time, change the day or add a note when needed. Edit existing durations in hours and minutes or adjust exact times.
- Choose an entry when short blocks crowd together on the timeline. Undo a recent deletion while the project is active and the data is unchanged.
- Week arrows move seven days. Click the range to pick a week. Turn on **Settings → Start weeks on Sunday** to change the default Monday start in Reports and local connector summaries.

### Desktop and accessibility

- Choose System, Light or Dark in Settings. The main window and mini timer share one logo and consistent Start and Stop colors.
- Restore window position and size, launch hidden at login when enabled, and review running timers after a long lock or sleep.
- Use clearer keyboard focus, zoom commands, improved contrast and local time formats. The project list adapts to narrow windows.
- The mini timer now loads on first use. Windows Setup offers an optional desktop shortcut and remembers when you remove it.

### Data and updates

- Preview a backup before restoring. Delete individual manual and safety copies with confirmation. Automatic copies follow retention rules.
- Restore and CSV import keep safety copies. Invalid backup contents, incompatible databases and invalid CSV records are rejected before replacement.
- New Windows installations use Local App Data. Existing profiles stay in their original location. Choose **Settings → Open data folder** to find your files. The desktop app still includes SQLite and needs no server.
- Follow installer download progress in Settings. Slow downloads can continue while data is arriving. Future update notices require a signed validity period, and platform-specific installer hashes are verified.
- Local connector requests expire even after sleep. Changes and CSV transfers still require approval. Integration setup lives in **Settings → Integrations**.
