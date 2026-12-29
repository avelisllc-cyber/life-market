import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Capacitor configuration for life-market.
 *
 * NOTE: This is the local/LAN testing configuration. `server.url`, deep links,
 * and final production/CORS settings will be wired only in the final phase once
 * the live domain is ready. Do NOT add a live server.url yet.
 */
const capacitorConfig: CapacitorConfig = {
  appId: "com.avelis.lifemarket",
  appName: "lifemarket",
  webDir: "public",
 
  // webDir points at the exported static folder. For Next.js SSR/API routes the
  // real workflow uses the `.next`/standalone output in a later phase; "public"
  // is a temporary placeholder for local/hybrid setup as requested.

  ios: {
    // Safe area / content inset handling: let the WebView respect the notch and
    // home indicator rather than overlaying it.
    contentInset: "automatic",
  },

  android: {
    // Status bar control stays in the app rather than a native toolbar.
    // (Color/style is handled via @capacitor/status-bar at runtime.)
    webContentsDebuggingEnabled: false,
  },

  plugins: {
    StatusBar: {
      // Defaults; visibility/style is set at runtime via the StatusBar plugin.
      available: true,
    },
    SplashScreen: {
      // Defaults; launch background/duration can be tuned per platform later.
      launchAutoHide: true,
    },
  },
};

export default capacitorConfig;
