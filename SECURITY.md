# Clockstitch security

## Report a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/clockstitch/clockstitch/security/advisories/new). Include your version, platform, expected behavior, steps using sample data and the impact. Never attach a real database, export, connector descriptor, token or signing key. Report ordinary bugs through [Issues](https://github.com/clockstitch/clockstitch/issues). Security fixes target the current release line.

## Local data

Clockstitch stores projects, entries and notes in SQLite under your operating system account. See **Settings → Local data**. SQLite files, backups and CSV files contain readable data. Use account permissions and disk encryption where appropriate. Keep live databases out of shared and synchronized folders. Backups share the local drive by default. If you enable extra copies, choose a private folder. Your sync provider controls remote access, upload and deletion. The destination and retry information stay in the local profile and are excluded from backups.

Backups are checked for structure, SQLite integrity, foreign keys, supported versions, logical constraints and a SHA-256 checksum. A checksum detects damage. Someone who can rewrite a file can also recompute it. Only restore files you trust. Restore disables connector permissions.

## Calendar access

Google Calendar and Outlook connections are optional. Sign-in opens the system browser with PKCE and a single-use state value. A temporary HTTP listener bound to IPv4 loopback accepts the redirect during sign-in. The main process stores each account’s refresh credentials and app registration together using Electron safeStorage. New credentials are bound to the local account ID. The app rejects sign-in if it cannot store credentials securely. Tokens stay in the main process. Calendar selections use local IDs checked against the account’s calendar list. Requests use fixed provider endpoints and reject redirects and pagination to a different origin or path.

Read-only provider consent can cover more calendars than the user selects. Clockstitch retrieves the calendar list first and requests meetings only for enabled calendars. Google uses read-only calendar list and event scopes. Outlook uses basic calendar read access by default and requests shared calendar read access only when selected. The calendar cache in `calendar.sqlite` contains readable account labels, calendar names and IDs, meeting titles and times, hashed meeting identifiers, project selections and reminder settings. It stays outside tracker backups. Desktop notifications omit meeting titles. The main window can display meeting details. The mini timer receives a pending count.

**Disconnect** deletes the selected account’s local credentials, calendar list, defaults and cached events. Other accounts stay connected. To revoke the provider grant, remove the app in your Google or Microsoft account. Calendar decisions and project suggestions use hashed identifiers and stay on this device. Logged time and notes remain in the tracker. Restoring a tracker backup does not change calendar connections.

## Local access

Local access starts off. While enabled, a random named pipe on Windows or Unix-domain socket on macOS accepts one small request per connection. A per-launch random 32-byte token is stored with the endpoint in the local profile. The helper validates endpoint format. POSIX files use owner-only permissions. The local connector uses no TCP listener.

Local clients may read project names, running timers and totals. Time entry notes are excluded from tool responses. Change requests need a second setting and a fresh in-app approval within 45 seconds. Disconnects, revocation, expiry or intervening edits invalidate approval. CSV transfers require a local file choice. Exports include notes. Imports and restores use a preview and safety backup. A client cannot choose a file path, edit past entries or restore a backup.

Treat other programs running as your OS user as trusted. They can potentially read local files directly. A connected bot may transmit returned information to its service. Review local commands before allowing them.

## Runtime and updates

The renderer uses sandboxing, context isolation, an asset allowlist and a restricted preload bridge. The main process checks sender window, frame and URL. Installed builds enforce ASAR integrity and disable Node options from the environment. The packaged helper still needs Electron’s Node mode and lives outside the archive. The installed-app test harness uses inspector arguments. These are remaining hardening limits. Keep the application directory private. Diagnostic logs stay local and contain process failures, not entry content.

Installed builds check GitHub Releases over HTTPS. No tracker data is included. An Ed25519 signature binds version and platform-specific SHA-256 hashes. Every release also requires a signed validity interval. A verified manifest for the installed version or an older one can still report that no update is available after expiry. Newer offers must be unexpired at the time of the check and through download verification. Clients reject downgrades, verify the streamed installer and require confirmation. The current test signatures do not provide operating-system publisher trust. See [installation](README.md#download) and the [release process](RELEASING.md).
