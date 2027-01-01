import Link from 'next/link';
import type { ReactNode } from 'react';
import LegalLanguageNotice from './language-notice';
import { BrandWordmark } from '../brand-wordmark';

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
          <BrandWordmark /> is a Los Angeles home-services marketplace operated by Avelis LLC. Formal legal counsel review is recommended prior to public launch.
        </p>
        <Link
          href="/"
          className="rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800"
        >
          ← Back to <BrandWordmark />
        </Link>
      </div>
      <LegalLanguageNotice />
      {children}
    </main>
  );
}
