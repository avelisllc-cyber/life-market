'use client';

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { locales, translate, translateKnown, type Language, type TranslationKey } from '@/lib/lifemarket/translations';

const STORAGE_KEY = 'life-market-language';

type LanguageContextValue = {
  language: Language;
  locale: string;
  setLanguage: (language: Language) => void;
  t: (key: TranslationKey, values?: Record<string, string | number>) => string;
  known: (text: string) => string;
};

const LanguageContext = createContext(false);
const CHANGE_EVENT = 'life-market:language-change';
let cachedLanguage: Language = 'en';
let initialized = false;

function isLanguage(value: string | null): value is Language {
  return value === 'en' || value === 'es' || value === 'zh';
}

function getSnapshot(): Language {
  if (!initialized) {
    initialized = true;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (isLanguage(saved)) cachedLanguage = saved;
    } catch (error) {
      console.error('Unable to read language preference:', error);
    }
  }
  return cachedLanguage;
}

function subscribe(callback: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === STORAGE_KEY || event.key === null) {
      cachedLanguage = isLanguage(event.newValue) ? event.newValue : 'en';
      initialized = true;
      callback();
    }
  }
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

function setLanguage(value: Language) {
  cachedLanguage = value;
  initialized = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch (error) {
    console.error('Unable to save language preference:', error);
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function serverSnapshot(): Language {
  return 'en';
}

export default function LanguageProvider({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
  useEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-Hans' : language;
  }, [language]);
  return <LanguageContext.Provider value>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const provided = useContext(LanguageContext);
  const language = useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
  const value = useMemo<LanguageContextValue>(() => ({
    language,
    locale: locales[language],
    setLanguage,
    t: (key, values) => translate(language, key, values),
    known: (text) => translateKnown(language, text),
  }), [language]);
  if (!provided) throw new Error('useLanguage must be used within LanguageProvider');
  return value;
}
