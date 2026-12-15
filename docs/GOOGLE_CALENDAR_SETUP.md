# Google Calendar setup checklist

Training Notes uses Google’s on-device authorization and the `calendar.app.created` scope. This scope permits creating a dedicated calendar and working with events on calendars created through the app. Journal entries, routes, notes and sensor data stay on your device. [Google Calendar scope reference](https://developers.google.com/workspace/calendar/api/auth)

## Register the Android preview

1. In Google Cloud, create or select a project you own for Training Notes. Enable **Google Calendar API** in **APIs & Services → Library**. [Calendar API library entry](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
2. In **Google Auth Platform**, complete **Branding**. For a personal trial, set the **Audience** to **External**, leave the app in testing and add the Google account you will use under **Test users**. Add `https://www.googleapis.com/auth/calendar.app.created` under **Data Access**. [Google OAuth setup](https://developers.google.com/workspace/marketplace/configure-oauth-consent-screen)
3. In **Clients**, create an OAuth client of application type **Android**. Enter package name `app.trainingnotes.foundation`. For the EAS preview signed with the existing Training Notes key, enter SHA‑1 `34:B2:5F:82:5B:1F:BD:F8:ED:0C:4B:F2:32:8B:6A:E2:1F:F2:5C:F2`. This is a public certificate fingerprint extracted from the prior signed preview. For a build signed with a different key, use that build’s fingerprint. [Create Android client credentials](https://developers.google.com/workspace/guides/create-credentials#android) · [Find a certificate fingerprint](https://developers.google.com/android/guides/client-auth)
   Name the client **Training Notes Android**. Leave **Use this client for an AI-powered agent** unchecked. Calendar sync makes user-initiated Calendar API requests. If a separate integration calls Google's MCP tools later, it uses its own OAuth client. [Google OAuth client types](https://support.google.com/cloud/answer/15549257?hl=en)
4. Open the signed app and go to **Calendar → Synchronize calendars → Connect Google Calendar**. Select the test account and grant access. Enable sharing, then tap **Sync now** to create the dedicated **Training Notes** calendar and publish future planned workout titles and times. Import sharing is a separate choice.
5. Move a future published workout in Google Calendar and tap **Sync now** again. Confirm its date/time in Training Notes. To test conflict review, edit the workout in both places before syncing. Deleting it from Google should also open a review. Keeping a Google deletion stops publishing that event while retaining the local workout.

Keep passwords, OAuth client secrets and signing keys out of source files and chat. Android uses the registered package and signing certificate. The preview uses on-device Google authorization and needs no web client secret or server callback.

## If Android sign-in reports a registration error

Create the Android client in step 3 if it is missing. Confirm that the installed APK matches the registered package and SHA‑1, and that the selected Google account is listed as a test user. Retry on the signed Training Notes app after saving the setup. [Google Sign-In status codes](https://developers.google.com/android/reference/com/google/android/gms/common/api/CommonStatusCodes)

## iOS registration

Create an **iOS** OAuth client for `app.trainingnotes.foundation` in the same Cloud project. Set `EXPO_PUBLIC_GOOGLE_CALENDAR_IOS_CLIENT_ID` to the public iOS client ID before building. The Expo config derives the callback scheme from that ID. Then build and sign an iOS binary with that configuration. [Expo Google Sign-In configuration](https://react-native-google-signin.github.io/docs/setting-up/expo)

## Connection behavior

- Sync runs on demand. Turning off sharing or disconnecting stops future sync. Existing Google events are retained. Reconnecting the same account reuses the known dedicated calendar.
- Only mapped events in the dedicated calendar are reconciled. Events independently created in Google are left alone. Recurring and multi-day external events are outside this initial connector.
- A normal external move can update the local schedule. Concurrent changes, title changes and deleted external events require review. The local workout prescription is preserved on a move.
- Outlook and Apple Webcal are future connectors. You can use the static **Share ICS file** action with calendar apps that import ICS.

## If Google sign-in succeeds but Calendar permission is missing

Check Data Access in the same Google Cloud project as the Android OAuth client and add the scope `https://www.googleapis.com/auth/calendar.app.created`. Sign in with an eligible test account. If Google shows permissions individually, select the Calendar permission before continuing. Training Notes can request this same scope separately when Google returns a profile without Calendar access.

If the older app keeps returning to sign-in without a consent screen, check [Google Account connections](https://myaccount.google.com/connections) for Training Notes. If a link exists, removing it and reconnecting from the app can start consent again. Google Account consent is independent of the local Journal.
