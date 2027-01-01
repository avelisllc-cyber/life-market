import type { CapacitorConfig } from "@capacitor/cli";
import { existsSync } from "node:fs";
import { join } from "node:path";

// The Capacitor CLI does not read .env files itself. Shell variables win over
// .env.local, which wins over .env.
for (const file of [".env.local", ".env"]) {
  const path = join(__dirname, file);
  if (existsSync(path)) process.loadEnvFile(path);
}

/**
 * Capacitor configuration for life-market.
 *
 * The WebView loads the live Next.js app from `CAPACITOR_SERVER_URL` (for example
 * https://<your-app>.vercel.app). Set it in the shell or in a `.env` file before
 * running `npx cap sync`. When unset, `server.url` is omitted and the WebView falls
 * back to the bundled `webDir` (the static files in `public`).
 */
const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim();
if (!serverUrl) {
  console.warn("CAPACITOR_SERVER_URL is not set: the app will only show the static loading page in public/.");
}

// Plain HTTP is only allowed for local development hosts (Android emulator
// loopback 10.0.2.2 and localhost). Any other URL keeps cleartext disabled.
const isLocalHttpUrl = (url: string): boolean =>
  /^http:\/\/(10\.0\.2\.2|localhost)(:\d+)?(\/|$)/i.test(url);

const capacitorConfig: CapacitorConfig = {
  appId: "com.avelis.lifemarket",
  appName: "LifeCrew",
  webDir: "public",
  server: {
    // Explicit https origin for the Android WebView (Capacitor default, pinned here).
    androidScheme: "https",
    ...(serverUrl
      ? {
          url: serverUrl,
          cleartext: isLocalHttpUrl(serverUrl),
        }
      : {}),
  },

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
      // Native splash matches the LifeCrew web background and shows no spinner or delay.
      launchShowDuration: 0,
      launchAutoHide: true,
      backgroundColor: "#FAF8F5",
      showSpinner: false,
    },
  },
};

export default capacitorConfig;
