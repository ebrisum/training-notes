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
