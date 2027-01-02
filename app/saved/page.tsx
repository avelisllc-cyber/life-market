'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useLanguage } from '../language-provider';
import { readOwnPortfolio } from '@/lib/device-data';
import { getSupabaseClient } from '@/lib/supabase/client';
import { BrandText } from '../brand-wordmark';

type BadgeTier = 'gold' | 'silver' | 'bronze' | 'none';

interface SavedPro {
  id: string;
  fullName: string;
  businessName: string;
  category: string;
  city: string;
  zipCode: string;
  basePrice: number;
  rating: number;
  reviewCount: number;
  badgeTier: BadgeTier;
  trustScore: number;
  photoUrl: string | null;
}

function normalizeSavedPros(value: unknown): SavedPro[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const pro = item as Record<string, unknown>;
    if (typeof pro.id !== 'string' || !pro.id) return [];
    const badgeTier: BadgeTier =
      pro.badgeTier === 'gold' || pro.badgeTier === 'silver' || pro.badgeTier === 'bronze'
        ? pro.badgeTier
        : 'none';
    const photoUrl = typeof pro.photoUrl === 'string' && pro.photoUrl.length <= 1_500_000
      ? pro.photoUrl
      : null;
    return [{
      id: pro.id,
      fullName: typeof pro.fullName === 'string' ? pro.fullName : 'LifeCrew Pro',
      businessName: typeof pro.businessName === 'string' ? pro.businessName : 'Saved Pro',
      category: typeof pro.category === 'string' ? pro.category : 'Home services',
      city: typeof pro.city === 'string' ? pro.city : 'Los Angeles',
      zipCode: typeof pro.zipCode === 'string' ? pro.zipCode : '',
      basePrice: typeof pro.basePrice === 'number' && Number.isFinite(pro.basePrice)
        ? pro.basePrice
        : 0,
      rating: typeof pro.rating === 'number' && Number.isFinite(pro.rating)
        ? pro.rating
        : 0,
      reviewCount: typeof pro.reviewCount === 'number' && Number.isFinite(pro.reviewCount)
        ? pro.reviewCount
        : 0,
      badgeTier,
      trustScore: typeof pro.trustScore === 'number' && Number.isFinite(pro.trustScore)
        ? pro.trustScore
        : 0,
      photoUrl,
    }];
  });
}

function readSavedPros(userId: string | null): SavedPro[] {
  try {
    return withPortfolioPhotos(normalizeSavedPros(
      JSON.parse(window.localStorage.getItem('life-market-saved-pros') ?? '[]')
    ), userId);
  } catch {
    return [];
  }
}

// A portfolio saved on this device is shown only to the account that added it.
function withPortfolioPhotos(savedPros: SavedPro[], userId: string | null): SavedPro[] {
  return savedPros.map((pro) => {
    if (pro.photoUrl) return pro;
    const imageDataUrl = readOwnPortfolio(window.localStorage, pro.id, userId)?.[0]?.imageDataUrl;
    return typeof imageDataUrl === 'string' ? { ...pro, photoUrl: imageDataUrl } : pro;
  });
}

function readFavoriteIds(): string[] {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem('life-market-favorites') ?? '[]'
    );
    return Array.isArray(value)
      ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))]
      : [];
  } catch {
    return [];
  }
}

const BADGE_STYLES: Record<BadgeTier, string> = {
  gold: 'border-amber-200 bg-amber-50 text-amber-800',
  silver: 'border-slate-300 bg-slate-100 text-slate-700',
  bronze: 'border-orange-200 bg-orange-50 text-orange-800',
  none: 'border-slate-200 bg-slate-50 text-slate-600',
};
const BADGE_LABELS = {
  gold: 'Gold Pro',
  silver: 'Silver Pro',
  bronze: 'Bronze Pro',
  none: 'Badge in progress',
} as const;

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export default function SavedProsPage() {
  const { t, known } = useLanguage();
  const [savedPros, setSavedPros] = useState<SavedPro[]>([]);
  const [notice, setNotice] = useState('');
  const router = useRouter();

  useEffect(() => {
    let userId: string | null = null;
    function syncSavedPros(event?: Event) {
      setSavedPros(event instanceof CustomEvent
        ? withPortfolioPhotos(normalizeSavedPros(event.detail), userId)
        : readSavedPros(userId));
    }

    syncSavedPros();
    const auth = getSupabaseClient()?.auth.onAuthStateChange((_event, session) => {
      userId = session?.user.id ?? null;
      syncSavedPros();
    });
    window.addEventListener('life-market:saved-pros-change', syncSavedPros);
    window.addEventListener('storage', syncSavedPros);
    return () => {
      auth?.data.subscription.unsubscribe();
      window.removeEventListener('life-market:saved-pros-change', syncSavedPros);
      window.removeEventListener('storage', syncSavedPros);
    };
  }, []);

  function removeSavedPro(providerId: string) {
    const next = savedPros.filter((pro) => pro.id !== providerId);
    setSavedPros(next);
    setNotice('');
    try {
      window.localStorage.setItem(
        'life-market-favorites',
        JSON.stringify(readFavoriteIds().filter((id) => id !== providerId))
      );
      window.localStorage.setItem('life-market-saved-pros', JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('life-market:saved-pros-change', {
        detail: next,
      }));
    } catch {
      setNotice('Saved Pros could not be updated on this device. Please try again.');
    }
  }

  function openPro(providerId: string, action: 'profile' | 'book') {
    router.push(`/?savedAction=${action}&proId=${encodeURIComponent(providerId)}`);
  }

  return (
    <main className="mx-auto min-h-[calc(100vh-68px)] w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <Link
        href="/"
        className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 shadow-sm transition hover:border-emerald-300 hover:text-emerald-800"
      >
        <span aria-hidden="true">←</span>
        {t('Back to marketplace')}
      </Link>

      <header className="mt-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">
            {t('Your collection')}
          </p>
          <h1 className="font-heading mt-1 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            {t('Saved Pros')}
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            {t('Keep trusted local pros close for your next home project.')}
          </p>
        </div>
        <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800">
          {t('{count} saved', { count: savedPros.length })}
        </span>
      </header>

      {notice && (
        <p role="status" className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {known(notice)}
        </p>
      )}

      {savedPros.length === 0 ? (
        <section className="mt-8 rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-2xl text-rose-600" aria-hidden="true">
            ♡
          </div>
          <h2 className="mt-4 text-xl font-extrabold text-slate-900">{t('No pros saved yet')}</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
            {t("Save a Pro from the marketplace and they'll be ready here whenever you need them.")}
          </p>
          <Link
            href="/#pros"
            className="mt-6 inline-flex rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700"
          >
            {t('Browse pros')}
          </Link>
        </section>
      ) : (
        <section aria-label={t('Saved pros')} className="mt-8 grid gap-4">
          {savedPros.map((pro) => (
            <article
              key={pro.id}
              className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:grid sm:grid-cols-[220px_1fr]"
            >
              <div className="flex min-h-48 items-center justify-center bg-gradient-to-br from-emerald-100 via-teal-100 to-sky-100 sm:min-h-full">
                <button
                  type="button"
                  onClick={() => openPro(pro.id, 'profile')}
                  aria-label={t("Open {name}'s Pro profile", { name: pro.fullName })}
                  className="relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-4 border-white/90 bg-gradient-to-br from-emerald-500 to-teal-700 text-2xl font-extrabold text-white shadow-lg ring-2 ring-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                >
                  {pro.photoUrl
                    ? <Image src={pro.photoUrl} alt={t("{name}'s profile photo", { name: pro.fullName })} fill unoptimized sizes="96px" className="object-cover" />
                    : initialsOf(pro.fullName)}
                </button>
              </div>
              <div className="flex min-w-0 flex-col p-5 [overflow-wrap:anywhere] sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate">
                      <button
                        type="button"
                        onClick={() => openPro(pro.id, 'profile')}
                        className="text-left text-xs font-semibold text-slate-500 hover:text-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                      >
                        <BrandText text={pro.fullName} />
                      </button>
                    </p>
                    <h2 className="mt-0.5 text-xl font-extrabold text-slate-900">{pro.businessName}</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      {known(pro.category)} · {pro.city}{pro.zipCode ? `, CA ${pro.zipCode}` : ''}
                    </p>
                  </div>
                  <span className={`rounded-full border px-3 py-1.5 text-xs font-extrabold ${BADGE_STYLES[pro.badgeTier]}`}>
                    {t(BADGE_LABELS[pro.badgeTier])}
                  </span>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">
                    ★ {pro.rating.toFixed(1)} · {t('{count} reviews', { count: pro.reviewCount })}
                  </span>
                  <span className="text-xs font-semibold text-slate-500">
                    {t('{score}/100 trust score', { score: pro.trustScore })}
                  </span>
                  <span className="ml-auto text-sm font-extrabold text-slate-900">
                    {t('From {price}', { price: `$${pro.basePrice.toFixed(2)}` })}
                  </span>
                </div>

                <div className="mt-5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openPro(pro.id, 'profile')}
                    className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100"
                  >
                    {t('View profile')}
                  </button>
                  <button
                    type="button"
                    onClick={() => openPro(pro.id, 'book')}
                    className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700"
                  >
                    {t('Book')}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSavedPro(pro.id)}
                    className="ml-auto rounded-xl px-4 py-2.5 text-sm font-bold text-rose-700 transition hover:bg-rose-50"
                  >
                    {t('Remove')}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </section>
      )}
    </main>
  );
}
