# Dashboard layout and widget behaviour

Journal remains default. Optional dashboards are reached from Journal or Library; pin a shortcut or explicitly opt into a dashboard as launch screen. No mandatory onboarding or dashboard.

## Grid contract
Phone: 4 logical columns; permitted sizes small 2x1, medium 2x2, wide 4x1, large 4x2, extended 4x3. Integer coordinates x,y start at zero. Fixed logical row height proposed 96 dp, gap 8 dp, outer padding 24 dp. Width calculated from available space. No overlap, no out-of-bounds placement, no negative coordinates. Each module has exactly one placement per dashboard; duplicate a module with a new ID to show it twice. Keep module definition separate from placement. Tablet may render two independent 4-column lanes later; do not change persisted phone grid. At large accessibility text sizes, offer a full-width ordered list fallback; preserve original grid.

## Editing
Long press or visible Edit action enters edit mode. Drag widget by handle; snap to cells. Resize handles snap to renderer-supported dimensions. Preview ghost rectangle and insertion position. Collision: dragged widget takes target cells, displaced widgets reflow in stable prior reading order (y,x,id) to first free position scanning top-to-bottom, left-to-right, retaining size. Preview same algorithm as commit. If no valid layout, revert and explain. Compact only on explicit action; preserve intentional gaps. Cancel restores previous layout; Done saves atomically; undo last action. Provide accessible move up/down, size picker and remove actions. Scroll normally outside edit mode; edge auto-scroll during drag. Drag/resize state must not rerun analytics.

## Responsive content
Small: title, primary value, unit; medium: value and mini chart; wide: summary and compact context; large: full axes and sample information; extended: extra rows/details. Supported sizes declared by renderer registry; never squeeze a table or scatter into small. Tap opens full analysis with filters, included records, methodology and coverage. Always indicate missing data. Theme tokens, motion and touch targets from DESIGN.md; no arbitrary per-module styling. Respect reduced motion and screen readers.

## Persistence
Dashboard stores module snapshots and placements; app-local IDs generated on install. Editing another dashboard never changes an existing snapshot. Layout-only edits do not invalidate calculations. Removing a widget does not remove training records; optional saved module library can retain recipe. Export current layout, excluding user account IDs, sync state and results. Validate bounds, unique IDs, placement references, no collision, size compatibility; JSON schema alone cannot enforce these cross-field rules.
