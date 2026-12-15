# Wave 2 software evidence

The local metric registry and workout planning are integrated in source. Users can open Metrics and Power targets and workouts from Library, and open workouts for the selected day from Calendar. Journal, Calendar and Library remain the permanent tabs. Device acceptance remains open.

- The registry validates native, manual, imported and draft-origin definitions through one bounded scalar expression graph. Formula references pin exact versions. Results report measurement coverage, contributing row count and explicit missing, insufficient, stale or invalid states. The metric editor supports four session summaries and same-unit addition, subtraction and division of saved metric versions. The richer expression grammar is validated by the same service. No import or MCP transport has been connected to it.
- Manual session forms accept optional average power and heart rate. GPX-only observations still leave these values unknown. The metric data port exposes only an allowlisted local summary and omits raw GPX, notes and filenames.
- Power targets have immutable watt versions. Workout preview resolves each fixed or linked block and displays its watts before confirmation. Scheduled edits can keep earlier version references. Completion preserves the exact scheduled prescription and previous plan revisions. Planning state does not manufacture a recorded training session.
- Metric and training configuration use separate revision directories and a single writer per directory. An optimistic save leaves history intact. Test doubles and disk adapters cover stale writes and reopen behavior. Long-term compaction and native crash durability have not been verified.

Independent technical source review passed after focused repairs. The initial review identified a missing formula authoring path, a workout revision that silently unlinked a power target, and personal inputs that could never populate average power or heart rate. All three paths were corrected. The re-review found a minor label issue after changing fixed watts, and the label now uses the saved target value.

`npm.cmd run check` passed with 55 tests, strict TypeScript, ESLint and boundary checks after the functional repairs. The regression suite includes one shared evaluator across origins, invalid graph and unit rejection, missing/truncated inputs, exact workout prescription history, and a temporary disk reopen exercise. Native UI, installation and offline restart still require target-device evidence.

Wave 3 planning and independent dashboard layout work are in progress. T04/T06 have current software evidence within the scalar scope. T14/T17 native checks and the later rule, module, package and MCP scenarios remain open. Existing EAS preview jobs target the earlier Wave 1 source.
