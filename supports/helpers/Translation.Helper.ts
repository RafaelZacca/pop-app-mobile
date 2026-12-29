// The UI text in the language chosen when the app starts (see AppLanguage.Helper.ts).
// It is chosen once, so it stays the same for the whole run.
import { getCalendars, getLocales } from 'expo-localization';
import { I18n } from 'i18n-js';
import es from '../../resources/translations/es.json';
import en from '../../resources/translations/en.json';
import { type AppLanguage, chooseAppLanguage } from './AppLanguage.Helper';

// Each file must hold every key of the other: a key missing from either fails `npm run typecheck`.
const translations: Record<AppLanguage, typeof es & typeof en> = { es, en };

export const appLanguage: AppLanguage = chooseAppLanguage(getLocales()[0]?.languageTag, getCalendars()[0]?.timeZone);

const i18n = new I18n(translations, { locale: appLanguage, defaultLocale: 'en' });

export const t = (key: string): string => i18n.t(key);

export const musicPhrases: readonly string[] = translations[appLanguage].home.phrases;
