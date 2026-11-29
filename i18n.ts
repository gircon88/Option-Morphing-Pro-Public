/**
 * Interface language: Russian or English.
 *
 * The language is fixed for the life of a page: it is read once at start-up (the
 * choice saved in localStorage, otherwise the system language), so `L(en, ru)` can
 * be used anywhere — in components, in module-level constants, in help texts.
 * Changing it saves the choice and reloads every window of the app; all the
 * workspace state is in localStorage already, so nothing is lost.
 */
export type Lang = 'ru' | 'en';

export const LANG_KEY = 'om_lang';

export function detectLang(saved: string | null | undefined, systemLanguages: readonly string[]): Lang {
  if (saved === 'ru' || saved === 'en') return saved;
  return systemLanguages.some(l => /^(ru|be|uk|kk)\b/i.test(l)) ? 'ru' : 'en';
}

function readSaved(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(LANG_KEY);
  } catch {
    return null;
  }
}

function systemLanguages(): string[] {
  if (typeof navigator === 'undefined') return [];
  return [...(navigator.languages ?? []), navigator.language].filter(Boolean);
}

/** The language of this page. */
// Outside a browser (tests, scripts) the language is English, so results never depend on the machine.
export const LANG: Lang = typeof window === 'undefined' ? 'en' : detectLang(readSaved(), systemLanguages());

export const isRu = LANG === 'ru';

/** The text in the current language: `L('Refresh', 'Обновить')`. */
export const L = (en: string, ru: string): string => (isRu ? ru : en);

/** Picks any value by language: `pick({ en: [...], ru: [...] })`. */
export const pick = <T,>(both: { en: T; ru: T }): T => (isRu ? both.ru : both.en);

/** Locale for numbers and dates. */
export const LOCALE = isRu ? 'ru-RU' : 'en-US';

/** Saves the language and reloads this window; the other windows follow through the storage event. */
export function setLang(next: Lang) {
  if (next === LANG) return;
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    // Storage unavailable: the language just cannot be remembered.
  }
  window.location.reload();
}

/** Reloads this window when another one changes the language. */
export function followLanguageChanges() {
  if (typeof document !== 'undefined') document.documentElement.lang = LANG;
  if (typeof window === 'undefined') return;
  window.addEventListener('storage', event => {
    if (event.key === LANG_KEY && (event.newValue === 'ru' || event.newValue === 'en') && event.newValue !== LANG) window.location.reload();
  });
}
