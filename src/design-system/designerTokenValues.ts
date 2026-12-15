/* Plain token values (no React Native imports) so tests and tools can read them. */

/**
 * Dashboard designer theme. Single source: docs/dashboard-designer/tokens.json (kept in sync by
 * tests/dashboard-designer.test.ts). `derived` values are taken verbatim from the reference screens
 * where tokens.json has no name for them. Components never hard-code hex values.
 */
export const designerTokens = {
  color: {
    ink: "#1E221F",
    muted: "#686D66",
    ground: "#F4F1EA",
    surface: "#FAF8F3",
    line: "#DDD8CC",
    divider: "#E4DFD4",
    control: "#CFCABE",
    accent: "#3D5A47",
    accentPressed: "#2A4033",
    accentSoft: "#E3E8E1",
    series: ["#3D5A47", "#8FA594"],
    reference: "#A9822F",
    draftBorder: "#A9822F",
    draftBg: "#FBF6EA",
    draftBadgeBg: "#F1E4C6",
    draftText: "#6B4E12",
    error: "#9B3B2E",
    disabledBg: "#EEEBE3",
    disabledText: "#8F928A",
    ramp: ["#E3E8E1", "#C9D3CA", "#8FA594", "#5C7764", "#2F4838"],
  },
  font: { display: "Source Serif 4", body: "Inter", mono: "JetBrains Mono" },
  type: {
    screenTitle: { family: "display", size: 31, weight: 400 },
    moduleTitle: { family: "body", size: 12.5, weight: 600 },
    moduleSubtitle: { family: "body", size: 11, weight: 400, color: "muted" },
    label: { family: "body", size: 10.5, weight: 400, uppercase: true, tracking: 0.05 },
    valueS: { family: "body", size: 30, weight: 500 },
    valueT: { family: "body", size: 24, weight: 500 },
    valueL: { family: "body", size: 40, weight: 500 },
  },
  grid: {
    phone: { columns: 2, rowHeight: 84, gap: 8, padding: 16 },
    tablet: { columns: 4, rowHeight: 84, gap: 10, padding: 24 },
  },
  card: { radius: 10, paddingX: 12, paddingY: 11, border: 1, selectedBorder: 2, selectedRing: "rgba(61,90,71,0.16)" },
  motion: { fadeMs: 200 },
  limits: { modulesPerDashboard: 24, xlPerDashboard: 2, seriesPerModule: 3, titleMax: 32, draftsWaiting: 3, draftExpiryDays: 7, fixAttempts: 3, sandboxCodeKb: 64, sandboxRenderMs: 150 },
  sizes: {
    S: { phone: [1, 1], tablet: [1, 1] },
    W: { phone: [2, 1], tablet: [2, 1] },
    T: { phone: [1, 2], tablet: [1, 2] },
    L: { phone: [2, 2], tablet: [2, 2] },
    XL: { phone: [2, 2], tablet: [4, 2] },
  },
} as const;

/** Colours used by the reference screens that tokens.json does not name. */
export const derivedColors = {
  inkSoft: "#3B403A",
  inkMid: "#4A4F49",
  segment: "#E9E5DC",
  quote: "#EDE9E0",
  dashed: "#BDB7A8",
  disabledBorder: "#D4CFC3",
  draftIcon: "#7A5A16",
  seriesSoft: "#B7C3B9",
  fillSoft: "#DCE3DC",
  onAccent: "#FFFFFF",
  faint: "#6E726B",
} as const;
