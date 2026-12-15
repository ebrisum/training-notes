import type { ConfigContext, ExpoConfig } from "expo/config";

export default function trainingNotesConfig({ config }: ConfigContext): ExpoConfig {
  const resolved: ExpoConfig = { ...config, name: config.name ?? "Training Notes", slug: config.slug ?? "training-notes" };
  const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_CALENDAR_IOS_CLIENT_ID;
  const suffix = ".apps.googleusercontent.com";
  if (!iosClientId?.endsWith(suffix)) return resolved;
  return {
    ...resolved,
    plugins: [...(config.plugins ?? []), ["@react-native-google-signin/google-signin", {
      iosUrlScheme: `com.googleusercontent.apps.${iosClientId.slice(0, -suffix.length)}`,
    }]],
  };
}
