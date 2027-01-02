'use client';

import Link from 'next/link';
import { useLanguage } from './language-provider';
import { BrandText } from './brand-wordmark';

export default function SiteFooter() {
  const { t } = useLanguage();
  return (
    <footer className="mt-auto border-t border-slate-200 bg-white">
      <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-4 px-4 py-6 max-sm:pb-14 max-sm:text-center text-xs text-slate-500 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6">
        <p className="min-w-0 break-words"><BrandText text={t('© 2026 LifeCrew · Los Angeles Local Home Services')} /></p>
        <nav className="flex min-w-0 flex-wrap gap-x-5 gap-y-2 max-sm:flex-wrap max-sm:justify-center max-sm:items-center max-sm:gap-x-4 max-sm:gap-y-0 [overflow-wrap:anywhere]" aria-label={t('Legal Information')}>
          <Link className="inline-flex min-h-6 items-center hover:text-emerald-700 max-sm:min-h-11" href="/terms">{t('Terms of Service')}</Link>
          <Link className="inline-flex min-h-6 items-center hover:text-emerald-700 max-sm:min-h-11" href="/privacy">{t('Privacy & CCPA')}</Link>
          <Link className="inline-flex min-h-6 items-center hover:text-emerald-700 max-sm:min-h-11" href="/pro-compliance">{t('Pro Compliance')}</Link>
        </nav>
      </div>
    </footer>
  );
}
