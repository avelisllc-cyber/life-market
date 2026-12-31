'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { getSupabaseClient } from '@/lib/supabase/client';
import { loadBookings } from '@/lib/dataService';
import { useLanguage } from './language-provider';
import { isLegacyDemoBooking } from '@/lib/lifemarket/booking-display';

type ActiveTab = 'home' | 'categories' | 'bookings' | 'saved' | 'menu';

const TAB_CLASS =
  'relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold whitespace-nowrap transition-colors [touch-action:manipulation] [-webkit-tap-highlight-color:transparent]';

function readSavedCount(): number {
  try {
    const value = JSON.parse(window.localStorage.getItem('life-market-saved-pros') ?? '[]');
    return Array.isArray(value)
      ? value.filter((item) => item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string').length
      : 0;
  } catch {
    return 0;
  }
}

function Badge({ count, className }: { count: number; className: string }) {
  if (count <= 0) return null;
  return (
    <span className={`absolute right-1.5 top-1 inline-flex min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold text-white ${className}`}>
      {count}
    </span>
  );
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      {children}
    </svg>
  );
}

export default function MobileBottomNav() {
  const { t } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const [activeCount, setActiveCount] = useState(0);
  const [savedCount, setSavedCount] = useState(0);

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

  useEffect(() => {
    function syncSaved() {
      setSavedCount(readSavedCount());
    }
    syncSaved();
    window.addEventListener('life-market:saved-pros-change', syncSaved);
    window.addEventListener('storage', syncSaved);
    return () => {
      window.removeEventListener('life-market:saved-pros-change', syncSaved);
      window.removeEventListener('storage', syncSaved);
    };
  }, []);

  // Single mutually exclusive source of truth for active styling.
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => (pathname === '/saved' ? 'saved' : 'home'));
  // Mirrors the header drawer's open state; Menu highlight is driven only by this.
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  useEffect(() => {
    const fallback: ActiveTab = pathname === '/saved' ? 'saved' : 'home';
    function onBookings(event: Event) {
      const open = Boolean((event as CustomEvent<{ open?: boolean }>).detail?.open);
      setActiveTab((prev) => (open ? 'bookings' : prev === 'bookings' ? fallback : prev));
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
  }, [pathname]);

  // Route-derived: /saved always shows Saved; leaving /saved falls back to Home.
  const currentTab: ActiveTab =
    pathname === '/saved' ? 'saved' : activeTab === 'saved' ? 'home' : activeTab;
  // Menu wins while open; other tabs are neutral until the drawer closes.
  const isMenuActive = isMenuOpen;
  const isTabActive = (tab: Exclude<ActiveTab, 'menu'>) => !isMenuOpen && currentTab === tab;
  const onHome = isTabActive('home');
  const onCategories = isTabActive('categories');
  const onBookingsTab = isTabActive('bookings');
  const onSaved = isTabActive('saved');
  const onMenuTab = isMenuActive;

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

  function goSaved() {
    setActiveTab('saved');
    setIsMenuOpen(false);
    window.dispatchEvent(new CustomEvent('life-market:close-menu'));
    window.dispatchEvent(new CustomEvent('life-market:close-bookings'));
    window.dispatchEvent(new CustomEvent('life-market:close-pro-onboarding'));
    window.dispatchEvent(new CustomEvent('life-market:close-admin-console'));
    if (pathname !== '/saved') router.push('/saved');
  }

  // Opening the Menu yields any open Bookings overlay so the drawer is not covered.
  function toggleMenu() {
    if (!isMenuOpen) {
      window.dispatchEvent(new CustomEvent('life-market:close-bookings'));
    }
    window.dispatchEvent(new CustomEvent('life-market:toggle-menu'));
  }

  const tabClass = (isActive: boolean) =>
    `${TAB_CLASS} ${isActive ? 'bg-emerald-600/12 text-emerald-700' : 'text-slate-500 hover:text-slate-800'}`;


  return (
    <nav
      aria-label={t('Main menu')}
      data-mobile-bottom-nav
      className="md:hidden fixed inset-x-0 bottom-0 left-0 right-0 z-[70] overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white px-2 pt-1.5 [-webkit-tap-highlight-color:transparent] pb-[calc(8px+env(safe-area-inset-bottom,0px))]"
    >
      <ul className="mx-auto flex max-w-md items-stretch justify-between gap-1">
        <li className="flex flex-1">
          <button type="button" onClick={goHome} aria-current={onHome ? 'page' : undefined} className={tabClass(onHome)}>
            <Icon><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20h14V9.5" /></Icon>
            <span>{t('Home')}</span>
          </button>
        </li>
        <li className="flex flex-1">
          <button type="button" onClick={goCategories} aria-current={onCategories ? 'page' : undefined} className={tabClass(onCategories)}>
            <Icon><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></Icon>
            <span>{t('Categories')}</span>
          </button>
        </li>
        <li className="flex flex-1">
          <button type="button" onClick={goBookings} aria-current={onBookingsTab ? 'true' : undefined} className={tabClass(onBookingsTab)}>
            <Icon><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4M16 3v4M4 10h16" /></Icon>
            <span>{t('Bookings')}</span>
            <Badge count={activeCount} className="bg-emerald-600" />
          </button>
        </li>
        <li className="flex flex-1">
          <button type="button" onClick={goSaved} aria-current={onSaved ? 'page' : undefined} className={tabClass(onSaved)}>
            <Icon><path d="M12 20.5s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 8a4.2 4.2 0 0 1 7.5 2.5c0 5.4-7.5 10-7.5 10Z" /></Icon>
            <span>{t('Saved')}</span>
            <Badge count={savedCount} className="bg-rose-600" />
          </button>
        </li>
        <li className="flex flex-1">
          <button type="button" onClick={toggleMenu} aria-haspopup="menu" aria-expanded={onMenuTab} className={tabClass(onMenuTab)}>
            <Icon><path d="M4 6.5h16M4 12h16M4 17.5h16" /></Icon>
            <span>{t('Menu')}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
