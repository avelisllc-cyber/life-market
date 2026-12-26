import Link from "next/link";
import HeaderActions from "./header-actions";
import LanguageSwitcher from "./language-switcher";

export default function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 shadow-[0_4px_20px_-14px_rgba(15,23,42,0.28)] backdrop-blur-xl">
      <div className="mx-auto flex h-[68px] w-full max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-0" aria-label="Life Market — home">
          <div className="h-16 w-16 md:h-20 md:w-20 shrink-0 flex items-center justify-center overflow-visible">
            <img src="/images/life-market-mark.png" alt="Life Market" className="h-full w-full object-contain scale-[1.5]" />
          </div>
          <span className="-ml-1.5 md:-ml-2 hidden min-w-0 leading-tight min-[440px]:block">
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
