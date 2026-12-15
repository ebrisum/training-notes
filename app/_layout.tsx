import React from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { SourceSerif4_400Regular } from "@expo-google-fonts/source-serif-4/400Regular";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/presentation";
import { FontProvider, useTheme } from "../src/design-system";
import { initializeRuntime } from "../src/composition";
export default function RootLayout() {
  const [loaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    JetBrainsMono_400Regular,
    Inter_600SemiBold,
    SourceSerif4_400Regular,
  });
  const theme = useTheme();
  return (
    <SafeAreaProvider>
      <FontProvider value={loaded}>
        <AppProvider initialize={initializeRuntime}>
          <StatusBar style="auto" />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: theme.paper },
            }}
          >
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="entry/[id]" />
            <Stack.Screen name="metrics" />
            <Stack.Screen name="training" />
            <Stack.Screen name="dashboard" />
            <Stack.Screen name="rules" />
            <Stack.Screen name="recipes" />
            <Stack.Screen name="ai-guide" />
            <Stack.Screen name="recording" />
            <Stack.Screen name="sensors" />
            <Stack.Screen name="record-settings" />
            <Stack.Screen name="calendar-exchange" />
            <Stack.Screen name="settings-detail" />
            <Stack.Screen name="session-map" />
            <Stack.Screen name="journal-files" />
            <Stack.Screen name="session-data" />
            <Stack.Screen name="designer" />
            <Stack.Screen name="designer-add" />
            <Stack.Screen name="designer-builder" />
            <Stack.Screen name="designer-draft" />
            <Stack.Screen name="designer-templates" />
            <Stack.Screen name="designer-ai" />
            <Stack.Screen name="designer-gallery" />
            <Stack.Screen name="designer-history" />
            <Stack.Screen name="designer-saves" />
            <Stack.Screen name="dashboards-classic" />
          </Stack>
        </AppProvider>
      </FontProvider>
    </SafeAreaProvider>
  );
}
