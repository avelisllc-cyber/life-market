import type { NextConfig } from "next";

// No script, style or connect rules: Stripe, Supabase, fonts and the Android
// WebView work as before.
const securityHeaders = [
  // Other sites cannot put this site in a frame.
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The Pro identity selfie uses the camera.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  // Not in development, where the site is served over plain HTTP.
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000" }]
    : []),
];

const nextConfig: NextConfig = {
  /* config options here */
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  // The Android emulator reaches the host's dev server through this address.
  allowedDevOrigins: ["10.0.2.2"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
