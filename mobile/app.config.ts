import type { ConfigContext, ExpoConfig } from "expo/config";

// Dynamic Expo config: injects the Android Google Maps API key from env at build/prebuild time.
export default ({ config }: ConfigContext): ExpoConfig => {
  const base = require("./app.json").expo as ExpoConfig;
  const androidMapsKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY?.trim() || undefined;

  const filteredPermissions = (base.android?.permissions ?? []).filter(
    (perm) => perm !== "ACCESS_BACKGROUND_LOCATION" && perm !== "FOREGROUND_SERVICE"
  );

  const plugins = (base.plugins ?? []).map((plugin) => {
    if (Array.isArray(plugin) && plugin[0] === "expo-location") {
      return [
        "expo-location",
        {
          locationWhenInUsePermission:
            "SHEild AI needs your location while using the app to share your coordinates with guardians during emergencies or when you enable location sharing.",
          isAndroidBackgroundLocationEnabled: false,
          isAndroidForegroundServiceEnabled: false,
        },
      ];
    }
    return plugin;
  });

  return {
    ...base,
    android: {
      ...base.android,
      permissions: filteredPermissions,
      config: {
        ...(base.android?.config ?? {}),
        googleMaps: {
          apiKey: androidMapsKey,
        },
      },
    },
    plugins,
  };
};
