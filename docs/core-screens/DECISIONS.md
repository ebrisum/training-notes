# Core screens — decisions

Choices made while implementing SPEC.md where the spec left room. Each picks the simplest option that fits.

## Step 1 — theme, navigation, shared components

- **Theme keys.** tokens.json is identical to docs/dashboard-designer/tokens.json, which already lives in `src/design-system/designerTokenValues.ts`. Rather than renaming the palette across every screen, the existing palette keys (`paper`, `forest`, `secondaryText`, …) are now aliases of the token values, and new keys (`ink`, `inkMid`, `muted`, `line`, `accentSurface`, `quiet`) were added. No component carries its own hex value.
- **Dark mode.** tokens.json defines a light theme only. The dark palette keeps the designer's dark values, mapped onto the same keys.
- **Fonts.** Screen titles use Source Serif 4 (already loaded); Lora was removed. JetBrains Mono was added for the pairing code and file names (§7, §9).
- **Shared components** live in `src/design-system/core.tsx` and are exported from the design-system barrel: `SportIcon`, `ScreenTitle`, `SectionLabel`, `Card`, `ActionButton`, `Chip`, `Segmented`, `StatusDot`, `ToggleRow`, `ListRow`, `StructureBar`, `Banner`.
- **Bottom navigation.** The existing `RecordingNavigation` was restyled in place (flat 84 px bar, 52 px accent Record circle with no label) instead of building a second tab bar.
- **Sports beyond the journal's five.** Activity ids `walk` and `hike` exist for profiles and icons; in the journal they are stored as sport `other` with the activity name as the title. The `Sport` union and file format stay unchanged.
- **Plan titles.** `cleanPlanTitle` (src/domain/planTitle.ts) splits a raw title on `·`, `|` and `•`, strips emoji, and pulls out time slot (AM/PM/morning…), duration (`1:00`, `45 min`) and zone (`Z2`). It is applied when the title is shown; the stored title is unchanged. A title that is only emoji shows as "Workout".

## Step 2 — Sensors

- **Capability mapping** is a pure function (`src/domain/sensorCapabilities.ts`). Conditional capabilities follow the device's own flags: RR intervals and HRV appear after the first heart rate packet with the RR flag; cycling power uses the Cycling Power Feature bits (balance only when bit 0 is set; cadence and torque are assumed when the feature cannot be read); stride length needs RSC Feature bit 0.
- **Before connecting**, chips are a guess from the advertised service UUIDs. Exact chips and the number of unknown fields appear after the first connection and are remembered.
- **Unknown devices.** A device whose services are all unknown can still be connected. Each notify characteristic (at most 8) is stored as raw packets in the existing Bluetooth packet trace; naming fields is left for later.
- **Scanning.** The scan is now unfiltered while the Sensors screen is open; unnamed devices without sports services are hidden so phones and tags don't fill the list. Remembered devices are listed first.
- **"mains".** A connected device without a Battery service shows "Connected · mains".
- **Registry storage** is one atomic `sensors/sensors.json` file (not the revision store), because battery updates would otherwise create a new revision file every time.
- **Auto-connect** happens when the Sensors screen opens (a short scan, then connecting remembered devices with auto-connect on). Background reconnection is not attempted.
- **Running Speed & Cadence (0x1814)** is now also decoded live (speed and steps per minute).
- **Also on this phone.** Health Connect / Apple Health has no integration yet; the row says "Not connected in this version". Import a file opens the Journal's existing GPX import; FIT and TCX import are not built.
- The compact sensor block in recording setup now links to the Sensors screen instead of running its own scan; Settings → Connections → Devices shows the same list.

## Step 3 — Activity profiles and Recording & summary settings

- **Shared metric registry** (`src/domain/metricRegistry.ts`) is one list used by live fields, the summary and the catalogue. Ids reuse the dashboard designer's metric names where they overlap (power, heart_rate, cadence, speed, distance, duration).
- **Default profiles:** Outdoor run, Indoor ride, Outdoor ride, Swim, Outdoor walk, Strength. Users edit these; adding new profiles is not built (the set can hold up to 24).
- **Storage:** profiles use the existing revision store (`activity-profiles/config.rN.json`). In sample-data mode edits are kept in memory for the session.
- **Slots per page:** Main 6, Lap 4, Workout 2, Map 3. The second Main field is drawn large, as in the reference.
- **Metric picker** lists every live metric. Metrics whose sensor has never been connected say "No sensor yet" instead of being hidden, so a profile can be set up before the sensor arrives.
- **Summary list:** `summary.metrics` stores only the metrics that are on, in order. Switched-off metrics are shown below with their toggle off (the first three; the rest are in "+ Add a metric or module").
- **Drag to order** uses the grip handle (one row = 48 px). Screen readers get Move up / Move down actions instead.
- **Modules in the summary** are stored as `module:<visual id>` from the designer's visual registry. How they draw for one session is decided in step 5.
- **Auto-lap and Alerts** step through a short list of presets on tap (Off, every 1 km, every 5 km, every 5 min, every 10 min; vibrate, sound, off) rather than opening a separate editor.
- **Entry point:** Settings → Recording & summary (and from Record set up in step 4).

## Step 4 — Record set up and live recording

- **One recorder.** The existing `RecordingService` stays the engine. Set up and the live view were rebuilt on top of it; the old set-up screen's route, target and effort controls moved into an optional "Route, target & effort" panel (`RouteTargetOptions`).
- **Activity and profile in the recording.** `RecordingSetup` gained `activity` and `profileId`. Routes still use the run/bike route sport (walk and hike use run routes). The journal stores `ride` as `bike`, and walk/hike/other as `other`, titled from the profile ("Outdoor walk").
- **Pause is an event.** The recording draft now keeps `events` (pause/resume with time and active ms) next to the existing segments; paused time writes no GPS points and no samples.
- **1 Hz and gaps.** The recorder already writes GPS points and every raw Bluetooth packet to SQLite as they arrive (crash-safe), so nothing was changed there. Per-second channels are derived from those packets in step 6 (one value per second, no value = gap). On screen, running averages only count seconds that had a reading.
- **Following a plan.** Today's first planned workout is followed by default; "Change" picks another plan, "Record without a plan" or opens the calendar. `/recording?plan=<id>` preselects a plan (used by the Calendar's Start). Indoor/outdoor is taken from the plan when its labels or title say indoor, trainer, ERG or outdoor.
- **Plan structure bar.** Plans have no step list in this app yet, so the bar is warm-up 10 % / main 80 % / cool-down 10 %, with the main height from the planned effort.
- **Remembered choice.** The last activity and indoor/outdoor are stored per time of day (morning 5–12, afternoon 12–17, evening 17–22, night) together with use counts for the tile order, inside the activity profile file.
- **Expected sensors** are remembered sensors that provide something the profile's live fields need. "Connecting" means auto-connect is running for them. The first Start tap waits for them; a second tap starts without them.
- **Live pages.** Outdoor profiles now open on a Map page (map ~42 % of the height, elapsed 64 px, three fields, lap line). Main pages show the first field small, the second large, then pairs, and a Target band. Lap and Workout pages stack large values. Map pages are hidden indoors.
- **Live map** is drawn offline from the recorded points (no tile requests during recording). It follows the current position; dragging pans, and the re-centre button follows again.
- **Keep screen on** uses `expo-keep-awake` (new dependency) while recording, when the profile asks for it.
- **Auto-lap** (distance or time) is done by the live screen while it is open.
- **Not done:** auto-pause and out-of-zone alerts are stored in the profile but not acted on yet. Auto-pause needs GPS while paused to resume, and the recorder stops GPS on pause. Zone alerts need personal HR/power zones, which the app doesn't store yet.
- Finish still asks for confirmation (Finish / Finish off-day) until step 5 replaces it with Saved · Undo.

## Step 5 — Session summary

- **One entry screen.** `/entry/[id]` opens the session summary for every session (recorded, imported, manual). Notes keep a simple reading view. The old entry screen's actions moved to the "more" menu: rename, edit title/notes/tags (and measurements/sport for manual sessions), check adjustment rules, remove.
- **Saved · Undo.** Finish now saves right away without a confirm dialog and opens the summary with "Saved to your Journal · file on this phone". Undo works while the summary from that Finish is open: the saved record is *removed* (archived, so it can still be restored under Removed entries; the journal store is append-only and has no hard delete). Its sensor packets go back to the recorder, and the recording reopens paused under a new recording id with the same points, laps and events. After an app restart Undo is gone, and Remove is the way back.
- **Off-day** was a choice in the old Finish dialog. It is now an ordinary tag ("+ tag" → `off_day`).
- **Timeline saved.** Recorded sessions now keep `timeline` (lap boundaries and pause/resume events). Older records have none, so they show no Laps table.
- **Per-second streams** are built when the summary opens: the last value in each second, null when a second had none, nothing during pauses. Speed comes from a speed sensor, otherwise from GPS. Altitude is not recorded (the GPX has no elevation), so elevation gain shows "—".
- **Summary grid** follows the activity profile's summary metrics and order. If no profile matches, it shows duration, distance, avg power and avg HR. Dashboard modules (`module:…`) picked in settings don't appear in the grid yet. Missing values show "—", never 0.
- **Time in zones** shows a note instead of a bar: the app stores no HR/power zones yet (same reason as the step 4 zone alerts).
- **Chart:** channel chips with up to two at once (a third replaces the oldest), each on its own scale, downsampled to 180 points with gaps kept. Tap and hold (250 ms) shows a crosshair and values. Shaded areas are the moments' ranges.
- **Moments** come from fixed rules only: a hard start (first 6 min > 15 % above the average), a fade in the last quarter (> 10 % down), HR drift (decoupling > 5 % over ≥ 10 min of paired data), best 5 minutes of power, and a heart-rate dropout ≥ 10 s. At most five, in time order. There is no wind or headwind detection (no weather data).
- **Decoupling** compares output/HR (power, else speed) in the first and second halves of the paired seconds.
- **RPE** is stored as a tag `rpe-N` (1–10) and shown as "RPE N", so it travels with the existing tags and exports.
- **Compare to plan** lists planned vs actual duration, distance, power, HR and pace where the followed plan had a value.
- **Everything recorded** rows open the existing session files screen until step 6 replaces it with All recorded data.
- **Not done:** Merge (more menu) isn't built. Change sport is only possible for manual sessions, because a recorded session's sport is tied to its saved set-up.

## Step 6 — All recorded data, session folder, files and export

- **Folder location.** `TrainingNotes/sessions/<date>_<slug>/` inside the app's own documents folder. A small `sessions/index.json` maps entry id → folder, so a renamed session keeps its folder; name clashes get `-2`, `-3`.
- **Original file.** The recorder captures raw Bluetooth packets and GPS points, not FIT. At Finish the app writes `original.fit` once from that data (file_id, timer events for pauses, one record per second that has data, laps, session, activity) and never rewrites it. The raw packet capture also stays as it was. Imported sessions keep `original.gpx`, byte for byte. Manual sessions have no original file. Sessions saved before this version get their `original.fit` when the folder is first opened.
- **FIT encoder** is a small dependency-free writer in `domain/fitEncoder.ts` with header and file CRCs; tests decode it back. Missing values use FIT's "invalid" markers. Only values that were recorded are written.
- **Derived files.** `streams.csv` (one row per second from the start; `active` = 0 while paused; empty cell = no sample) and `route.gpx` (outdoor only, the saved track) are written once. `notes.md` (YAML front matter: title, date, sport, tags, RPE) and `session.json` (metadata, totals, devices, channels, laps, pauses, moments, saved moments, gaps, plan) are refreshed each time the folder is opened, so they follow edits.
- **Saved moments** ("Save as moment") are user data, kept in `saved-moments.json` in the folder and listed in `session.json`.
- **Open in Files → "Save to Files".** Android doesn't let another app browse an app's private folder, so the button opens the system folder picker and copies the session folder there. Export… shares one file through the share sheet: FIT = `original.fit` (or a FIT built on the spot for imported sessions), CSV = `streams.csv`, GPX = `route.gpx`/`original.gpx`, JSON = `session.json`.
- **Undo after Finish** also removes that session's folder, because the reopened recording gets its own folder when it is finished again.
- **Channels shown:** power, heart rate, cadence, speed, distance (tickable, at most 3), position, and laps & events (information only). RR intervals and L/R balance aren't decoded into readings by the sensor layer yet, so they aren't listed. Their raw packets are still in the capture.
- **Selection** = drag across the stacked lanes. "Compare with …" compares to the range of the same length just before it.
- **Second by second** is a virtualised list in a fixed-height box (fixed row height, so a 6-hour session is 21,600 rows without lag). It starts at the selection start; paused seconds are greyed.
- The existing "Raw files & data" screen stays for Settings (journal JSON, removed entries). Session summary rows now open the new All recorded data screen.

## Step 7 — Journal and Calendar

- **Journal header.** "Note" opens the existing creation dialog (note, completed session or activity file); "Record" opens Record set up. Tapping a note opens its editor straight away (`/entry/[id]?edit=1`).
- **Search** covers titles, notes, tags and sport names. Device names aren't searchable yet: they only live in the session files, not in the Journal index.
- **Filter chips:** All, Sessions, Notes, plus the sport with the most sessions.
- **Weeks** run Monday–Sunday: "This week · 14–20 Dec", "Last week · 7–13 Dec", then plain ranges. Totals count sessions, their active time and notes.
- **Thumbnails** are drawn on the phone from saved data: the route outline from the saved GPX, otherwise a power (or heart-rate) line from the saved sensor packets. They are cached per entry revision and shown only for sessions.
- **Empty recording** = a recorded session under 1 minute, or one with no GPS points and no sensor data. "Keep" adds a hidden tag `kept-empty` (shown as a normal row afterwards); "Discard" removes it (restorable under Removed entries).
- **Plan mismatch** compares the planned activity with the recorded sport. The planned activity comes from the plan's sport, otherwise from words in its title (swim/run/ride/strength, also in Dutch). "Change to …" changes the recorded activity, and the journal sport follows. "Unlink" forgets the plan link. Both are new options of the existing edit command, for recorded sessions only.
- **Matches plan** chip shows when there are no notes to excerpt (notes win the second line).
- **Calendar pairing.** A recording that followed a plan fulfils that plan. Otherwise a session fulfils the first open plan that day with the same sport (or no sport set). Day markers: up to two; filled = done session, ring = planned and still open. Week line: "Week 51 · 2 of 6 done" (ISO weeks) and "2 h 42 of 7 h 30 planned this week".
- **Planned length** comes from the calendar metadata, then a duration in the title, then the timed slot.
- **Start** shows only for today's plans, because Record set up follows today's agenda. Other days have Move and Edit.
- **Move** is a date picker (next 14 days) instead of drag-and-drop. Custom and imported sessions move in place, keeping the time of day. Plans from the training plan open Workouts on the new date, where they are rescheduled.
- **Structure bar** in planned cards is the same generic warm-up / main / cool-down bar as Record set up, shaded by planned effort.
- **"Add workout or note to this day"** offers: workout in your plan, calendar session, note in your Journal.

## Step 8 — AI connection, connect page, MCP package

- **Pairing transport skipped** (as asked). The phone shows a real 6-character code (3+3, 10 min, new on open and on expiry, alphabet without 0/O/1/I) and the connect page accepts it, but nothing is sent between them. The page says pairing isn't available yet; drafts still come back as JSON to paste or import.
- **The older key-based pairing stays** below the code, for the file exchange with the desktop companion (`npm run mcp:designer`). Its `designer-pair` and `designer-sample-proposal` test IDs are unchanged.
- **Test** in the status card is a local round trip: it signs a ping with the pairing key and checks it. There is no remote endpoint to ping yet.
- **No clipboard module.** "Copy command", "Copy config" and "Send link" all open the share sheet (Share.share), which has Copy in it.
- **Access settings** live in `preferences.aiAccess` in the designer snapshot. Defaults: totals Ask, sessions Ask, notes Never. They are stored and shown; the current server never reads totals, sessions or notes, so nothing else enforces them yet.
- **Disconnect all** unpairs, clears standing grants and turns "Always" back to "Ask". Installed modules stay.
- **Settings › AI connection** now opens this screen. The recipe guide stays reachable from Settings › AI & MCP guide and from Recipes.
- **What is packaged** is `scripts/mcp.mts` (the recipe server, as asked), not `designer-mcp.mts`. The connect page's tool panel lists that server's three real tools instead of the reference's designer tools.
- **Drafts on by default.** `scripts/mcp-entry.mts` adds `--allow-drafts`; `--schema-only` turns drafts off.
- **Build.** `npm run mcp:build` uses esbuild to bundle one file, `packages/mcp/dist/index.mjs` with a shebang, which is the `bin` of `@training-notes/mcp` (placeholder name). The same file goes into `training-notes.mcpb` (manifest 0.2, `server/index.mjs`), written with a small store-only zip writer. A copy goes next to `web/connect/index.html`. Build output is git-ignored. Publishing to npm and hosting the page are not done.
- **Cursor and VS Code** use their deeplink formats: `cursor://anysphere.cursor-deeplink/mcp/install` and `vscode:mcp/install`.
- **Modal scrims** now use a `scrim` colour token instead of hard-coded rgba values.
