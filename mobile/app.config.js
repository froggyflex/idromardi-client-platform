module.exports = ({ config }) => {
  if (process.env.EAS_BUILD === "true" && ![process.env.EXPO_PUBLIC_PORTAL_API_URL, process.env.EXPO_PUBLIC_PORTAL_WEB_URL]
    .every(value => value?.startsWith("https://"))) {
    throw new Error("Configura gli indirizzi HTTPS del portale nell’ambiente EAS.");
  }
  const variant = process.env.APP_VARIANT;
  if (!variant || variant === "production") return config;
  if (variant !== "development" && variant !== "staging") throw new Error("APP_VARIANT non valida");
  return {
    ...config,
    name: variant === "staging" ? "Autolettura Test" : "Autolettura Dev",
    ios: { ...config.ios, bundleIdentifier: config.ios.bundleIdentifier + "." + variant },
    android: { ...config.android, package: config.android.package + "." + variant },
  };
};
