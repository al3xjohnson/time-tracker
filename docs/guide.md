# Data and integrations

[Back to Clockstitch](../README.md) · [Release notes](../CHANGELOG.md) · [Screenshots](../screenshots/README.md)

## Skipping versions

Starting with Clockstitch 0.5.0, you can go straight to the latest release. When a database upgrade is needed, Clockstitch saves and verifies a local **Before update** backup and applies the missing changes in order. Running timers keep their original start times. If the backup fails, check free space and folder permissions and reopen Clockstitch. If an upgrade is interrupted, reopen the app to retry.

Find the copy in [**Settings → Manage backups**](../screenshots/backups.png). It contains the same time data and preferences as a manual backup. Connection credentials stay out of backups. If you restore a backup, reconnect your assistants. Calendar accounts stay connected. Check calendar defaults after restoring. Clockstitch clears defaults and remembered series choices when the restored project number or name no longer matches. Older builds of Clockstitch cannot open a database with a newer schema.

## Review meeting time

This feature is in the development build. Open **Settings → Integrations → Calendars**. The local connector can stay off. No calendar access is requested until you choose a source.

- **Google Calendar** supports multiple accounts. Enable the Google Calendar API in your Google Cloud project, configure the consent screen and create a [Desktop app OAuth client](https://developers.google.com/identity/protocols/oauth2/native-app). Add your account as a test user if the consent screen is in testing. Choose **Connect**, enter the client ID and desktop client secret from the registration, then approve read-only access to your [calendar list](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list) and events in your browser.
- **Outlook** supports personal and work accounts. Use a [Microsoft Entra desktop app registration](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration) supporting your account type. Configure the Mobile and desktop applications platform with the redirect URI `http://localhost` and delegated Microsoft Graph `Calendars.ReadBasic` permission. Choose **Connect**, enter the application client ID and approve the request in your browser. The app requests offline access for refresh. For [shared calendars](https://learn.microsoft.com/en-us/graph/outlook-get-shared-events-calendars), enable delegated `Calendars.Read.Shared` and check **Request read access to shared calendars** when connecting. Availability depends on the calendars your account can access. Your organization may require administrator consent.
- **Import .ics** reads a local UTF-8 calendar or invitation up to 8 MB. Enter your attendee email to filter your own declines on multi-person invitations. Imports skip meetings that started more than 30 days ago. Recurrences expand through the next 366 days. If a local time falls in a daylight-saving gap, the import skips that occurrence. Use a smaller date range for very large calendars. Import an updated invitation to refresh it. **Clear imports** removes file-based suggestions and leaves logged time intact.

Use only a desktop registration you trust. Never enter a personal password, a web server secret or a service account key in Clockstitch. This build does not ship with provider registrations.

### Choose calendars and optional projects

See how [calendar selections and optional defaults](images/calendar-projects.png) appear in [meeting review](images/meeting-review.png).

1. After sign-in, select the calendars to sync and choose **Save calendars**. Only the primary calendar starts checked. Closing the picker before saving leaves the new account paused.
2. Each calendar starts with **No default project**. You can leave it that way, select a project or clear it later. A default only suggests a project during review. It never starts a timer or logs time.
3. Use **Add account** beside either provider for another sign-in. You can reuse an application registration or choose a different one. Each account has its own sign-in, selections and sync status.
4. **Sync now** refreshes that account’s calendar list and selected meetings. New calendars start unchecked. Go to **Manage calendars** to change selections, search a long list or update defaults. Uncheck all calendars to pause automatic sync. Unchecking a calendar clears its cached meetings. Invitations from other calendars stay available.
5. In **Manage calendars**, use **Reconnect** to authorize the same account again. **Disconnect** removes only that account from this device after confirmation. Logged time stays in your history.

An older link marked **Existing connection** continues syncing the original default calendar. Use **Reconnect** to replace the old link and choose calendars. After successful authorization, the old cache clears. Select the calendars and save to resume syncing.

### Reminders and review

Clockstitch reads selected calendars at launch and every five minutes while running, including in the tray. The sync window covers the previous 30 days, today and the next 30 days. Temporary failures, including rate limits, keep the last successful results. Clockstitch drops cached meetings when a calendar disappears from a refreshed list or the provider explicitly reports lost access or a missing calendar. Check the last sync in Integrations before relying on cached times. File imports are local snapshots.

**Reminders** lets you independently enable prompts after meetings and a daily review, initially set to 5 PM local time. The app checks local end times every 15 seconds. A meeting that ended within the last hour can trigger a prompt. Older meetings go straight to the review list. Desktop notification delivery depends on system settings. Select the count beside **Time entries**, the **Review meetings** button or the mini timer shortcut to catch up. Upcoming, canceled, all-day and known declined events stay out of review.

1. In **Time entries → Meeting review**, select a meeting. The list combines calendars and files across dates. Invitations with the same occurrence identifier appear once. The last active project used for a series takes priority over a calendar default. If calendars suggest different projects with no previous choice, choose a project yourself. When there is only one active project, Clockstitch can preselect it.
2. Check that you attended, choose the project and correct the start, minutes and note. The meeting title initially fills the note. An existing entry on the same project blocks overlapping time. Another project requires explicit confirmation.
3. Choose **Bill time** or **Log as non-billable** to create a stopped time entry. Both count toward tracked hours. Billing status is a reporting label. Clockstitch does not issue an invoice or charge anyone. **Remind in 15 min** keeps the meeting pending. **Skip meeting** dismisses that occurrence without adding time.
4. Use **List** to edit the billing label on a classified entry. Reports split the selected period into billable, non-billable and unclassified time when any entries have a label. Unclassified includes older entries and ordinary timers.

Calendar settings, connections, cached invitations and decisions stay on this device outside tracker backups. Clockstitch uses macOS Keychain or Windows DPAPI to protect credentials, account labels, calendar names and IDs, and cached meeting titles and times. If secure storage is locked, unlock it and reopen Clockstitch. Earlier copies of the calendar cache and original .ics files may still contain readable details.

Review the note before logging a meeting. The title is filled in for you and will be readable in your history, backups and CSV exports if you keep it. Logged time, billing labels, notes and opaque meeting identifiers are in tracker backups. CSV includes the optional `Billing` field (`billable`, `non-billable` or blank) and omits meeting identifiers. The development build upgrades the local tracker database on first open. Back up your data before switching builds because older versions cannot open an upgraded database.

## Local backups and restore

Open **Settings → Manage backups**. Clockstitch saves your work immediately in SQLite. It checks for changes at launch, every 30 seconds while running and when you quit. While a timer is active, it also makes an hourly backup. Backups require no account, network or background service. Each computer has its own history.

- **Back up now** saves a separate, verified SQLite file even while timers are running. It includes projects, archived projects, pinned choices, time entries, notes, and the settings for seconds, week start and number shortcuts.
- **Open folder** opens the `Backups` folder beside the local database. Clockstitch keeps the 10 newest automatic files plus the latest one from each of the most recent 30 days with backups. Manual, **Before update**, **Before import** and **Before restore** copies stay until you confirm deletion. Automatic copies are managed by retention.
- **Restore** previews a saved file. **Restore from file** opens a copy you moved elsewhere, including a backup from your other computer. Restoring replaces the local history. It does not merge two histories.

Check the date, project and time entry counts, and running timers before choosing **Restore backup**. A timer that was running in the backup ends at the backup time by default. Choose **Keep running** only if you want all the elapsed time since then counted. Restoring turns off local connector access. You can enable it again in **Settings → Integrations**.

Clockstitch verifies the backup again and saves a **Before restore** copy of your current work before making changes. If either check fails, it leaves your current records alone. To undo a restore, select the corresponding **Before restore** copy and review it. If the live database is unreadable and SQLite reports corruption at startup, choose **Choose a backup…**. After confirmation Clockstitch puts the damaged files in a separate `Recovery-` folder in the data directory and starts from the selected backup.

**Protect against drive failure.** The automatic files share the drive with the database. Use **Back up now → Open folder** and copy the new manual `.sqlite` file to a separate private drive periodically. The files include notes and have no separate encryption. Only restore files you trust.

### Copy backups to OneDrive or Google Drive

1. Set up your sync app and create a private folder on this computer. Use a separate folder for each computer. Backup files include notes and have no separate encryption.
2. In **Settings → Backup destination → Choose folder**, select that folder. Review the path and cleanup choice, then select **Save copies**. Clockstitch makes a manual backup immediately and copies new verified snapshots there. Earlier backups stay local.
3. Check **Last copied to folder** in Settings. This confirms a local file copy. Check OneDrive or Google Drive for upload progress. If the folder is unavailable, Clockstitch keeps working locally and retries on its regular checks while the source files are retained.
4. To recover data, use **Settings → Manage backups → Restore from file**. The picker starts in the selected folder. Make the file available offline if needed. Check the preview before restoring.

Recommended cleanup keeps the five newest automatic copies and the last copy from each of seven previous active days, up to 12 per configuration. Only verified automatic copies tracked by this computer are eligible. Manual, before-import and before-restore copies stay until you remove them. With cleanup off, copies accumulate. **Stop copying** or switching to another folder ends retries and cleanup for the previous folder without deleting its files. The live database and local backup schedule stay on this computer.

[Backup list](../screenshots/backups.png) · [Restore preview](../screenshots/restore.png)

## Move projects and entries with CSV

**Settings → Export CSV** saves all projects, including archived and empty ones, and their time entries. It includes notes. Running timers export through the time of export. Exports preserve instant stops and timers started in the same millisecond as the export. Keep the `Running` column to import zero-length snapshots. Manually added entries need a positive duration. The file uses UTF-8, quoted fields and UTC timestamps. Protect it like a backup.

**Settings → Import CSV** lets you pick a file up to 64 MB and review counts before merging. Clockstitch matches projects by name, preserves existing settings, skips duplicate entries and imports sessions as stopped. It rejects invalid dates, future entries, conflicts within a project and duplicate entries with different billing labels. A failed import leaves the history intact. To undo a merge, open **Manage backups** and restore the **Before import** copy. Use a full backup to move preferences and active timers.

For a project list, use only the `Project` column. For time entries include both `Start` and `End` in ISO 8601 with a time zone. Blank dates and notes add a project without any time. Optional columns are `Note`, `Color` (0–6), `Icon` (0–7), `Pinned`, `Archived` and `Running` (flags use 0 or 1). Example file

```csv
Project,Start,End,Note
Planning,2026-01-08T09:00:00-06:00,2026-01-08T09:30:00-06:00,Review
Research,,,
```

## Connect an assistant

Keep Clockstitch open on the computer where your assistant runs. Access stays off until you confirm a named connection. Your assistant may send command results to its service.

### Guided setup

1. Open **Settings → Integrations** and choose [**Connect an assistant**](../screenshots/integrations-off.png). Use **Add assistant** for a second connection. You can cancel without granting access.
2. Choose the assistant or **Other assistant**, check the name and review its permissions. The default is **Ask every time**. Choose **Connect assistant** to confirm. If you select **Allow routine changes**, confirm with **Connect and allow routine changes**.
3. Follow the instructions shown for your app. See the [Grok Bot walkthrough for Windows](grok-bot-windows.md). For another assistant that can run commands on this computer, paste **Copy setup instructions** into a private chat. For a local MCP client, use the [installation options below](#connect-a-local-mcp-client).
4. Look for **Connected this session** beside its name. This means Clockstitch received a request since launch. If you see no result, keep Clockstitch open and check the assistant’s local execution permissions.

Keep the setup for each connection private. Its profile selects a credential stored on this computer. Anyone who runs the copied command as you can use that connection’s permissions. If you move the app, choose **Set up** next to the assistant and copy fresh instructions. If you see a warning about an old connection code, remove `--connection` and its value or the `CLOCKSTITCH_CONNECTION` environment variable from your assistant’s setup and use the fresh instructions.

[Setup](../screenshots/assistant-setup.png) · [Multiple assistants](../screenshots/connector.png) · [Recent activity](../screenshots/assistant-activity.png)

### Choose what each assistant can do

| Permission | What happens |
| --- | --- |
| Read only | The assistant can list active projects, check running timers and read totals. |
| Ask every time | Clockstitch asks you to approve each change within 45 seconds. |
| Allow routine changes | The assistant can add completed time, start and stop timers and create stopped projects automatically. Clockstitch asks before overlaps, edits, deletions and CSV transfers. |

Try “Add two hours to Studio for yesterday.” Clockstitch finds a free interval for that project, using the same rules as **Add time**. It asks before counting time that overlaps another project. Two entries on the same project cannot overlap. Your assistant may also ask for its own permissions.

**Recent activity** shows the last 30 project and time changes from local clients. Use **Undo** for an automatic change while the affected records are still unchanged. Undoing a start removes the running session. Undoing a stop counts all time since the stop. If that would count time for two projects at once, Clockstitch asks you to confirm. Undo is unavailable if the same project has a later entry or a timer started since the stop is still running. A new project must be empty to undo its creation.

**Disconnect** revokes one connection. If you have several, **Disconnect all assistants** revokes them together. Disconnecting the last assistant turns local access off. Your projects and time entries stay in place.

If an assistant retries an add-time request with the same ID on the same connection, Clockstitch prevents a duplicate even after you undo it or it leaves Recent activity. Restoring a backup clears local activity and the record of previous requests.

**Having trouble?** Open **Set up** beside the assistant, expand **Can’t connect?** or **Local commands and permissions**, then choose **Test local helper**. This checks the connection on your computer without reading project data. Your assistant still needs to send its own request to show **Connected this session**.

**Upgrading an older setup?** Existing named assistants keep their permissions. If your old command has no profile, connect the app by name and replace the old instructions or MCP configuration. You can’t use an unnamed connection to read or change data.

## Connect a local MCP client

For [Codex](https://learn.chatgpt.com/docs/extend/mcp), [Claude Code](https://code.claude.com/docs/en/mcp) and [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/), choose the corresponding assistant and **Copy install command**. Run it in PowerShell on Windows or Terminal on Mac with the matching CLI installed. It registers a separate local server in the user's configuration. Keep the command private. Restart the client and ask it to check your Clockstitch timers.

For other local clients, choose **Other assistant**, then **Set up → Advanced setup with MCP → Copy MCP config**. Add the `clockstitch` server to the client’s existing `mcpServers` object, keeping other servers. For separate fields, use the exact command, arguments and environment from the configuration, including `CLOCKSTITCH_PROFILE`. If the server name is already taken, use a different server name in the client. Restart the client and call `running_timers`. The client must support local stdio servers on the same computer. Clockstitch has no remote endpoint.

| MCP tool | Helper arguments | What it returns |
| --- | --- | --- |
| Helper only | `ping` | Confirms the named profile works without reading data or marking the assistant connected. |
| Helper only | `check` | Current access, today, yesterday and local time zone. Excludes project and timer data. |
| `list_projects` | `projects` | Active project names, IDs and timer status |
| `running_timers` | `status` | Running projects and UTC start times |
| `time_report` with `period` set to `today` or `week` | `report today` or `report week` | Local period, elapsed milliseconds, project milliseconds and per-project totals. Weeks start on Monday unless **Start weeks on Sunday** is enabled in Settings. |
| `create_project` with `name` | `create "Project name"` | New project ID and stopped status |
| `add_time` with `projectId`, `date`, `minutes`, `requestId` | `add ID YYYY-MM-DD MINUTES REQUEST_ID` | Chosen UTC start, end, project ID and entry ID. Use whole minutes and a new alphanumeric request ID per addition. Reuse it on retries to prevent duplicates. |
| `edit_time` with `entryId` and `minutes` | `edit ENTRY_ID MINUTES` | After approval, changes a completed entry’s duration. Keeps its start and note. |
| `delete_time` with `entryId` | `delete ENTRY_ID` | After approval, removes the completed entry and its note. |
| `export_csv` | `export` | Counts after you choose a destination or a cancellation result |
| `import_csv` | `import` | Counts after local review or a cancellation result |
| `start_timer` with numeric `projectId` | `start ID` | Result of the start or an unchanged status |
| `stop_timer` with numeric `projectId` | `stop ID` | Result of the stop or an unchanged status |

**Copy test command** gives a shell command for macOS or PowerShell on Windows. Replace the final `status` with the appropriate helper arguments. The MCP server and the command use the same local service. No client can choose the overlap policy on your behalf. Approval is single-use and expires after 45 seconds. Requests are canceled on disconnect, rejection, revocation or a conflicting local change.

## Storage and access

Each computer has its own SQLite database. Only backup copies can be synced through a folder. Live timers and edits do not sync between computers. The system's local time zone determines day boundaries. Choose **Settings → Open data folder** to see the folder used by this installation.

- Windows uses `%LOCALAPPDATA%\Clockstitch Time Tracker\clockstitch.sqlite`.
- macOS uses `~/Library/Application Support/Clockstitch Time Tracker/clockstitch.sqlite`.

Keep the data directory private. The app uses the permissions of your OS account. The local helper starts accepting requests only after you confirm a connection. Each request needs a valid profile to read project names, timers and totals or request changes. The helper omits notes and offers no backup or restore commands. Other programs running as you may already have direct access to your files. The helper communicates through a per-launch local socket or named pipe.
