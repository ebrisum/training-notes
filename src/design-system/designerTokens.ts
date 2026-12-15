import { useColorScheme } from "react-native";
import { derivedColors, designerTokens } from "./designerTokenValues";

export { derivedColors, designerTokens };

export type DesignerPalette = {
  readonly [K in keyof typeof designerTokens.color]: (typeof designerTokens.color)[K] extends readonly string[] ? readonly string[] : string;
} & { readonly [K in keyof typeof derivedColors]: string } & { readonly dark: boolean };

const light: DesignerPalette = { ...designerTokens.color, ...derivedColors, dark: false };

/** Dark variant derived from the app's existing dark Modern Analog palette (tokens.json defines light only). */
const dark: DesignerPalette = {
  ...light,
  ink: "#E8E6DC", muted: "#A3A69D", ground: "#20231F", surface: "#292D27", line: "#393E36", divider: "#33372F",
  control: "#4A5046", accent: "#91A68D", accentPressed: "#B4C4B0", accentSoft: "#343D32", series: ["#91A68D", "#5F7563"],
  draftBg: "#2F2B20", draftBadgeBg: "#4A3F25", draftText: "#E2C98F", disabledBg: "#2C302A", disabledText: "#7D8178",
  inkSoft: "#C9C7BE", inkMid: "#B8B6AD", segment: "#30342E", quote: "#30342E", dashed: "#5A5F55", disabledBorder: "#454A42",
  draftIcon: "#E2C98F", seriesSoft: "#5F7563", fillSoft: "#3A4638", onAccent: "#20231F", faint: "#A3A69D", dark: true,
};

export function useDesignerTheme(): DesignerPalette {
  return useColorScheme() === "dark" ? dark : light;
}

export const designerFonts = {
  display: "SourceSerif4_400Regular",
  regular: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
} as const;
