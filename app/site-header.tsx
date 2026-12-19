import Link from "next/link";
import HeaderActions from "./header-actions";
import LanguageSwitcher from "./language-switcher";

export default function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 shadow-[0_4px_20px_-14px_rgba(15,23,42,0.28)] backdrop-blur-xl">
      <div className="mx-auto flex h-[68px] w-full max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3" aria-label="Life Market — home">
          <span className="inline-flex h-10 w-10 shrink-0 overflow-hidden rounded-[14px] shadow-[0_5px_12px_-4px_rgba(5,150,105,0.55)] ring-1 ring-emerald-950/10">
            <svg
              aria-hidden="true"
              viewBox="0 0 40 40"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              width="40"
              height="40"
              className="h-10 w-10"
            >
              <defs>
                <linearGradient id="life-market-mark-gradient" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#059669" />
                  <stop offset="1" stopColor="#0F766E" />
                </linearGradient>
              </defs>
              <rect width="40" height="40" rx="12" fill="url(#life-market-mark-gradient)" />
              <path
                d="M20 5.5 31.5 10v8.4c0 7.1-4.4 12.2-11.5 16.1-7.1-3.9-11.5-9-11.5-16.1V10L20 5.5Z"
                fill="white"
                fillOpacity=".14"
                stroke="white"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="m13 19 7-5.8 7 5.8v9h-14v-9Z"
                stroke="white"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="m17.3 23.5 2 2 4-4.2"
                stroke="white"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="hidden min-w-0 leading-tight min-[440px]:block">
            <span className="flex items-center gap-2">
              <span className="font-heading block whitespace-nowrap text-[18px] font-extrabold tracking-[-0.045em] text-slate-900 sm:text-[21px]">
                Life Market
              </span>
              <span className="hidden rounded-full border border-emerald-100 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-emerald-800 sm:inline-flex">
                California
              </span>
            </span>
            <span className="hidden text-[10px] font-medium tracking-[0.055em] text-slate-500 sm:block">
              Local Home Services
            </span>
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <LanguageSwitcher />
          <HeaderActions />
        </div>
      </div>
    </header>
  );
}
