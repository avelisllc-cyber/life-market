'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import type { LottieHandle, LottieSvgProps } from 'lottie-react';
import { getSupabaseClient } from '@/lib/supabase/client';
import { loadBookings } from '@/lib/dataService';
import { useLanguage } from './language-provider';
import { isLegacyDemoBooking } from '@/lib/lifemarket/booking-display';

// lottie-web needs `document`, so it is kept out of the server render.
const LottieSvg = dynamic(() => import('lottie-react').then((module) => module.LottieSvg as ComponentType<LottieSvgProps>), {
  ssr: false,
});

type Tab = 'home' | 'categories' | 'bookings' | 'menu';

const ORANGE = '#FF7A00';
const GREEN = '#16A34A';

// Outlines share the 100x100 geometry of the matching files in public/lottie.
type TranslationKey = Parameters<ReturnType<typeof useLanguage>['t']>[0];

const TABS: Record<Tab, { label: TranslationKey; src: string; underline: string; outline: ReactNode }> = {
  home: {
    label: 'Home',
    src: '/lottie/home.json',
    underline: ORANGE,
    outline: (
      <>
        <path d="M22 47 50 23l28 24v31H22Z" />
        <rect x="41" y="57" width="18" height="21" rx="3" />
      </>
    ),
  },
  categories: {
    label: 'Categories',
    src: '/lottie/categories.json',
    underline: GREEN,
    outline: (
      <>
        <rect x="22" y="22" width="25" height="25" rx="6" />
        <rect x="53" y="22" width="25" height="25" rx="6" />
        <rect x="22" y="53" width="25" height="25" rx="6" />
        <rect x="53" y="53" width="25" height="25" rx="6" />
      </>
    ),
  },
  bookings: {
    label: 'Bookings',
    src: '/lottie/bookings.json',
    underline: ORANGE,
    outline: (
      <>
        <rect x="22" y="27" width="56" height="52" rx="9" />
        <path d="M24 42h52M36 19v14M64 19v14M38 59l8 9 17-16" />
      </>
    ),
  },
  menu: {
    label: 'Menu',
    src: '/lottie/menu.json',
    underline: GREEN,
    outline: <path d="M26 30h48M26 50h48M26 70h48" />,
  },
};

const TAB_ORDER = Object.keys(TABS) as Tab[];

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function OutlineIcon({ tab }: { tab: Tab }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" className="h-full w-full">
      {TABS[tab].outline}
    </svg>
  );
}

// Mounted only while its tab is active, so every activation plays from the start.
function ActiveIcon({ tab, reducedMotion }: { tab: Tab; reducedMotion: boolean }) {
  const lottieRef = useRef<LottieHandle>(null);
  const [isReady, setIsReady] = useState(false);

  return (
    <>
      {!isReady && <OutlineIcon tab={tab} />}
      <LottieSvg
        key={String(reducedMotion)}
        src={TABS[tab].src}
        autoplay={!reducedMotion}
        loop={false}
        lottieRef={lottieRef}
        subscriptions={{
          ready: () => {
            if (reducedMotion) lottieRef.current?.seek({ percent: 100 });
            setIsReady(true);
          },
        }}
        aria-hidden="true"
        className="absolute inset-0"
      />
    </>
  );
}

export default function MobileBottomNav() {
  const { t } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const [activeCount, setActiveCount] = useState(0);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false
  );

  useEffect(() => {
    let active = true;
    async function syncBookings() {
      const supabase = getSupabaseClient();
      const { data: authData, error: authError } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null }, error: null };
      if (!active) return;
      if (!authError && authData.session) {
        const result = await loadBookings();
        if (!active) return;
        const owned = (result.data ?? []).filter(
          (booking) => booking.customerId === authData.session?.user.id && !isLegacyDemoBooking(booking)
        );
        setActiveCount(owned.filter((booking) => !['Completed', 'Cancelled'].includes(booking.status)).length);
        return;
      }
      try {
        const bookings = JSON.parse(window.localStorage.getItem('life-market-bookings') ?? '[]') as { id?: string; status?: string }[];
        setActiveCount(Array.isArray(bookings)
          ? bookings.filter((booking) => !isLegacyDemoBooking(booking) && !['Completed', 'Cancelled', 'completed', 'cancelled'].includes(booking.status ?? '')).length
          : 0);
      } catch {
        setActiveCount(0);
      }
    }

    syncBookings();
    window.addEventListener('life-market:bookings-change', syncBookings);
    window.addEventListener('life-market:auth-change', syncBookings);
    return () => {
      active = false;
      window.removeEventListener('life-market:bookings-change', syncBookings);
      window.removeEventListener('life-market:auth-change', syncBookings);
    };
  }, []);

  // Single mutually exclusive source of truth for active styling.
  const [activeTab, setActiveTab] = useState<Exclude<Tab, 'menu'>>('home');
  // Mirrors the header drawer's open state; Menu highlight is driven only by this.
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  useEffect(() => {
    function onBookings(event: Event) {
      const open = Boolean((event as CustomEvent<{ open?: boolean }>).detail?.open);
      setActiveTab((prev) => (open ? 'bookings' : prev === 'bookings' ? 'home' : prev));
    }
    function onMenu(event: Event) {
      setIsMenuOpen(Boolean((event as CustomEvent<{ open?: boolean }>).detail?.open));
    }
    function onSection(event: Event) {
      const sectionId = (event as CustomEvent<{ sectionId?: string }>).detail?.sectionId;
      if (sectionId === 'categories') setActiveTab('categories');
    }
    function onHash() {
      if (window.location.hash === '#categories') setActiveTab('categories');
    }
    window.addEventListener('life-market:bookings-state', onBookings);
    window.addEventListener('life-market:menu-state', onMenu);
    window.addEventListener('life-market:show-customer-section', onSection);
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('life-market:bookings-state', onBookings);
      window.removeEventListener('life-market:menu-state', onMenu);
      window.removeEventListener('life-market:show-customer-section', onSection);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  // Menu wins while open. Routes without a tab of their own (e.g. /saved) highlight nothing.
  const currentTab: Tab | null = isMenuOpen ? 'menu' : pathname === '/' ? activeTab : null;
  const currentIndex = currentTab ? TAB_ORDER.indexOf(currentTab) : -1;

  function goHome() {
    setActiveTab('home');
    window.dispatchEvent(new CustomEvent('life-market:close-admin-console'));
    window.dispatchEvent(new CustomEvent('life-market:close-pro-onboarding'));
    window.dispatchEvent(new CustomEvent('life-market:close-pro-dashboard'));
    window.dispatchEvent(new CustomEvent('life-market:close-bookings'));
    window.dispatchEvent(new CustomEvent('life-market:close-menu'));
    if (pathname === '/') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      router.push('/');
    }
  }

  function goCategories() {
    setActiveTab('categories');
    window.dispatchEvent(new CustomEvent('life-market:close-menu'));
    if (pathname === '/') {
      window.dispatchEvent(new CustomEvent('life-market:show-customer-section', { detail: { sectionId: 'categories' } }));
    } else {
      router.push('/#categories');
    }
  }

  function goBookings() {
    setActiveTab('bookings');
    window.dispatchEvent(new CustomEvent('life-market:close-menu'));
    if (pathname === '/') {
      window.dispatchEvent(new CustomEvent('life-market:open-bookings'));
    } else {
      router.push('/?openBookings=1');
    }
  }

  // Opening the Menu yields any open Bookings overlay so the drawer is not covered.
  function toggleMenu() {
    if (!isMenuOpen) {
      window.dispatchEvent(new CustomEvent('life-market:close-bookings'));
    }
    window.dispatchEvent(new CustomEvent('life-market:toggle-menu'));
  }

  const actions: Record<Tab, () => void> = {
    home: goHome,
    categories: goCategories,
    bookings: goBookings,
    menu: toggleMenu,
  };

  return (
    <nav
      aria-label={t('Main menu')}
      data-mobile-bottom-nav
      className="md:hidden fixed inset-x-0 bottom-0 z-[70] h-[var(--mobile-nav-height)] rounded-t-2xl border-t border-slate-200 bg-white pt-1.5 [-webkit-tap-highlight-color:transparent] pb-[calc(8px+env(safe-area-inset-bottom,0px))] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]"
    >
      <div className="relative mx-auto max-w-md">
        <ul className="grid grid-cols-4">
          {TAB_ORDER.map((tab) => {
            const isActive = currentTab === tab;
            return (
              <li key={tab} className="flex min-w-0">
                <button
                  type="button"
                  onClick={actions[tab]}
                  aria-current={isActive && tab !== 'menu' ? (tab === 'bookings' ? 'true' : 'page') : undefined}
                  aria-haspopup={tab === 'menu' ? 'menu' : undefined}
                  aria-expanded={tab === 'menu' ? isMenuOpen : undefined}
                  className={`flex min-h-[52px] w-full flex-col items-center justify-center gap-0.5 pb-1.5 text-[11px] whitespace-nowrap [touch-action:manipulation] ${
                    isActive ? 'font-bold text-[#111111]' : 'font-medium text-[#8A8A8A]'
                  }`}
                >
                  <span className="relative h-7 w-7">
                    {isActive ? <ActiveIcon tab={tab} reducedMotion={reducedMotion} /> : <OutlineIcon tab={tab} />}
                    {tab === 'bookings' && activeCount > 0 && (
                      <span className="absolute -right-2 -top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[11px] font-bold text-white">
                        {activeCount}
                      </span>
                    )}
                  </span>
                  <span>{t(TABS[tab].label)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <span
          aria-hidden="true"
          data-nav-underline
          className={`pointer-events-none absolute bottom-0 left-0 flex w-1/4 justify-center transition-[translate,opacity] duration-[250ms] ease-out motion-reduce:transition-none ${
            currentTab ? 'opacity-100' : 'opacity-0'
          }`}
          style={{ translate: `${Math.max(currentIndex, 0) * 100}%` }}
        >
          <span
            className="h-[3px] w-6 rounded-full transition-colors duration-[250ms] motion-reduce:transition-none"
            style={{ backgroundColor: currentTab ? TABS[currentTab].underline : 'transparent' }}
          />
        </span>
      </div>
    </nav>
  );
}
