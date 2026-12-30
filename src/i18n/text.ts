import type { Locale } from './I18nContext';
import { laoOf } from './lao';

/** Language of messages made outside React, such as those of the account service. Set by the language provider. */
let current: Locale = 'th';
export const setTextLocale = (locale: Locale) => {
  current = locale;
};
export const say = (th: string, en: string, lo?: string): string => (current === 'en' ? en : current === 'lo' ? lo || laoOf(th) || th : th);

/** Name of a section; only the galvanized purlins have Thai in theirs */
export const sectionName = (tr: typeof say, s: { name: string }): string =>
  tr(s.name, s.name.replace('แปกัลวาไนซ์', 'Galvanized'), s.name.replace('แปกัลวาไนซ์', 'ແປກັນວາໄນ'));
