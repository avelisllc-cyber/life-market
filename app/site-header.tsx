'use client';

import type { MouseEvent } from "react";
import Link from "next/link";
import HeaderActions from "./header-actions";
import LanguageSwitcher from "./language-switcher";
import { BrandWordmark } from "./brand-wordmark";

function closeOverlaysForHome(event: MouseEvent<HTMLAnchorElement>) {
  event.stopPropagation();
  window.dispatchEvent(new CustomEvent("life-market:close-admin-console"));
  window.dispatchEvent(new CustomEvent("life-market:close-pro-onboarding"));
  window.dispatchEvent(new CustomEvent("life-market:close-auth-modal"));
  window.dispatchEvent(new CustomEvent("life-market:close-pro-dashboard"));
}

export default function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 max-md:pt-[max(env(safe-area-inset-top,0px),8px)] md:pt-[max(env(safe-area-inset-top,0px),28px)] shadow-[0_4px_20px_-14px_rgba(15,23,42,0.28)] backdrop-blur-xl">
      <div className="mx-auto flex min-h-[64px] w-full max-w-7xl min-w-0 items-center justify-between gap-2 px-3 md:h-[68px] sm:gap-4 sm:px-6">
        <Link href="/" onClick={closeOverlaysForHome} className="flex min-w-0 flex-1 items-center gap-0" aria-label="LifeCrew — home">
          <div className="h-16 w-16 md:h-20 md:w-20 shrink-0 flex items-center justify-center overflow-visible">
            <img src="/images/life-market-mark.webp" alt="LifeCrew" className="h-full w-full object-contain" />
          </div>
          <span className="-ml-1.5 md:-ml-2 flex min-w-0 flex-col items-start leading-tight md:block">
            <span className="flex min-w-0 items-center gap-1.5 md:gap-2">
              <span className="font-heading block whitespace-nowrap text-xs font-bold tracking-[-0.045em] text-slate-900 sm:text-base md:text-[21px] md:font-extrabold">
                <BrandWordmark />
              </span>
              <span className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-emerald-100 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-emerald-800 sm:text-[11px] md:text-[9px] md:px-2">
                <span className="sm:hidden">LA</span>
                <span className="hidden sm:inline">Los Angeles</span>
              </span>
            </span>
            <span className="block min-w-0 max-w-full truncate text-[10px] font-medium tracking-[0.055em] text-slate-500 sm:text-xs md:text-[10px]">
              Local Home Services
            </span>
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div className="hidden md:block">
            <LanguageSwitcher />
          </div>
          <HeaderActions />
        </div>
      </div>
    </header>
  );
}
