# CLAUDE.md

Read AGENTS.md first: it holds the architecture boundaries, commands and test conventions for this repository.

## Core screens

- Spec: docs/core-screens/SPEC.md is the source of truth. Visual reference: docs/core-screens/screens/*.dc.html (reference markup only, never ship it). Build phase by phase from docs/core-screens/PROMPTS.md.
- All colours, type and spacing come from the theme built from docs/core-screens/tokens.json. No hard-coded hex values in components.
- No emoji in the UI. Sports are shown with line icons. Imported plan titles are cleaned for display; the raw title stays stored.
- Recording: 1 Hz per channel, written to disk continuously. A dropped sensor creates a gap, never zeros or interpolated values. Pause is an event.
- The original recorded file is read-only after Finish. Everything else (CSV, GPX, summaries) is derived and can be regenerated.
- Recording fields and summary metrics come from the user's activity profile and the shared metric registry, never hard-coded per screen.
- Touch targets at least 44 px; small text uses the muted token (#686D66), never lighter.
- Every new mapping, calculation or file format needs unit tests.
