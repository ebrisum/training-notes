import React, { createContext, useContext, useState } from "react";
import { Plus } from 'lucide-react-native';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as NativeText,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import type {
  TextProps,
  TextInputProps,
  StyleProp,
  ViewStyle,
  ScrollViewProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, tokens } from "./tokens";
import type { Palette } from "./tokens";
export { colors, tokens } from "./tokens";
export { designerTokens, derivedColors, designerFonts, useDesignerTheme } from "./designerTokens";
export type { DesignerPalette } from "./designerTokens";
export const useFontsLoaded = () => useContext(FontsContext);
const FontsContext = createContext(false);
export const FontProvider = FontsContext.Provider;
export function useTheme(): Palette {
  return useColorScheme() === "dark" ? colors.dark : colors.light;
}
export function RecordButton({ onPress, disabled = false, label = 'Record', variant = 'compact' }: { onPress: () => void; disabled?: boolean; label?: string; variant?: 'compact' | 'raised' }) {
  const theme = useTheme(); const raised = variant === 'raised';
  return <Pressable accessibilityRole="button" accessibilityLabel={label === 'Record' ? 'Record a session' : label} accessibilityHint="Open recording setup or return to your active session." accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [raised ? recordStyles.raised : recordStyles.compact, { backgroundColor: raised ? undefined : theme.forest, opacity: disabled ? tokens.opacity.disabled : pressed ? tokens.opacity.pressed : 1 }]}>
    <View style={raised ? [recordStyles.circle, { backgroundColor: theme.forest }] : undefined}><Plus accessible={false} color={theme.onAccent} size={raised ? tokens.size.title : tokens.layout.icon} strokeWidth={tokens.layout.stroke} /></View>
    <Text variant={raised ? 'small' : 'body'} numberOfLines={1} adjustsFontSizeToFit style={{ color: raised ? theme.forest : theme.onAccent }}>{label}</Text>
  </Pressable>;
}
const recordStyles = StyleSheet.create({ compact: { minHeight: tokens.layout.target, borderRadius: tokens.radius.button, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: tokens.space.sm, paddingHorizontal: tokens.space.md, paddingVertical: tokens.space.sm }, raised: { minWidth: tokens.layout.target, minHeight: tokens.layout.recordActionHeight, paddingTop: tokens.space.sm, alignItems: 'center', justifyContent: 'flex-start', gap: tokens.space.xs }, circle: { width: tokens.layout.recordDiameter, height: tokens.layout.recordDiameter, borderRadius: tokens.radius.round, alignItems: 'center', justifyContent: 'center' } });
type Variant = "body" | "small" | "caption" | "heading" | "title" | "session";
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
export function Screen({
  children,
  scroll = true,
  keyboard = false,
  safeBottom = false,
  scrollViewProps,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  keyboard?: boolean;
  safeBottom?: boolean;
  scrollViewProps?: Pick<
    ScrollViewProps,
    | "scrollEnabled"
    | "scrollEventThrottle"
    | "onScroll"
    | "onLayout"
    | "onContentSizeChange"
  > & { ref?: React.Ref<React.ComponentRef<typeof ScrollView>> };
}) {
  const theme = useTheme();
  return (
    <SafeAreaView
      edges={
        safeBottom
          ? ["top", "left", "right", "bottom"]
          : ["top", "left", "right"]
      }
      style={[styles.fill, { backgroundColor: theme.paper }]}
    >
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={keyboard && Platform.OS === "ios" ? "padding" : undefined}
      >
        {scroll ? (
          <ScrollView
            {...scrollViewProps}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        ) : (
          <View style={styles.fill}>{children}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
export function Button({
  label,
  onPress,
  secondary = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: secondary ? theme.paper : theme.forest,
          borderColor: theme.forest,
          opacity: disabled
            ? tokens.opacity.disabled
            : pressed
              ? tokens.opacity.pressed
              : 1,
        },
      ]}
    >
      <Text style={{ color: secondary ? theme.forest : theme.onAccent }}>
        {label}
      </Text>
    </Pressable>
  );
}
export function IconButton({
  label,
  onPress,
  children,
  filled = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  children: React.ReactNode;
  filled?: boolean;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        {
          backgroundColor: filled ? theme.forest : undefined,
          opacity: disabled
            ? tokens.opacity.disabled
            : pressed
              ? tokens.opacity.pressed
              : 1,
        },
      ]}
    >
      {children}
    </Pressable>
  );
}
export function Input(props: TextInputProps) {
  const theme = useTheme();
  const fonts = useContext(FontsContext);
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      {...props}
      onFocus={(event) => {
        setFocused(true);
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        props.onBlur?.(event);
      }}
      placeholderTextColor={theme.secondaryText}
      style={[
        styles.input,
        {
          color: theme.ink,
          backgroundColor: theme.surface,
          borderColor: focused ? theme.forest : theme.border,
          fontFamily: fonts ? tokens.font.body : undefined,
        },
        props.style,
      ]}
    />
  );
}
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.field}>
      <Text variant="small">{label}</Text>
      {children}
      {hint ? (
        <Text variant="small" muted>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}
export function FormError({ message }: { message: string | null }) {
  return message ? (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite">
      {message}
    </Text>
  ) : null;
}
export function ChoiceGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Text variant="small">{label}</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        style={styles.choices}
      >
        {options.map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: value === option.value, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.choice,
              {
                backgroundColor:
                  value === option.value ? theme.accentSurface : theme.paper,
                borderColor:
                  value === option.value ? theme.forest : theme.border,
                opacity: pressed ? tokens.opacity.pressed : 1,
              },
            ]}
          >
            <Text accent={value === option.value}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
export function Divider() {
  const theme = useTheme();
  return (
    <View
      style={{ height: tokens.layout.border, backgroundColor: theme.border }}
    />
  );
}
export function Tag({ children }: { children: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.tag, { backgroundColor: theme.accentSurface }]}>
      <Text variant="small">{children}</Text>
    </View>
  );
}
export function Status({
  title,
  message,
  retry,
}: {
  title: string;
  message?: string;
  retry?: () => void;
}) {
  return (
    <View style={styles.status}>
      <Text variant="heading">{title}</Text>
      {message && <Text muted>{message}</Text>}
      {retry && <Button label="Try again" onPress={retry} secondary />}
    </View>
  );
}
export function Loading() {
  const theme = useTheme();
  return (
    <View style={styles.status}>
      <ActivityIndicator
        color={theme.forest}
        accessibilityLabel="Loading local journal"
      />
      <Text muted>Opening your journal…</Text>
    </View>
  );
}
export function Header({
  title,
  action,
}: {
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <View style={styles.header}>
      <Text
        accessibilityRole="header"
        variant="title"
        style={styles.headerTitle}
      >
        {title}
      </Text>
      {action}
    </View>
  );
}
export function Section({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.section, style]}>{children}</View>;
}
export const sharedStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  fill: { flex: 1 },
  gap: { gap: tokens.space.lg },
  padded: { paddingHorizontal: tokens.space.xl },
  sectionHeading: { marginTop: tokens.space.xl, marginBottom: tokens.space.sm },
});
const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: {
    padding: tokens.space.xl,
    gap: tokens.space.xl,
    width: "100%",
    maxWidth: tokens.layout.contentMax,
    alignSelf: "center",
    paddingBottom: tokens.space.section,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.space.sm,
  },
  headerTitle: { flex: 1 },
  button: {
    minHeight: tokens.layout.target,
    borderWidth: tokens.layout.border,
    borderRadius: tokens.radius.button,
    paddingHorizontal: tokens.space.lg,
    paddingVertical: tokens.space.md,
    alignItems: "center",
    justifyContent: "center",
  },
  iconButton: {
    minWidth: tokens.layout.target,
    minHeight: tokens.layout.target,
    borderRadius: tokens.radius.button,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    minHeight: tokens.layout.search,
    borderWidth: tokens.layout.border,
    borderRadius: tokens.radius.button,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.md,
    fontSize: tokens.size.body,
  },
  tag: {
    alignSelf: "flex-start",
    paddingHorizontal: tokens.space.sm,
    paddingVertical: tokens.space.xs,
    borderRadius: tokens.radius.tag,
  },
  status: { paddingVertical: tokens.space.xl, gap: tokens.space.lg },
  section: { gap: tokens.space.md },
  field: { gap: tokens.space.sm },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
  choice: {
    minHeight: tokens.layout.target,
    borderWidth: tokens.layout.border,
    borderRadius: tokens.radius.button,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.md,
    alignItems: "center",
    justifyContent: "center",
  },
});
