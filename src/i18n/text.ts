import type { Locale } from './I18nContext';

/** Language of messages made outside React, such as those of the account service. Set by the language provider. */
let current: Locale = 'th';
export const setTextLocale = (locale: Locale) => {
  current = locale;
};
export const say = (th: string, en: string, lo?: string): string => (current === 'en' ? en : current === 'lo' ? lo || th : th);
