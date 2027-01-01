'use client';

import { useState } from 'react';
import { useLanguage } from '../language-provider';
import { BrandWordmark } from '../brand-wordmark';
import { filterHelpFaqs, HELP_CATEGORIES, type HelpAudience, type HelpCategory } from '@/lib/lifemarket/help';

const CATEGORY_ICONS: Record<HelpCategory, string> = {
  booking: 'M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 8h3m-3 3h7',
  payments: 'M3 8h18M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 10h4',
  verification: 'M12 3 19 6v5c0 4.5-2.7 7.5-7 10-4.3-2.5-7-5.5-7-10V6l7-3Zm-3 9 2 2 4-4',
  support: 'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm3 5h8m-8 3h5',
};

export default function HelpPage() {
  const { t } = useLanguage();
  const [audience, setAudience] = useState<HelpAudience>('customers');
  const [query, setQuery] = useState('');
  const faqs = filterHelpFaqs(audience, query, t);

  return (
    <main className="flex-1 bg-slate-50 pb-16">
      <div className="bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-800 px-4 pb-20 pt-12 text-white sm:px-6 sm:pb-24 sm:pt-16">
        <div className="mx-auto max-w-5xl">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-200">{t('Help Center')} · <span className="rounded bg-white px-1"><BrandWordmark /></span></p>
          <h1 className="font-heading mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">{t('How Can We Help?')}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-emerald-50/90 sm:text-base">
            {t('Answers for your Los Angeles home services, all in one place.')}
          </p>
          <div className="relative mt-7 max-w-2xl">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400">
              <circle cx="10.5" cy="10.5" r="6.5" /><path strokeLinecap="round" d="m15.5 15.5 4.5 4.5" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('Search bookings, payments, badges...')}
              aria-label={t('Search help topics')}
              className="w-full rounded-2xl border border-white/30 bg-white py-4 pl-12 pr-4 text-sm text-slate-900 shadow-xl shadow-emerald-950/20 outline-none placeholder:text-slate-400 focus:ring-4 focus:ring-emerald-300/50"
            />
          </div>
        </div>
      </div>

      <div className="relative mx-auto -mt-10 max-w-5xl px-4 sm:px-6">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-900/5 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="inline-flex rounded-2xl bg-slate-100 p-1" role="group" aria-label={t('Help Center')}>
              {(['customers', 'pros'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={audience === value}
                  onClick={() => setAudience(value)}
                  className={`rounded-xl px-4 py-2.5 text-sm font-bold transition ${audience === value ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-600 hover:text-emerald-800'}`}
                >
                  {t(value === 'customers' ? 'For Customers' : 'For Pros')}
                </button>
              ))}
            </div>
            <p className="text-xs font-semibold text-slate-500" role="status">{t('{count} help topics', { count: faqs.length })}</p>
          </div>

          {faqs.length === 0 ? (
            <div className="mt-8 rounded-2xl bg-slate-50 px-5 py-10 text-center">
              <p className="font-bold text-slate-900">{t('No help topics found.')}</p>
              <p className="mt-2 text-sm text-slate-500">{t('Try another search or contact our team below.')}</p>
            </div>
          ) : (
            <div className="mt-7 grid gap-4 md:grid-cols-2">
              {HELP_CATEGORIES.map((category) => {
                const items = faqs.filter((faq) => faq.category === category.id);
                if (!items.length) return null;
                return (
                  <section key={category.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-emerald-200 hover:shadow-md">
                    <div className="flex items-center gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
                          <path d={CATEGORY_ICONS[category.id]} />
                        </svg>
                      </span>
                      <h2 className="text-base font-extrabold text-slate-900">{t(category.title)}</h2>
                    </div>
                    <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
                      {items.map((faq) => (
                        <details key={faq.question} className="group">
                          <summary className="flex cursor-pointer list-none items-start justify-between gap-3 py-4 text-sm font-semibold text-slate-800 hover:text-emerald-700 [&::-webkit-details-marker]:hidden">
                            {t(faq.question)}
                            <span aria-hidden="true" className="text-lg leading-4 text-emerald-600 transition-transform group-open:rotate-45">+</span>
                          </summary>
                          <p className="pb-4 text-sm leading-6 text-slate-600">{t(faq.answer)}</p>
                        </details>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>

        <section className="mt-6 flex flex-col gap-5 rounded-3xl border border-emerald-100 bg-emerald-50 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
          <div>
            <h2 className="text-xl font-extrabold text-emerald-950">{t('Still Need A Hand?')}</h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-emerald-900/80">
              {t('Customers and Pros can contact our support team about a booking or dispute.')}
            </p>
            <p className="mt-1 text-xs text-emerald-800">{t('Email support@avelisllc.com')}</p>
          </div>
          <a
            href="mailto:support@avelisllc.com?subject=LifeCrew%20Support"
            className="inline-flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-emerald-700 to-teal-700 px-5 py-3 text-sm font-bold text-white shadow-md shadow-emerald-900/15 transition hover:from-emerald-800 hover:to-teal-800"
          >
            {t('Contact Support')} <span aria-hidden="true" className="ml-2">↗</span>
          </a>
        </section>
      </div>
    </main>
  );
}
