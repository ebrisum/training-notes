import React, { createContext, useContext } from "react";
import { Platform, Text as NativeText, useColorScheme } from "react-native";
import type { TextProps } from "react-native";
import { colors, tokens } from "./tokens";
import type { Palette } from "./tokens";
const FontsContext = createContext(false);
export const useFontsLoaded = () => useContext(FontsContext);
export const FontProvider = FontsContext.Provider;
export function useTheme(): Palette {
  return useColorScheme() === "dark" ? colors.dark : colors.light;
}
export type Variant = "body" | "small" | "caption" | "heading" | "title" | "session" | "label";
export function Text({
  variant = "body",
  muted = false,
  accent = false,
  style,
  ...props
}: TextProps & { variant?: Variant; muted?: boolean; accent?: boolean }) {
  const theme = useTheme();
  const fonts = useContext(FontsContext);
  const display = variant === "title" || variant === "session";
  return (
    <NativeText
      {...props}
      style={[
        {
          color: accent
            ? theme.forest
            : muted
              ? theme.secondaryText
              : theme.ink,
          fontSize: tokens.size[variant],
          fontFamily: fonts
            ? display
              ? tokens.font.display
              : variant === "heading" || variant === "caption"
                ? tokens.font.medium
                : tokens.font.body
            : display
              ? Platform.select({
                  ios: "Georgia",
                  android: "serif",
                  default: "serif",
                })
              : undefined,
          fontVariant: ["tabular-nums"],
        },
        style,
      ]}
    />
  );
}
