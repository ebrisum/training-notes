import React from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { Lora_400Regular } from "@expo-google-fonts/lora/400Regular";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider } from "../src/presentation";
import { FontProvider, useTheme } from "../src/design-system";
import { initializeRuntime } from "../src/composition";
export default function RootLayout() {
  const [loaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Lora_400Regular,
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
            <Stack.Screen name="calendar-exchange" />
            <Stack.Screen name="settings-detail" />
            <Stack.Screen name="session-map" />
            <Stack.Screen name="journal-files" />
          </Stack>
        </AppProvider>
      </FontProvider>
    </SafeAreaProvider>
  );
}
