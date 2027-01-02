'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import SupabaseAccount from './supabase-account';
import { getSupabaseClient } from '@/lib/supabase/client';
import { loadBookings } from '@/lib/dataService';
import { useAdminAccess } from './admin-access-provider';
import { useLanguage } from './language-provider';
import { BrandText } from './brand-wordmark';
import LanguageSwitcher from './language-switcher';
import { isLegacyDemoBooking } from '@/lib/lifemarket/booking-display';

interface LocalBooking {
  id?: string;
  status?: string;
}

interface SavedProSummary {
  id: string;
  fullName: string;
  businessName: string;
  category: string;
  zipCode: string;
}

function normalizeSavedPros(value: unknown): SavedProSummary[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const pro = item as Record<string, unknown>;
    if (
      typeof pro.id !== 'string' ||
      typeof pro.fullName !== 'string' ||
      typeof pro.businessName !== 'string' ||
      typeof pro.category !== 'string' ||
      typeof pro.zipCode !== 'string'
    ) return [];
    return [{
      id: pro.id,
      fullName: pro.fullName,
      businessName: pro.businessName,
      category: pro.category,
      zipCode: pro.zipCode,
    }];
  });
}

function readSavedPros(): SavedProSummary[] {
  try {
    return normalizeSavedPros(
      JSON.parse(window.localStorage.getItem('life-market-saved-pros') ?? '[]')
    );
  } catch {
    return [];
  }
}

const MENU_ACTIONS = [
  { label: 'Pro Dashboard', event: 'life-market:open-pro-dashboard' },
  { label: 'Become a Pro', event: 'life-market:open-pro-onboarding' },
] as const;

export default function HeaderActions() {
  const { t } = useLanguage();
  const canAccessAdmin = useAdminAccess();
  const [activeCount, setActiveCount] = useState(0);
  const [savedPros, setSavedPros] = useState<SavedProSummary[]>([]);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const pathname = usePathname();

  const closeMenu = useCallback(() => {
    setIsMenuOpen(false);
    window.dispatchEvent(new CustomEvent('life-market:close-auth-modal'));
  }, []);

  const [menuPathname, setMenuPathname] = useState(pathname);
  if (menuPathname !== pathname) {
    setMenuPathname(pathname);
    setIsMenuOpen(false);
  }

  useEffect(() => {
    if (!isMenuOpen) return;
    const root = document.documentElement;
    const { body } = document;
    const previous = {
      rootOverflow: root.style.overflow,
      rootGutter: root.style.scrollbarGutter,
      bodyOverflow: body.style.overflow,
    };
    // Reserve the scrollbar's width only if there is one, so nothing shifts sideways.
    if (window.innerWidth > root.clientWidth) root.style.scrollbarGutter = 'stable';
    root.style.overflow = 'hidden';
    // `hidden` would turn body into a scroll container and unstick the header that holds the menu.
    body.style.overflow = 'clip';
    return () => {
      root.style.overflow = previous.rootOverflow;
      root.style.scrollbarGutter = previous.rootGutter;
      body.style.overflow = previous.bodyOverflow;
    };
  }, [isMenuOpen]);

  useEffect(() => {
    let active = true;
    async function syncCount() {
      const supabase = getSupabaseClient();
      const { data: authData, error: authError } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null }, error: null };
      if (!active) return;
      if (!authError && authData.session) {
        const result = await loadBookings();
        if (!active) return;
        const ownedBookings = (result.data ?? []).filter(
          (booking) => booking.customerId === authData.session?.user.id && !isLegacyDemoBooking(booking)
        );
        setActiveCount(ownedBookings.filter((booking) =>
          !['Completed', 'Cancelled'].includes(booking.status)
        ).length);
        return;
      }
      try {
        const bookings = JSON.parse(
          window.localStorage.getItem('life-market-bookings') ?? '[]'
        ) as LocalBooking[];
        setActiveCount(Array.isArray(bookings)
          ? bookings.filter((booking) => !isLegacyDemoBooking(booking) && !['Completed', 'Cancelled', 'completed', 'cancelled'].includes(booking.status ?? '')).length
          : 0);
      } catch {
        setActiveCount(0);
      }
    }

    syncCount();
    window.addEventListener('life-market:bookings-change', syncCount);
    window.addEventListener('life-market:auth-change', syncCount);
    return () => {
      active = false;
      window.removeEventListener('life-market:bookings-change', syncCount);
      window.removeEventListener('life-market:auth-change', syncCount);
    };
  }, []);

  useEffect(() => {
    function syncSavedPros(event?: Event) {
      if (event instanceof CustomEvent) {
        setSavedPros(normalizeSavedPros(event.detail));
        return;
      }
      setSavedPros(readSavedPros());
    }

    syncSavedPros();
    window.addEventListener('life-market:saved-pros-change', syncSavedPros);
    window.addEventListener('storage', syncSavedPros);
    return () => {
      window.removeEventListener('life-market:saved-pros-change', syncSavedPros);
      window.removeEventListener('storage', syncSavedPros);
    };
  }, []);

  useEffect(() => {
    function closeOnOutsideClick(event: PointerEvent) {
      if (
        event.target instanceof Element &&
        event.target.closest('[data-life-market-auth-modal], [data-mobile-bottom-nav]')
      ) {
        return;
      }
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        closeMenu();
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') closeMenu();
    }
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [closeMenu]);

  useEffect(() => {
    function toggleMenu() {
      setIsMenuOpen((open) => !open);
    }
    function closeMenuFromNav() {
      setIsMenuOpen(false);
    }
    window.addEventListener('life-market:toggle-menu', toggleMenu);
    window.addEventListener('life-market:close-menu', closeMenuFromNav);
    return () => {
      window.removeEventListener('life-market:toggle-menu', toggleMenu);
      window.removeEventListener('life-market:close-menu', closeMenuFromNav);
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('life-market:menu-state', { detail: { open: isMenuOpen } }));
  }, [isMenuOpen]);

  function focusSearch() {
    closeMenu();
    window.dispatchEvent(new CustomEvent('life-market:close-admin-console'));
    window.dispatchEvent(new CustomEvent('life-market:close-pro-onboarding'));
    if (pathname === '/') {
      window.dispatchEvent(new CustomEvent('life-market:open-service-search'));
    } else {
      router.push('/?openSearch=1');
    }
  }

  function activateMenuItem(eventName: string) {
    if (eventName === 'life-market:open-pro-dashboard' && pathname !== '/') {
      router.push('/?openProDashboard=1');
      closeMenu();
      return;
    }
    window.dispatchEvent(new CustomEvent(eventName));
    closeMenu();
  }

  function navigateToSection(sectionId: string) {
    window.dispatchEvent(new CustomEvent('life-market:close-admin-console'));
    window.dispatchEvent(new CustomEvent('life-market:close-pro-onboarding'));
    closeMenu();

    if (pathname === '/') {
      window.dispatchEvent(new CustomEvent('life-market:show-customer-section', {
        detail: { sectionId },
      }));
      return;
    }

    router.push(`/#${sectionId}`);
  }

  function navigateToSavedPros() {
    router.push('/saved');
    closeMenu();
  }

  function navigateToBookings() {
    if (pathname === '/') {
      activateMenuItem('life-market:open-bookings');
    } else {
      router.push('/?openBookings=1');
      closeMenu();
    }
  }

  function navigateToAdmin() {
    router.push('/admin');
    closeMenu();
  }

  return (
    <div className="relative flex shrink-0 items-center gap-1.5 sm:gap-2" ref={menuRef}>
      <button
        type="button"
        onClick={focusSearch}
        aria-label={t('Search services by ZIP code')}
        title={t('Search')}
        className="max-md:hidden inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-800"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          className="h-5 w-5"
        >
          <circle cx="10.8" cy="10.8" r="6.8" />
          <path strokeLinecap="round" d="m16 16 4.2 4.2" />
        </svg>
      </button>

      <Link
        href="/help"
        onClick={closeMenu}
        aria-label={t('Help Center')}
        className="inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-bold text-emerald-800 transition-colors hover:border-emerald-400 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        {t('Help')}
      </Link>

      <button
        type="button"
        onClick={() => isMenuOpen ? closeMenu() : setIsMenuOpen(true)}
        aria-label={t(isMenuOpen ? 'Close menu' : 'Open menu')}
        aria-expanded={isMenuOpen}
        aria-haspopup="menu"
        className="max-md:hidden inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-800"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          className="h-5 w-5"
        >
          <path d="M4 6.5h16M4 12h16M4 17.5h16" />
        </svg>
      </button>

      {isMenuOpen && (
        <button
          type="button"
          aria-label={t('Close menu')}
          onClick={closeMenu}
          className="fixed inset-x-0 bottom-0 max-md:top-[calc(64px+max(env(safe-area-inset-top,0px),8px))] md:top-[calc(68px+max(env(safe-area-inset-top,0px),28px))] z-[39] bg-slate-950/30"
        />
      )}
      <div
        role="menu"
        aria-label={t('Main menu')}
        aria-hidden={!isMenuOpen}
        className={`fixed right-0 max-md:top-[calc(64px+max(env(safe-area-inset-top,0px),8px))] md:top-[calc(68px+max(env(safe-area-inset-top,0px),28px))] z-50 max-md:h-[calc(100dvh-64px-max(env(safe-area-inset-top,0px),8px)-var(--mobile-nav-height))] md:h-[calc(100dvh-68px-max(env(safe-area-inset-top,0px),28px))] w-full max-w-sm overflow-y-auto overscroll-contain border-l border-slate-200 bg-white p-3 shadow-2xl transition-opacity duration-200 ${
          isMenuOpen ? 'visible opacity-100' : 'invisible pointer-events-none opacity-0'
        }`}
      >
        <div className="px-3 pb-2 pt-1 md:hidden">
          <p className="pb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('Language')}</p>
          <LanguageSwitcher />
        </div>
        <div className="my-2 border-t border-slate-100 md:hidden" />
        <div className="flex items-center justify-between px-3 pb-2 pt-1">
          <p className="text-sm font-extrabold text-slate-900">{t('Menu')}</p>
          <button
            type="button"
            onClick={closeMenu}
            aria-label={t('Close menu')}
            className="rounded-full px-2 py-1 text-lg leading-none text-slate-500 hover:bg-slate-100"
          >
            ×
          </button>
        </div>
        <SupabaseAccount menu menuOpen={isMenuOpen} />
        <div className="my-2 border-t border-slate-100" />
        <div role="group" aria-label={t('Explore & Bookings')}>
          <p className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            {t('Explore & Bookings')}
          </p>
          <button
            type="button"
            role="menuitem"
            onClick={() => navigateToSection('categories')}
            className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-emerald-800"
          >
            {t('Categories')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={navigateToBookings}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-emerald-800"
          >
            <span>{t('My Bookings')}</span>
            {activeCount > 0 && (
              <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1.5 py-0.5 text-[11px] text-white">
                {activeCount}
              </span>
            )}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => navigateToSection('how-it-works')}
            className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-emerald-800"
          >
            <BrandText text={t('How LifeCrew Works')} />
          </button>
        </div>
        <div className="my-2 border-t border-slate-100" />
        <div role="group" aria-label={t('Saved Pros')}>
          <button
            type="button"
            role="menuitem"
            onClick={navigateToSavedPros}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-emerald-800"
          >
            <span>{t('Saved Pros')}</span>
            <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-rose-100 px-1.5 py-0.5 text-[11px] font-bold text-rose-700">
              {savedPros.length}
            </span>
          </button>
        </div>
        <div className="my-2 border-t border-slate-100" />
        <div role="group" aria-label={t('Workspaces')}>
          <p className="px-3 pb-1 pt-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            {t('Workspaces')}
          </p>
          {MENU_ACTIONS.map((item) => (
            <button
              key={item.event}
              type="button"
              role="menuitem"
              onClick={() => activateMenuItem(item.event)}
              className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-emerald-800"
            >
              {t(item.label)}
            </button>
          ))}
          {canAccessAdmin && (
            <button
              type="button"
              role="menuitem"
              onClick={navigateToAdmin}
              className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-emerald-800"
            >
              {t('Admin Console')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
