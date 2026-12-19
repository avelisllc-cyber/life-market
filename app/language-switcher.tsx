'use client';

import { useLanguage } from './language-provider';
import type { Language } from '@/lib/lifemarket/translations';

export default function LanguageSwitcher() {
  const { language, setLanguage, t } = useLanguage();
  return (
    <div role="group" aria-label={t('Language')} className="flex items-center rounded-full border border-slate-200 bg-white p-0.5">
      {(['en', 'es', 'zh'] as const).map((option: Language) => (
        <button
          key={option}
          type="button"
          lang={option === 'zh' ? 'zh-Hans' : option}
          aria-label={option === 'en' ? 'English' : option === 'es' ? 'Español' : '简体中文'}
          aria-pressed={language === option}
          onClick={() => setLanguage(option)}
          className={`rounded-full px-1.5 py-1.5 text-[10px] font-bold sm:px-2 ${language === option ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
        >
          {option.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
