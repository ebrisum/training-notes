# Foundation presentation decisions

The supplied Modern Analog HTML and PNG screens are visual references. DESIGN.md governs tokens. The user's phase-one scope excludes the working sensor, health, analytics and AI examples shown in those references; none is advertised as connected or usable.

Journal follows the reference's 24-unit gutters, paper background, Lora headings, Inter functional text, flat divided rows, left date column and three permanent tabs. Fonts are bundled locally and platform fallbacks render while loading. Light and dark palettes follow the supplied values. Synthetic examples are explicitly labeled in Journal, Calendar, Library and entry detail.

Contrast review retains the specified Graphite token for non-text usage and adds a central light-mode secondaryText token (#6B6E66). The supplied Graphite on Paper measures 4.14:1, below the 4.5:1 normal-text target; secondaryText measures 4.67:1. Forest on Paper measures 6.99:1; dark-mode secondary text on Paper measures 5.75:1. No feature-specific colors are used.

Screens consume an injected JournalPort through AppProvider. File and database adapters are composed outside presentation. Calendar date arithmetic uses UTC for date-only values so month grids do not shift with timezone or daylight saving time. Session grouping uses the record's preserved local date. Screens contain interaction and presentation state only; pure calendar transforms and domain formatting are separate.

Journal provides loading, failure with retry, empty, search-empty and populated states. Entry detail displays personal notes and provenance. The plus action explains the later creation phase. The Library shows actual local storage information instead of fake device connections. Calendar displays historical entry markers only; missing days are not labeled rest days.

Accessibility: native scrolling and safe areas, scalable text, labeled controls, text markers in addition to color, minimum 48-unit button targets, no decorative animations. The calendar uses a full-width date list when accessibility scaling exceeds 1.3 or seven columns would yield targets narrower than 48 units. Real device font, screen-reader, large-text and keyboard checks remain part of native verification.

React review: functional components and correctly ordered hooks; data loading effect ignores stale completions; retry originates in an event handler; derived search/calendar data is outside persistence orchestration; Journal uses a virtualized SectionList; stable record keys; no speculative memoization or new web styling dependencies. The architecture's public barrels take precedence over the React skill's generic barrel-import advice. Native screenshots and device interaction could not be inspected by the presentation agent; no visual runtime pass is claimed here.

