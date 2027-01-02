import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import { Suspense } from "react";
import AdminAwareShell from "./admin-aware-shell";
import LanguageProvider from "./language-provider";
import SiteFooter from "./site-footer";
import PlatformNotices from "./platform-notices";
import OnboardingFlow from "./onboarding-flow";
import { ONBOARDING_SCRIPT } from "./onboarding-skip";
import MobileBottomNav from "./mobile-bottom-nav";
import DeviceDataGuard from "./device-data-guard";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "LifeCrew — Local Home Pros",
  description:
    "Verified Los Angeles home service pros by ZIP code: cleaning, HVAC, plumbing, electrical & EV charger, handyman and junk removal — with transparent fees and CSLB license badges.",
  applicationName: "LifeCrew",
  openGraph: {
    title: "LifeCrew — Local Home Pros",
    siteName: "LifeCrew",
  },
  appleWebApp: {
    title: "LifeCrew",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: true,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${plusJakartaSans.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: ONBOARDING_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col overflow-x-clip bg-slate-50 text-slate-900 antialiased max-md:pb-24">
        <DeviceDataGuard />
        <LanguageProvider>
        <OnboardingFlow />
        <PlatformNotices />
        <Suspense
          fallback={<div role="status" aria-label="Loading" className="min-h-48" />}
        >
          <AdminAwareShell>{children}</AdminAwareShell>
        </Suspense>
        <SiteFooter />
        <Suspense fallback={null}>
          <MobileBottomNav />
        </Suspense>
        </LanguageProvider>
      </body>
    </html>
  );
}

