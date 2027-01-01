'use client';

import { useLanguage } from '../language-provider';
import { BrandText } from '../brand-wordmark';

export default function LegalLanguageNotice() {
  const { language, t } = useLanguage();
  if (language === 'en') return null;
  return (
    <aside className="mb-6 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950">
      <p className="font-bold">{t('English is the governing version. This summary is provided for convenience and is not a translation of the agreement.')}</p>
      <p className="mt-2"><BrandText text={t('LifeCrew is a Los Angeles home-services marketplace operated by Avelis LLC. Review the English document for the applicable terms and privacy rights.')} /></p>
    </aside>
  );
}
