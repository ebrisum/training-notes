# Wave 3 software evidence

The optional dashboard and manual threshold checks are integrated in source. Library opens the dashboard and existing permanent navigation stays available. This report covers software and source review. Native layout, assistive interaction, offline restore and installation require a target-device check.

- One versioned metric registry evaluates the existing scalars and the added session-power and session-heart-rate series. The dashboard calculates its visible outputs from the same bounded input snapshot and shows paired charts with separate W and bpm labels. The reusable mean paired power/heart-rate output joins by session ID and revision. Missing and zero-denominator pairs do not manufacture a value. The ratio describes reported session averages, with no stream-efficiency inference.
- Layout and filters are independently revisioned from metric definitions. Widgets name exact immutable module versions. Four-column geometry, supported sizes and stable collision reflow use shared validation. The editor exposes labeled move, size, remove, undo, cancel and confirm actions, with an ordered view for narrow or large-text layouts. Removing a placed widget leaves the metric available. Dashboard date and sport filters are detached from a previously selected threshold context.
- The reusable threshold panel works from Metrics and directly from a dashboard scalar. It validates a pinned metric/version, unit, threshold, window and minimum evidence before reading. Missing, stale, truncated and mismatched evidence produce explicit non-match states. This Wave 3 path evaluates without proposing or changing a training plan.

| Acceptance | Software evidence |
|---|---|
| T05 | One bounded request resolves both series and the named ratio. At equal chart timestamps distinct session IDs remain separate. Axis units, missing observations and paired eligibility are covered. |
| T06 | Incompatible grains and units, malformed or excessive layout, duplicate sample keys and incomplete snapshots fail closed. Existing scalar catalogs retain versioned definitions and cannot replace reserved shipped seeds. |
| T07 | Compare-and-save keeps the original dashboard snapshot and rejects stale writes. Reopening its revision store through a test file adapter preserves the saved view or widget removal. Tests cover dimensions, overlap and deterministic collision priority. |
| T08 | A manual check reads the selected pinned scalar and detached context. The same threshold path handles all origins and reports evidence without an adjustment write. |

Independent Wave 3 technical source review passed 14 targeted series, layout, dashboard and threshold tests after fixes for exact pins, date/sport filtering, reusable threshold selection and seed protection. Lead follow-up repaired stale-layout discard/reload and duplicate action labels. UI source review corrected chart labels, sample counts, read-only empty states and the large-text fallback. All 14 targeted tests passed again. The editor uses accessible snapped move and size controls. Native accessibility, gestures and storage behavior remain unverified.

Wave 4 consumes the pinned read-only threshold result through its own event and approval path. Wave 5 package installation keeps dashboard state, analytical definitions and rule activation distinct.
