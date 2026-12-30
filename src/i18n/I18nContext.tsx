import React, { createContext, useCallback, useContext, useState } from 'react';
import { laoOf } from './lao';
import { setTextLocale } from './text';

export type Locale = 'th' | 'en' | 'lo';

export const LOCALE_META: Record<Locale, { label: string }> = {
  th: { label: 'ไทย' },
  en: { label: 'EN' },
  lo: { label: 'ລາວ' },
};

const STORAGE_KEY = 'buildsmart_locale_v1';

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  tr: (th: string, en: string, lo?: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'th',
  setLocale: () => {},
  tr: (th) => th,
});

function readInitialLocale(): Locale {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'th' || raw === 'en' || raw === 'lo') return raw;
  } catch {
    // ignore
  }
  return 'th';
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const first = readInitialLocale();
    setTextLocale(first);
    return first;
  });

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    setTextLocale(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const tr = useCallback(
    (th: string, en: string, lo?: string) => {
      if (locale === 'en') return en;
      if (locale === 'lo') return lo || laoOf(th) || th;
      return th;
    },
    [locale]
  );

  return (
    <I18nContext.Provider value={{ locale, setLocale, tr }}>
      {children}
    </I18nContext.Provider>
  );
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
