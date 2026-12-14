# Clockstitch in dark mode

[Back to Clockstitch](../README.md) · [Release notes](../CHANGELOG.md) · [Design](../DESIGN.md)

[Main pages](#main-pages) · [Mini tracker](#mini-tracker) · [Tracking](#tracking) · [Time entries](#time-entries) · [Data and access](#data-and-access)

These 36 captures use the desktop renderer with example projects and a fixed clock. Review the full pages, the small window and six mini timer states. Settings, approvals, updates and backups illustrate local test data. Select an image to see it at full size.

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

### Local backups

[![Local backups](backups.png)](backups.png)

### Integrations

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

## Time entries

### Add time · Hours

[![Add time · Hours](add-time.png)](add-time.png)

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

### Choose an overlapping timeline block

[![Choose an overlapping timeline block](grouped.png)](grouped.png)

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

After [setting up the development environment](../RELEASING.md), run `npm run screenshots` from the repository root and review the PNG changes. The script opens an isolated Electron window and uses sample data. It leaves the separate local and CI [visual test references](../TESTING.md) untouched.
