// Picks the UI language from the device's first preferred language, then its time zone.
// Keep this module free of imports: it is unit-tested directly with Node's type stripping
// (see AppLanguage.Helper.test.mjs).

export type AppLanguage = 'es' | 'en';

// Zones of the countries where Spanish is an official or the national language, plus
// Puerto Rico. Devices can report legacy aliases, so those are listed too.
export const SPANISH_TIME_ZONES: ReadonlySet<string> = new Set([
    // Spain
    'Europe/Madrid', 'Atlantic/Canary', 'Africa/Ceuta',
    // Equatorial Guinea
    'Africa/Malabo',
    // Mexico
    'America/Mexico_City', 'America/Cancun', 'America/Merida', 'America/Monterrey', 'America/Matamoros',
    'America/Chihuahua', 'America/Ciudad_Juarez', 'America/Ojinaga', 'America/Mazatlan',
    'America/Bahia_Banderas', 'America/Hermosillo', 'America/Tijuana',
    'America/Santa_Isabel', 'America/Ensenada', 'Mexico/General', 'Mexico/BajaNorte', 'Mexico/BajaSur',
    // Argentina
    'America/Argentina/Buenos_Aires', 'America/Argentina/Cordoba', 'America/Argentina/Salta',
    'America/Argentina/Jujuy', 'America/Argentina/Tucuman', 'America/Argentina/Catamarca',
    'America/Argentina/La_Rioja', 'America/Argentina/San_Juan', 'America/Argentina/Mendoza',
    'America/Argentina/San_Luis', 'America/Argentina/Rio_Gallegos', 'America/Argentina/Ushuaia',
    'America/Argentina/ComodRivadavia',
    'America/Buenos_Aires', 'America/Cordoba', 'America/Catamarca', 'America/Jujuy', 'America/Mendoza',
    'America/Rosario',
    // Chile
    'America/Santiago', 'America/Punta_Arenas', 'America/Coyhaique', 'Pacific/Easter',
    'Chile/Continental', 'Chile/EasterIsland',
    // Ecuador
    'America/Guayaquil', 'Pacific/Galapagos',
    // Central America
    'America/Guatemala', 'America/El_Salvador', 'America/Tegucigalpa', 'America/Managua',
    'America/Costa_Rica', 'America/Panama',
    // Caribbean
    'America/Havana', 'Cuba', 'America/Santo_Domingo', 'America/Puerto_Rico',
    // Other South America
    'America/Bogota', 'America/Caracas', 'America/Lima', 'America/La_Paz', 'America/Asuncion',
    'America/Montevideo',
]);

// languageTag: the device's first preferred language (BCP 47, e.g. "es-AR").
// timeZone: the device's IANA time zone (e.g. "Europe/Madrid").
export function chooseAppLanguage(languageTag: string | null | undefined, timeZone: string | null | undefined): AppLanguage {
    const language = (languageTag ?? '').trim().toLowerCase();
    if (language === 'es' || language.startsWith('es-')) return 'es';
    if (language === 'en' || language.startsWith('en-')) return 'en';
    return timeZone != null && SPANISH_TIME_ZONES.has(timeZone) ? 'es' : 'en';
}
