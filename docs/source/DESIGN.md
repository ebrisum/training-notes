# Training Notes — Style Map & Design System

**Design direction: Modern Analog** · Version 1.0

## 1. Design DNA
A personal athlete’s field journal with a powerful data engine underneath. Combine the warmth of a notebook, the precision of scientific instruments and the responsiveness of native software. Premium without luxury; technical without complexity; vintage without imitation or ornament.

| Attribute | Direction |
|---|---|
| Personality | Quiet, intelligent, independent |
| Visual complexity | Very low |
| Information density | Adaptive |
| Vintage influence | 1960s–1980s scientific and editorial design |
| Interface philosophy | Content first, interface second |
| Motion | Subtle and functional |

References: Braun/Dieter Rams (functional industrial design), Moleskine (personal ownership and warmth), iA Writer (distraction-free writing), Swiss graphic design (alignment and hierarchy), Things 3 (smooth interaction and progressive disclosure). These are influences, not designs to copy.

## 2. Colour system
| Token | Light | Dark |
|---|---|---|
| Background / Paper | #F5F3EC | #20231F |
| Surface / Ivory | #FCFBF7 | #292D27 |
| Text / Ink | #282B27 | #E8E6DC |
| Secondary / Graphite | #74766F | #999D93 |
| Border / Linen | #DFDDD3 | #393E36 |
| Accent / Forest | #405847 | #91A68D |
| Accent surface | #E8E8DE | #343D32 |

Data series: heart rate #AC6357; power #B39A59; pace #617E8E; cadence #78876B. Use these as chart accents, not necessarily as small text colours; validate contrast and provide accessible dark-mode variants. Approximately 90% neutral and 10% accent. Use text or symbols as well as colour for meaning. No artificial paper grain, textures, gradients or ornamental vintage effects.

## 3. Typography
Lora Regular for page and note titles; Inter for functional text and data. Use tabular numerals for live metrics and aligned tables. Bundle only needed font weights; use platform fallback until loaded. All sizes are React Native logical units, with accessibility scaling.

| Element | Family | Size | Weight |
|---|---|---:|---:|
| Page title | Lora | 32 | 400 |
| Session title | Lora | 26 | 400 |
| Section heading | Inter | 18 | 500 |
| Body | Inter | 15 | 400 |
| Secondary | Inter | 13 | 400 |
| Metadata | Inter | 11 | 500 |
| Metric | Inter | 32 | 500 |
| Live metric | Inter | 48–64 | 500 |

## 4. Navigation and screens
Three permanent destinations: Journal, Calendar, Library. Journal is the default. A single + creation action offers Record session, Import file and Write note. Calendar shows historical sessions and optional future workouts (planning is post-MVP). Library contains sensors, data sources, storage, AI connections and preferences. No mandatory AI tab or dashboard tab. Optional personal dashboards are opened via a discreet Journal link or pinned view; this extension does not change the default experience.

### Journal
Chronological, searchable notes grouped by date/month; flat rows separated by thin dividers. Each entry has title, activity type, duration, relevant distance or metric, and a short text excerpt. Example: Morning easy run / Running · 48 min · 8.4 km / Cold morning. Legs felt good. No score, feed or compulsory dashboard.

### Session note
Editorial title, date, sport and time; up to three relevant headline metrics; editable personal notes; expandable chart/laps; expandable moments and analysis; raw file and device provenance. Example: Sweetspot 3×15 / 75 min · 212 W · 142 bpm. Personal notes are distinct from generated analysis. Charts can switch between available signals. Preserve raw data.

### Live recording
Clear recording state and sensor status, elapsed time, one dominant sport-specific metric and two secondary metrics. Example: 42:18 elapsed, 218 W, 145 bpm, 89 rpm. Lap, pause/resume and finish controls are stable, large and labelled. Missing readings are dashes, not zero. Confirm finishing where needed; never allow visual transitions to interrupt recording.

### Library
Flat device rows with readable names, capabilities, connection state and battery. Example: Polar H10 / Heart rate · RR intervals / Connected · 82% battery. Provide Connect device, Health data, Storage & files, AI connection. Technical identifiers only in diagnostics.

## 5. Components and layout
| Property | Specification |
|---|---|
| Spacing | 4, 8, 12, 16, 24, 32, 48, 64 |
| Screen padding | 24 |
| Button height | 48–52 |
| Minimum touch target | 48 × 48 |
| Button radius | 8 |
| Container radius | 8–12 |
| Border | 1 logical unit |
| Shadows | None by default |
| Icons | Lucide outline, 20–24, stroke 1.5 |

Primary button: forest background, ivory label. Secondary: outlined or text. Inputs: ivory surface, linen border, clear label. Tags: muted accent surface, short text. Device rows: plain text plus status and optional icon. Session rows: no individual floating cards. Prefer whitespace and hierarchy to nesting containers. Use native scrolling, safe areas, keyboard behaviour and visible focus states.

## 6. Data presentation
Scientific charts: thin lines, restrained gridlines, labelled axes and units, legible legends, no smoothing that changes apparent meaning. Downsample only display data, never original data. Expose missing readings, gaps, sample coverage and source as appropriate.

Progressive layers: (1) title/date/duration/headline metrics; (2) personal notes; (3) charts/laps on demand; (4) advanced metrics, moments and rules expandable; (5) raw streams and simulations in advanced views. Optional dashboard modules reuse the same visual primitives and never change core journal behaviour.

## 7. Motion
| Interaction | Behaviour |
|---|---|
| Button press | Opacity, 100 ms |
| Navigation | Native transition, approximately 220 ms |
| Bottom sheet | Slide, 240 ms |
| Expand analysis | Height/opacity, 180 ms |
| Switch metric | Crossfade, 160 ms |
| Save | Immediate local update, explicit failure if needed |
| Recording | Stable layout, no animated numbers |
| Delete | Undo where feasible |
| Success | Optional subtle haptic |

Respect reduced motion. Avoid bouncing, decorative animation and blocking local loading screens. Dark mode follows system preference, with manual override optional.

## 8. React Native implementation map
```text
src/
  theme/{colors,typography,spacing,motion,index}.ts
  components/ui/{Text,Button,IconButton,TextInput,Divider,ListRow,Metric,Tag,Sheet,Chart}.tsx
  features/{journal,recording,calendar,library}/
```

```ts
export const theme = {
  colors: {
    background: '#F5F3EC', surface: '#FCFBF7', text: '#282B27',
    textSecondary: '#74766F', border: '#DFDDD3', accent: '#405847',
    accentLight: '#E8E8DE',
    data: { heartRate: '#AC6357', power: '#B39A59', pace: '#617E8E', cadence: '#78876B' },
  },
  fonts: { display: 'Lora-Regular', body: 'Inter-Regular', medium: 'Inter-Medium', semibold: 'Inter-SemiBold' },
  fontSize: { caption: 11, small: 13, body: 15, heading: 18, sessionTitle: 26, pageTitle: 32, metric: 32, liveMetric: 56 },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, section: 48, spacious: 64 },
  radius: { small: 4, medium: 8, large: 12, round: 999 },
  motion: { fast: 100, normal: 180, navigation: 220, sheet: 240 },
  layout: { screenPadding: 24, touchTarget: 48, buttonHeight: 48, iconSize: 22, iconStroke: 1.5, borderWidth: 1 },
} as const;
```
Implement dark tokens separately using the table above. No hardcoded feature-specific colours or spacing. Test actual font rendering, contrast, screen reader labels, large text and recording ergonomics before release.

## 9. Design constitution for coding agents
- Capture and describe; do not prescribe a training philosophy. Journal first, optional analytics second.
- Every screen must serve an approved architectural requirement. Reuse existing components, prefer native behaviours and reveal complexity progressively.
- Use theme tokens everywhere; flat layouts, restrained colours and consistent typography. Support light/dark mode and accessibility.
- Keep recording independent of UI rendering. Batch visual updates; virtualise long lists; avoid heavyweight frameworks and unnecessary dependencies. Measure before optimising.
- Data belongs to the user. Preserve raw files, provenance, and readable local formats. No account required merely to record.
- Do not introduce proprietary readiness or fitness scores, social feeds, streaks, gamification, decorative AI interfaces, neon, glassmorphism, excessive shadows, floating card grids, elaborate maps or compulsory onboarding.
- No additional permanent navigation destinations without explicit approval. Optional dashboards may be authored from approved templates; no arbitrary generated executable code.
- Before implementing a feature ask: Is it required? Can existing components be reused? Can interaction be simplified? Is information visible only when relevant? Does it preserve responsiveness and the design identity?

The app should feel like a tool the athlete owns, not a platform demanding attention.

## 10. Status and assumptions
This is a proposed design specification derived from the Training Notes architecture and the approved visual direction, not a tested implementation. The navigation labels, palette, fonts and sizing are design choices; visual examples in the original discussion were illustrative. The optional dashboard entry is an extension for the requested modular architecture. The original architecture remains authoritative for scope and data connectivity.
