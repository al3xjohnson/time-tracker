# Clockstitch in dark mode

[Back to Clockstitch](../README.md) · [Release notes](../CHANGELOG.md) · [Design](../DESIGN.md)

[Main pages](#main-pages) · [Integrations](#integrations) · [Mini timer](#mini-tracker) · [Tracking](#tracking) · [Time entries](#time-entries) · [Data and access](#data-and-access)

Explore 43 screenshots of the desktop app, including six views of the mini timer. Select any image to see it at full size.

The gallery uses sample projects and a fixed clock. The sample update banner shows the background download feature in development. See the [latest release](https://github.com/clockstitch/clockstitch/releases/latest) for what’s available to download.

## Main pages

### Timers

[![Timers](timers.png)](timers.png)

### Restart to update

[![Sample update banner below the navigation bar](update.png)](update.png)

### Time entries · List

[![Time entries · List](time-entries.png)](time-entries.png)

### Time entries · Timeline

[![Time entries · Timeline](day.png)](day.png)

### Projects · Active

[![Projects · Active](projects.png)](projects.png)

### Projects · Archived

[![Projects · Archived](archived.png)](archived.png)

### Reports · Day

[![Reports · Day](reports-day.png)](reports-day.png)

### Reports · Week

[![Reports · Week](reports.png)](reports.png)

### Settings

[![Settings](settings.png)](settings.png)

### What’s new

[![Release highlights and setup shortcuts](whats-new.png)](whats-new.png)

### Release history

Development builds show pending highlights under **Unreleased**. The release workflow replaces that label with the version people install.

[![Browse highlights by version](release-history.png)](release-history.png)

### Local backups

[![Local backups](backups.png)](backups.png)

## Integrations

These screens show [guided setup](../docs/guide.md#guided-setup), individual assistant permissions and recent activity. For the controls in your installation, see [Connect an assistant](../docs/guide.md#connect-an-assistant).

[![Choose an assistant](assistant-choose.png)](assistant-choose.png)

[![Connect Grok Bot](assistant-grok.png)](assistant-grok.png)

[![Save a private skill](assistant-skill.png)](assistant-skill.png)

[![Copy setup instructions](assistant-setup.png)](assistant-setup.png)

[![Manage assistants](connector.png)](connector.png)

[![Review assistant activity](assistant-activity.png)](assistant-activity.png)

## Mini tracker

### Two running timers

<a href="quick.png"><img src="quick.png" width="404" alt="Two running timers"></a>

### Starting another project

<a href="quick-warning.png"><img src="quick-warning.png" width="404" alt="Starting another project"></a>

### Stopping all timers

<a href="quick-stop.png"><img src="quick-stop.png" width="404" alt="Stopping all timers"></a>

### One running timer

<a href="quick-single.png"><img src="quick-single.png" width="404" alt="One running timer"></a>

### No timers running

<a href="quick-idle.png"><img src="quick-idle.png" width="404" alt="No timers running"></a>

### First launch

<a href="quick-empty.png"><img src="quick-empty.png" width="404" alt="First launch"></a>

## Tracking

### First project

[![First project](welcome.png)](welcome.png)

### Timers · Small window

[![Timers · Small window](narrow.png)](narrow.png)

### Overlap warning

[![Overlap warning](switch.png)](switch.png)

### Stop all timers

[![Stop all timers](stop-all.png)](stop-all.png)

### New project

[![New project](new-project.png)](new-project.png)

### Edit project

[![Edit project](edit-project.png)](edit-project.png)

### Project billing and rounding

[![Studio bills $100 an hour and rounds each entry up to 30 minutes](project-billing.png)](project-billing.png)

### Monthly hour budget

[![Studio flags charges over 20 billable hours a month for review](project-budget.png)](project-budget.png)

## Time entries

### Add time · Hours and minutes

[![Add time · Hours and minutes](add-time.png)](add-time.png)

### Add time · Date, start and note

[![Add time · Date, start and note](retroactive.png)](retroactive.png)

### Edit a running timer

[![Edit a running timer](running.png)](running.png)

### Adjust duration

[![Adjust duration](edit-time.png)](edit-time.png)

### Adjust start and end

[![Adjust start and end](adjust-time.png)](adjust-time.png)

### Delete an entry

[![Delete an entry](delete-time.png)](delete-time.png)

### Choose an entry from a grouped timeline block

[![Choose a time entry dialog listing three sessions in a single timeline block](grouped.png)](grouped.png)

### Choose a week

[![Choose a week](week-picker.png)](week-picker.png)

## Data and access

### Integrations · Connect an assistant

[![Integrations · Connect an assistant](integrations-off.png)](integrations-off.png)

### Approve a project request

[![Approve a project request](permission.png)](permission.png)

### CSV import format

[![CSV import format](csv.png)](csv.png)

### Restore a backup

[![Restore a backup](restore.png)](restore.png)

### Resume timers from a backup

[![Resume timers from a backup](restore-running.png)](restore-running.png)

## Refresh the gallery

Follow the [development setup](../README.md#development), then run `npm run screenshots` from the repository root. The script opens an isolated Electron window and writes PNGs to this folder. Review the changed images and update the gallery links and count if you add or remove a view. The [visual test baselines](../TESTING.md#visual-changes) are separate.
