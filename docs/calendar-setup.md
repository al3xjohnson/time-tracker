# Register Clockstitch for calendar sign-in

This one-time setup is for the people building Clockstitch. Users of a configured build can [sign in through their browser](guide.md#review-meeting-time). For a Mac preview, configure either provider first. Windows uses the same Microsoft registration and a separate Google desktop client.

| Google Calendar | Outlook |
| --- | --- |
| ![Sign in with Google](images/connect-google.png) | ![Sign in with Microsoft](images/connect-outlook.png) |

## Microsoft Outlook

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), choose **Entra ID → App registrations → New registration**. Use a directory where you can register applications.
2. Name it **Clockstitch**. For personal Outlook and work or school accounts, select **Any Entra ID tenant + personal Microsoft accounts**. Register the app.
3. Open **Authentication → Add a platform → Mobile and desktop applications**. Add the custom redirect URI `http://localhost`. Save it without a fixed port. Clockstitch opens the system browser and listens on a temporary local port.
4. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, add `Calendars.ReadBasic`. For shared calendar support, also add `Calendars.Read.Shared`. Clockstitch requests that scope only when selected and uses `offline_access` to refresh the connection. No application permissions, write access or client secret are needed.
5. From **Overview**, copy **Application (client) ID** into `CLOCKSTITCH_OUTLOOK_CLIENT_ID`. Leave the directory and object IDs in Entra.

See Microsoft’s [app registration](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app), [desktop redirects](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-configuration), [calendar permissions](https://learn.microsoft.com/en-us/graph/api/user-list-calendars) and [shared calendars](https://learn.microsoft.com/en-us/graph/outlook-get-shared-events-calendars). Some organizations require admin approval. Check [publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview) before offering sign-in to other organizations.

## Google Calendar

1. Create or select a test project in [Google Cloud](https://console.cloud.google.com/projectcreate). In that project, [enable Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
2. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). Under **Branding**, choose **Get started** if prompted. Enter **Clockstitch**, a support email and a developer contact. Choose **External** for users outside your organization. Under **Audience → Test users**, add the Google accounts you will use to test.
3. Under **Data Access → Add or remove scopes**, select the two [read-only Calendar scopes](https://developers.google.com/workspace/calendar/api/auth) and save.
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly` lists subscribed calendars.
   - `https://www.googleapis.com/auth/calendar.events.readonly` reads events.
4. Under [Clients](https://console.cloud.google.com/auth/clients), choose **Create client → Desktop app**. Name the first client **Clockstitch macOS**. Copy the full ID ending in `.apps.googleusercontent.com` into `CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID`. Repeat for **Clockstitch Windows** and `CLOCKSTITCH_GOOGLE_WINDOWS_CLIENT_ID`. Both use the [desktop loopback flow with PKCE](https://developers.google.com/identity/protocols/oauth2/native-app). Google manages desktop redirects.
5. Keep downloaded JSON and secrets private. Built-in sign-in uses the public desktop ID alone. If a custom desktop registration needs its issued secret, use **Advanced** for that account.

Google’s [Testing mode](https://developers.google.com/identity/protocols/oauth2#expiration) limits refresh tokens for these scopes to seven days. For public distribution, use a [separate production project](https://developers.google.com/identity/protocols/oauth2/policies), configure the verified domain, home page, privacy policy and terms, and complete the [consent and verification process](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) for the requested scopes.

## Enable the buttons

For a local build, put the public IDs after the equals signs in `.env.local` at the repository root. Leave unused values blank. This file is ignored by Git. Environment variables with these names take priority.

```dotenv
CLOCKSTITCH_OUTLOOK_CLIENT_ID=
CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID=
CLOCKSTITCH_GOOGLE_WINDOWS_CLIENT_ID=
```

Quit the development app completely and rebuild. To try it on a Mac without changing your normal tracker, use the following command from the configured checkout after [development setup](../README.md#development).

```sh
CLOCKSTITCH_DATA_DIR="$HOME/Library/Application Support/Clockstitch Outlook Preview" npm start
```

For distributed builds, set the same three names under **GitHub repository → Settings → Secrets and variables → Actions → Variables**. The installer build reads these IDs at build time. Changing a value takes effect on the next build. Only use public desktop IDs here. Never commit live credentials, paste a secret into these variables or share tokens and sign-in codes in issue reports.

## Check live access

Open **Settings → Integrations**. Choose **Connect**, then **Sign in with Google** or **Sign in with Microsoft**. Verify the app name and requested access in the system browser. Approve with a test account, select one calendar and save. Check a recent test meeting in **Time entries → Meeting review**. Restart, choose **Sync now** and confirm it still works. Check the other provider separately. Disconnect the test accounts when finished and remove their grants at the providers if needed.

If a button is missing, check the variable for the target OS and rebuild. If Microsoft reports a redirect mismatch, check the desktop platform and loopback URI. For Google access errors, check the selected project, test user, enabled API and both scopes. An existing account keeps using its original registration for refresh and reconnect. To switch registrations, disconnect and add the account again. This clears its cached meetings and selections while keeping logged time.
