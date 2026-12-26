# Life Market — Mobil 5/5: Local Testing, Signing Prep & Live-URL Handoff

> `server.url` remains **disabled**. Nothing below applies it. This is a
> pre-store / pre-production handoff document for Avelis LLC (Los Angeles scope).

Verification status (run before any store submission):

- TypeScript: `npx tsc --noEmit` → OK
- ESLint: `npx eslint app/page.tsx lib/dataService.ts app/layout.tsx capacitor.config.ts` → OK
  (Note: `app/globals.css` is intentionally omitted — it is a CSS file and eslint-config-next
  warns "no matching configuration supplied" when it is passed explicitly. Use stylelint or
  the Next.js build for CSS validation instead.)
- `npm run build` → OK
- `npx cap sync` → **BLOCKED** by the `webDir: "public"` placeholder: it requires
  `public/index.html`, which does not exist for this Next.js server app. Resolve
  in the final phase by pointing `webDir` at a real build output (see §3).

---

## 1. Local testing & verification checklist (local/LAN, before server.url)

Run the web app first (`npm run dev`, and LAN via the printed network URL) and
the native shell separately.

### Homepage / Categories UI
- [ ] Homepage loads; hero renders with `/hero-la-pro.jpg`, white gradient, and
      the technician on the right is sharp (no blur/opacity haze).
- [ ] Hero subtitle stays readable; no orphaned words at common widths.
- [ ] "Categories" grid: cards are pale gray (`bg-slate-50/90`), gradient
      squircle icons render, price labels are `text-base sm:text-lg` emerald-500,
      "0 pros available" is muted (`text-slate-400`).
- [ ] Tapping a category filters the pro list; ZIP search validates LA zips and
      shows slot/availability results; clearing filters resets.
- [ ] "Explore Home Project" cards use `/home-cleaning.jpg`, `/plumbing.jpg`,
      `/tv-mounting.jpg` with `object-cover object-top` and equal heights.

### Next.js 16.5.1 image rendering
- [ ] `next build` passes with no "Could not validate … images.localPatterns"
      errors. **No query strings** (`?v=`) anywhere in image `src` (the earlier
      `/plumbing.jpg?v=2` was reverted to `/plumbing.jpg`).
- [ ] `<Image>` sizes/`fill` behave; no 404s for the three project images.

### Supabase auth / booking slot-conflict handling
- [ ] Sign in / sign out; session persists across reload; OAuth/magic-link
      redirect returns to `/auth/callback` and lands on the app.
- [ ] Create a booking hold; confirm it expires (`expire-holds` cron path) and
      that a concurrent booking for the same slot/date/time surfaces the
      "slot not available" conflict instead of double-booking.
- [ ] Pending → Pro confirmation → completion flows persist locally and to
      Supabase; missing/RLS-denied rows degrade gracefully (local mode).

### Stripe checkout / webhooks
- [ ] Test-mode checkout: `success_url` / `cancel_url` built from
      `NEXT_PUBLIC_APP_URL` (`/api/checkout/route.ts` lines ~116-117).
- [ ] Webhook `/api/stripe/webhook/route.ts` verifies the Stripe signature with
      `STRIPE_WEBHOOK_SECRET`; handle payment/intent events idempotently.
- [ ] Use Stripe CLI (`stripe listen --forward-to …/api/stripe/webhook`) to
      exercise events locally; confirm booking status/payment transitions.
- [ ] No real keys committed; secrets only in `.env` (gitignored).

### Native/LAN smoke
- [ ] `npx cap sync android ios` succeeds **once** a web build with `index.html`
      exists (currently blocked — see §3).
- [ ] App launches, header/nav avoid the notch, bottom bars clear the home
      indicator (safe-area utilities applied).
- [ ] Camera live-selfie flow (web getUserMedia) prompts and captures on device.

---

## 2. Signing & store readiness (Avelis LLC / Los Angeles)

### Android
- Keystore/release signing **placeholders** (create in a secure location, NOT in
  repo):
  - Keystore: `keytool -genkeypair -v -keystore lifemarket-release.keystore -alias lifemarket -keyalg RSA -keysize 2048 -validity 10000`
  - Store `storeFile`/`storePassword`/`keyAlias`/`keyPassword` in `~/.gradle/gradle.properties` or CI secrets — never commit.
  - `android/app/build.gradle`: wire `signingConfigs.release` from those env/properties; set `buildTypes.release.signingConfig`.
  - Version: bump `versionCode`/`versionName` per release; package = `com.avelis.lifemarket`.
- Target a current Android SDK/edge-to-edge; verify `INTERNET` (and `CAMERA` for the web selfie flow) are declared (already present).
- Produce AAB for Play; test internal/app-testing track.

### iOS
- Bundle ID: `com.avelis.lifemarket`; display name: `lifemarket`.
- Provisioning: Apple Developer account → App ID `com.avelis.lifemarket` →
  Development + Distribution provisioning profiles (push not used; camera only).
- Signing: Xcode "Automatically manage signing" with the team (Avelis LLC); set
  bundle/team in the project. Build an `.ipa`/archive for TestFlight.
- `NSCameraUsageDescription` is set (already added). No location/notice
  usage descriptions needed (not used).

### Legal / compliance checklist (Avelis LLC, Los Angeles)
- [ ] **Privacy Policy** — collect: account/email, booking & address/ZIP,
      payment (Stripe, no card data stored), live selfie + government ID for
      pro onboarding, message contents. State retention, sharing (Stripe,
      Supabase, email provider), rights, and contact (support@avelisllc.com).
- [ ] **Terms of Service** — platform role (marketplace; Avelis is not a party
      to the service agreement between customer and pro), acceptable use,
      pro onboarding/verification (CSLB where applicable), limitations.
      **Explicitly avoid escrow terminology** — do not describe payments held
      in escrow; describe the actual payment/fee model per `lib/payout` and
      checkout (platform fee + protection fee).
- [ ] **Refund / cancellation disclosures** — refund/cancel windows, who is
      eligible, how requests are submitted (dispute center), and any
      cancellation fee behavior; align with actual booking/payout logic.
- [ ] **Only actually used permissions**: Android `INTERNET` + `CAMERA`
      (web selfie); iOS `NSCameraUsageDescription`. No location/notification
      permissions are requested (not used).
- [ ] CSLB/licensing disclosures for regulated trades (HVAC/plumbing/electrical)
      and the existing background-check/insurance disclosures.
- [ ] California-specific notices: CCPA/CPRA "Do Not Sell/Share" (if applicable),
      and any required local business disclosures.

---

## 3. Final live-URL handoff guide (NOT applied yet)

When the production domain (e.g. `https://lifemarket.…`) is live:

1. **Set the app URL** (env, not `capacitor.config.ts`): set
   `NEXT_PUBLIC_APP_URL=https://<domain>` so Stripe `success_url`/`cancel_url`
   (`/api/checkout/route.ts`) use the live origin.
2. **`server.url` (Capacitor):** only in the final phase, add to
   `capacitor.config.ts`:
   ```ts
   server: {
     url: "https://<domain>",
     cleartext: false,
   }
   ```
   (Keep `webDir`/native sync working; test LAN first, then switch.)
3. **Deep links / Universal Links & App Links:**
   - iOS: Associated Domains entitlement (`applinks:<domain>`) + `apple-app-site-association` at the domain root.
   - Android: `intent-filter` with `android:autoVerify="true"` + `assetlinks.json` at the domain root; update `AndroidManifest.xml`.
4. **CORS / origins:** allow the production origin (and localhost/LAN for dev)
   in Supabase auth redirects, any API CORS, and Stripe webhook endpoint
   (`https://<domain>/api/stripe/webhook`). Register the live webhook in Stripe
   with `STRIPE_WEBHOOK_SECRET`.
5. **Stripe return URLs:** confirm `success_url`/`cancel_url` point to the live
   origin; configure live webhook endpoint and swap to live keys.
6. **Sync & release:** point `webDir` at the built web output (e.g. standalone
   export/artifact containing `index.html`), run `npx cap sync android ios`,
   then build signed Android AAB / iOS archive for TestFlight/Play.

Do **not** enable `server.url` or change Stripe/API/booking logic until the
domain is live and the above is tested.

---

## Remaining blockers
- `npx cap sync` blocked by `webDir: "public"` lacking `index.html` (needs a
  real web build output; no `output: 'export'` per constraints).
- Xcode not installed (iOS builds require macOS + Xcode).
- Android release keystore and iOS provisioning profiles not yet created
  (placeholders/documentation only; no secrets in repo).
- `@capacitor/assets` not installed; custom icon/splash generation deferred.
