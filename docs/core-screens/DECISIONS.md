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
