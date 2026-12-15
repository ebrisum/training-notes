# Calendar, session maps and Settings

The supplied calendar diagram describes an app-owned schedule and dedicated calendar connectors. It informed the Google-first adapter and explicit review workflow. The two prototype projects informed screen layout and interactions. Their demo data, package manifests, server and placeholder settings are excluded from Training Notes.

## Calendar

The Calendar tab shows journal entries, planned workouts, custom calendar sessions and reviewed imported dates. **Synchronize calendars** supports a local editable ICS/CSV preview, named imported plans and ICS sharing. Imported plans can be renamed, hidden, shown or deleted. Hiding affects the Calendar and file export only; it does not stop consented Google sync or delete external copies. Old snapshots remain schema version 1: optional plan records default to visible named batches, without rewriting old entries on read.

Custom and imported sessions can be edited or deleted locally with a snapshot revision check. An editor changes the title, day or timed interval, sport, effort, pace, heart-rate/power targets, duration, distance, goal and labels. All workout markers are optional; absence stays unknown and zero power remains distinct. Markers are athlete-authored calendar hints, not completed measurements, automated advice, executable rules or substituted training blocks. CalendarItem exposes optional typed metadata for the session agenda and future consumers. Structured training prescriptions and completed Journal records keep their own editors. Training plan entries retain their prescribed blocks when Google changes a time. Confirmed rule changes continue to operate on the local plan.

CSV requires a header and stable `uid` per event. Use `uid,title,date` for all-day entries, or `uid,title,start,end,timeZone` for timed entries. Optional columns are `sport,effort,paceSecondsPerKm,heartRateBpm,powerWatts,durationSeconds,distanceMeters,goal,labels`; CSV labels use `|` between values. The editor displays minutes and km and accepts pace in seconds/km or minutes:seconds/km. No sport or physiological target is inferred from a title by the calendar importer.

ICS accepts a single VCALENDAR, one-day all-day or timed events, UTC/numeric offsets/IANA TZID, minute or second times, PUBLISH/REQUEST methods, and positive hour/minute/second DURATION instead of DTEND. All-day P1D and omitted all-day DTEND mean a single day. Reminders and embedded VTIMEZONE definitions are ignored; the preview explicitly states that named IANA zones use device timezone rules and all times must be reviewed. No invitations, replies, alarm actions or linked resources execute. Unknown custom timezone IDs, recurrence, multi-day all-day events, timed day durations without an explicit end, cancellation/reply methods and ambiguous or nonexistent local DST times remain unsupported. An explicit UTC offset resolves DST ambiguity. File sizes are limited to 1 MiB and 500 events. Import identities survive export/reimport; typed markers round-trip in X-TRAINING-NOTES-METADATA.

ICS sharing lets the athlete choose a validated single filename in the cache directory (no paths or traversal). The export includes only visible entries and is a static copy, not a live Webcal subscription. Import previews and session management lists use pages of twenty entries to bound presentation work. New custom calendar entries remain under the same separate import-sharing consent; Google receives only titles and timing, never workout markers or labels.

Google is an optional two-way scheduling connector with explicit sharing and manual sync. Imported titles and times stay local unless import sharing is enabled separately. Changes and deletions from Google are reviewed as described in the setup checklist. Batch removal may delete a Google copy only when Google’s full version tag still matches the app’s original write. A changed copy is retained. [Google Calendar setup checklist](GOOGLE_CALENDAR_SETUP.md)

## Session maps

Open a saved recorded or imported outdoor workout and select **Open session map**. The offline view uses the saved observations, preserves track gaps and supports pan, zoom, fit and timeline selection. **Show streets** requests OpenFreeMap vector tiles for the viewed area. The original GPX remains on this device. If streets are unavailable, the offline route remains usable. Indoor sessions without GPS have no route to draw. [MapLibre Expo setup](https://maplibre.org/maplibre-react-native/docs/setup/expo/) · [OpenFreeMap](https://openfreemap.org/quick_start/)

The app continues to support reviewed declarative recipe imports and the existing local MCP workflow. The map reader and rendering components stay separate from those tools. New remote MCP tools and AI-staged map layouts remain a separate integration.

## Settings

Settings uses the searchable row layout from the design. **Data & Privacy** explains local storage and opens operating-system permissions. **Connections** groups actual Bluetooth devices, the Google setup entry point and export tools. **Training tools** retains metrics, personal dashboards, rules, recipes and workouts. **About** displays the app version and current preferences context. Future profiles, theme/unit controls, cloud backup and privacy-zone enforcement are separate features.
