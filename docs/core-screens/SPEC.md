# Core screens — implementation spec

Redesign of Record, Sensors, Journal, Session, Calendar and AI connection. The visual reference is in `screens/` (one HTML file per screen; inline styles give exact spacing, colours and copy). Colours, type and spacing come from `tokens.json`. Where screens and this spec disagree, this spec wins.

The `.dc.html` files use a design-tool template syntax (`{{hole}}`, `<sc-for>`, `<sc-if>`). Read them as reference markup, never ship them.

## 0. Shared rules

- Main navigation (bottom bar): Journal · Dashboard · **Record** (raised round button, centre) · Calendar · Settings. Active item: ink colour + weight 600.
- Screen titles: Source Serif 4, 31–34 px. Everything else Inter.
- No emoji anywhere in the UI (also not in workout titles from imported plans — strip them on import, keep them in the raw plan file). Sport is shown with a line icon.
- Touch targets ≥ 44 px. Text contrast ≥ 4.5:1 (use `muted` #686D66, never lighter, for small text).
- Numbers use tabular figures.
- Missing data is never filled or drawn as zero. Show a gap, or "—" in tables.
- Every list of metrics (recording fields, summary stats, dashboard modules) comes from the same metric registry/capabilities.

## 1. Record: set up — `RecordSetup.dc.html`

**Purpose:** start a session in one tap, with the right sport and sensors.

Content, top to bottom:
1. Title "Record", close (×) back to where the user came from.
2. **Today's plan card** (only if a planned workout exists today and isn't done): label "Today's plan · following", title, targets line, workout structure bar (warm-up / main / cool-down blocks, height = intensity), "Change" → calendar picker. Following a plan presets sport, indoor/outdoor and targets.
3. **Activity** tiles, horizontally scrollable: Run, Ride, Swim, Strength, Walk, More. Selected tile = accent fill. Order = most used first.
4. **Outdoor · GPS / Indoor · trainer** segmented control. Indoor turns phone GPS off.
5. **Sensors** list: one row per expected sensor for this activity: status dot (filled accent = connected, amber ring = connecting, grey = off/not needed), name, what it provides, battery or status text. "Add or manage" → Sensors screen.
6. **Screens** row: mini preview of recording pages + "Screens · Indoor ride · 3 pages" → Recording settings.
7. Bottom: Start button (58 px, accent) labelled with the activity ("Start ride"). If a required sensor is still connecting: first tap waits for it; helper text "Starts when the trainer connects, or tap again to start without it".

**State to remember:** last activity + indoor/outdoor per time of day; the app opens with those preselected when there is no plan.

## 2. Sensors — `Sensors.dc.html`

**Purpose:** connect Bluetooth devices and show what each can record.

Sections:
- **Yours** (paired, auto-connect): name, status ("Connected · 82%", "Connected · mains", "Not nearby · 64%"), capability chips.
- **Nearby · searching** (BLE scan while screen is open): name, capability chips from advertised/discovered services, Connect button.
- **Unknown device** row (amber tint): "Unknown device. Sends N number fields. They are recorded as raw series until you name them." Connect still allowed.
- **Also on this phone**: GPS & motion, Health Connect (Android) / Apple Health (iOS) with last sync time, Import a file (FIT, GPX, TCX).

**Capability detection** (map GATT services/characteristics to capability chips):

| Service | UUID | Capabilities |
|---|---|---|
| Heart Rate | 0x180D | Heart rate, RR intervals (if flag set), HRV (derived) |
| Cycling Power | 0x1818 | Power, cadence (crank revs), L/R balance (if flag), torque |
| Cycling Speed & Cadence | 0x1816 | Speed, cadence |
| Running Speed & Cadence | 0x1814 | Pace, cadence, stride length (if flag) |
| Fitness Machine (FTMS) | 0x1826 | Power, cadence, speed, trainer control (ERG/resistance) |
| Battery | 0x180F | Battery % |
| Device Information | 0x180A | Manufacturer, model, firmware |
| Anything else with notify characteristics | — | "Unknown device · N number fields" → raw `number_series` |

Store per device: id, name, services found, capabilities, last battery, auto-connect flag.

## 3. Record: live — `RecordLive.dc.html`

**Purpose:** minimal live view; what's shown comes from Recording settings.

- **Page 1 (outdoor default):** map module, top ~42 % of the screen: live track (accent line), start marker, current position (dot with halo), re-centre button. Over the map: "● Recording · Outdoor run" pill (red dot) and sensor status icons (HR, GPS, footpod) — an icon turns amber when a sensor drops.
- Page dots under the map (pages from settings).
- Elapsed time, 64 px. Three primary fields in a row with labels underneath (e.g. pace /km, bpm + zone, km). A secondary line: lap number + lap time, lap pace, cadence.
- Bottom: Lap · Pause (accent, wider) · Finish. Finish → Session summary.
- Indoor default page 1: no map; power large, then HR/cadence, then target band.
- Keep the screen awake when the setting is on. Large type must stay readable at arm's length.

**Recording engine requirements:** 1 Hz samples per channel, timestamped; a dropped sensor writes nothing (gap), no interpolation; pause writes an event, not zero values; write to disk continuously (crash-safe), not only on Finish.

## 4. Settings: recording & summary — `RecordSettings.dc.html`

Per activity profile (Outdoor run, Indoor ride, Outdoor ride, Swim, …):
- **While recording:** horizontal list of page previews (mini phone frames with field slots). Tap a slot → metric picker (from capabilities). "+ Add page". Page types: Main (fields), Lap, Workout steps, Map.
- **Behaviour:** auto-pause (toggle), auto-lap (distance/time/off), keep screen on (toggle), alerts (out of zone: vibrate/sound/off).
- **After finishing · summary:** list of metrics with drag handle + toggle, order = order on the summary. "+ Add a metric or module" opens the dashboard module catalogue (summary can show any recipe module scoped to this session).
- **Summary sections:** chips Map, Notes & RPE, Chart, Moments, Laps, Compare to plan (on/off). "Everything recorded" is always last and can't be turned off.

Data model:
```ts
interface ActivityProfile {
  id: string; sport: string; environment: 'indoor' | 'outdoor';
  pages: { type: 'main' | 'lap' | 'workout' | 'map'; slots: string[] /* metric ids */ }[];
  autoPause: boolean; autoLap: { by: 'distance' | 'time' | 'off'; value?: number };
  keepScreenOn: boolean; alerts: 'vibrate' | 'sound' | 'off';
  summary: { metrics: string[]; sections: ('map'|'notes'|'chart'|'moments'|'laps'|'plan')[] };
}
```

## 5. Journal — `Journal.dc.html`

- Header: "Journal" + Note (outline) + Record (accent). Search (notes, tags, devices). Filter chips: All, Sessions, Notes, plus the user's most used sport.
- Grouped by **week** (Mon–Sun) with header "This week · 14–20 Dec" and a total on the right ("2 sessions · 2 h 42 · 1 note").
- Row layout: date column (weekday 10.5 px uppercase + day 20 px) · title (15/600) + meta (12.5 muted) + optional note excerpt (2 lines max) or chips · thumbnail 64×44 on the right.
  - Thumbnail: route outline for GPS sessions; power (or HR) line for indoor sessions; none for notes.
- Special rows:
  - **Empty recording** (< 1 min or no samples): 75 % opacity, "0 min · no data recorded", actions Keep / Discard.
  - **Plan mismatch** (linked plan sport ≠ recorded sport): "Planned 2,400 m · recorded as a run, 1 min" + "Change to swim" / "Unlink".
  - **Matches plan:** chip "Matches plan · Endurance 2 h".
  - **Note:** note icon before the title, excerpt, tag chips.
- Tap a session → Session summary. Tap a note → note editor.

## 6. Session summary — `Session.dc.html`

Shown when opening a session from the Journal **and** right after Finish (then with the saved banner).

1. Top bar: back, Share, more (rename, change sport, merge, delete).
2. After Finish only: banner "Saved to your Journal · file on this phone" + Undo (deletes the just-saved session, returns to live paused state).
3. Title (serif), date · sport · start–end time.
4. Map module (outdoor only), 168 px, "Open map".
5. **Summary** grid, 3 columns, metrics and order from the activity profile; "Edit" → settings. Zone bar under it if time-in-zones is enabled.
6. **Your notes** (editable inline), tag chips, RPE chip, "+ tag".
7. **Chart**: channel chips (toggle, max 2 at once + selection), tap-and-hold crosshair; shaded areas for detected moments.
8. **Moments** "from your data, not your notes": timestamp + one sentence (e.g. started too hard, heart-rate drift, headwind section). Generated by the analysis engine, never by an LLM without the user asking.
9. **Laps** table.
10. **Everything recorded** (always): Data streams (n channels · every second · total seconds), Devices, Files, Data quality (gaps listed). All rows open the All data screen.

## 7. All recorded data — `SessionData.dc.html`

- **Channels**: one row per recorded channel: checkbox (colour = chart colour when on), name, "rate · sample count · source device". Max 3 ticked at once.
- **Selection**: stacked charts (one lane per ticked channel) on a shared time axis; drag to select a range. Card below: range + duration, averages of the ticked channels, "Save as moment", "Compare with …".
- **Second by second**: table (monospace) from the start of the selection: time, one column per channel. Missing sample = "—". Note under it explaining dropouts. Virtualised list; must scroll a 6-hour session smoothly.
- **Files** (on this phone): original recorded file (never modified), `streams.csv` (1 row per second, all channels), `route.gpx`, `notes.md`. Buttons: Open in Files (system file browser at the session folder), Export… (FIT, CSV, GPX, JSON; share sheet).

Storage layout per session:
```
TrainingNotes/sessions/2026-12-14_long-ride-on-the-dike/
  original.fit        # as recorded, read-only after Finish
  streams.csv         # derived, regenerable
  route.gpx           # derived, outdoor only
  notes.md            # title, notes, tags, RPE (front matter)
  session.json        # metadata, devices, laps, moments, data quality
```

## 8. Calendar — `Calendar.dc.html`

- Month title (serif) + prev/next. Weekday header. Day cells 48 px with up to 2 markers under the number: **filled dot = done session**, **ring = planned workout**. Today = accent circle; selected day = light fill.
- Legend row: "● Done ○ Planned" + "Week 51 · 2 of 6 done".
- Selected day: heading "Tuesday 15 December" (17–18 px, Inter 600, not serif), "Today" on the right; week progress bar "2 h 42 of 7 h 30 planned".
- Agenda cards, one per item:
  - Done: time slot, title, "Done" with check, meta (actual vs planned). Tap → session.
  - Planned: accent border, time slot, title, "Planned", meta (sport, duration, zone, target), structure bar, actions **Start** (→ Record set up with this plan), **Move** (drag to another day or date picker), **Edit**.
- "Add workout or note to this day" (dashed).
- Plan titles are shown clean: "Easy spin", not "PM · 🚴 Easy spin Z2 · 1:00" — time slot, sport and duration each get their own place.

## 9. AI connection (phone) — `AIConnect.dc.html`

Settings › AI connection:
1. **Status card**: connected app + computer name, last request time, requests today, current access level; "Drafts waiting (n)" → drafts list; "Test" sends a ping and shows the round-trip result.
2. **Add an AI app** (setup happens on a computer): Claude Desktop (Send link), Claude Code (Copy command), Cursor · VS Code (Send link), ChatGPT (Set up · needs online relay), Other MCP app (Copy config). "Send link" opens the share sheet with `https://trainingnotes.app/connect?code=…`.
3. **Pairing code**: 6 characters (shown as 3+3), valid 10 minutes, regenerates on open. Pairing links the computer's MCP server to this phone so drafts land in "Drafts waiting".
4. **What an AI may see**: Metrics, units, dashboards = Always · Totals and averages = Ask each time / Always for this app / Never · Sessions and streams = Ask each time / Never · Notes = Never (default).
5. **Activity today**: time + tool name + result. "All" → full log.
6. **Disconnect all AI apps** (removes pairings and standing permissions, keeps installed modules).

## 10. Connect page (computer) — `AIConnectDesktop.dc.html`

Web page at `trainingnotes.app/connect` (responsive; content stacks on narrow screens).
1. **Pick your app** tabs: Claude Desktop · Claude Code · Cursor · VS Code · ChatGPT · Other.
   - Claude Desktop: "Add to Claude Desktop" button = download/open the desktop extension bundle (`.mcpb`); "Add it by hand instead" reveals the JSON config.
   - Claude Code: `claude mcp add training-notes -- npx -y @training-notes/mcp`
   - Cursor / VS Code: their one-click MCP install links with the same server config.
   - ChatGPT: needs a remote (HTTPS) MCP endpoint → online relay; mark as beta.
   - Other: JSON config to copy.
2. **Pair with your phone**: code input (prefilled from `?code=`), success state "Paired with <device model>".
3. **Try it**: three copyable starter prompts.
- Side panel: the tools and what each can do; "It can't install anything, change how the app looks, or read your notes."

`@training-notes/mcp` is a placeholder package name. Replace it before shipping.

**MCP server packaging** (replaces `node --import tsx scripts/mcp.mts --allow-drafts`):
- Publish the server as an npm package with a `bin` entry, so `npx -y <package>` works without cloning the repo.
- Build a Claude Desktop extension bundle (`.mcpb`) from the same entry point.
- First run without a pairing: the server works in "schema only" mode and returns drafts as JSON (current behaviour). After pairing: drafts are delivered to the phone.
- Pairing transport is an open decision (local network, iCloud Drive / shared folder, or relay). Ask before implementing.

## 11. Acceptance checklist

- [ ] All 10 screens match the reference markup in spacing, type and colours (tokens only, no stray hex values).
- [ ] No emoji in UI text; imported plan titles are cleaned.
- [ ] Recording keeps data after an app crash or kill mid-session.
- [ ] Sensor dropouts produce gaps, visible in chart, table and data quality.
- [ ] Summary metrics and recording fields change when settings change, per activity.
- [ ] Original recorded file is byte-identical after Finish, edits and exports.
- [ ] Journal handles 0-minute recordings and plan/sport mismatches as designed.
- [ ] Calendar Start opens Record set up with the plan preselected.
- [ ] Pairing code expires after 10 minutes; revoking removes access immediately.
