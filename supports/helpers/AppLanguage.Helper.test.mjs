// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/AppLanguage.Helper.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPANISH_TIME_ZONES, chooseAppLanguage } from './AppLanguage.Helper.ts';

const NOT_SPANISH_TIME_ZONES = [
    'America/New_York',
    'America/Chicago',
    'America/Los_Angeles',
    'America/Phoenix',
    'America/Sao_Paulo',
    'America/Belize',
    'Europe/Andorra',
    'Europe/Gibraltar',
    'Africa/El_Aaiun',
    'Europe/Paris',
    'UTC',
];

test('a Spanish device language gives Spanish in any time zone', () => {
    for (const language of ['es', 'es-AR', 'es-419', 'es-ES', 'ES-mx']) {
        for (const zone of ['America/New_York', 'Europe/Paris', 'UTC', undefined]) {
            assert.equal(chooseAppLanguage(language, zone), 'es', `${language} in ${zone}`);
        }
    }
});

test('an English device language gives English, even in a Spanish-speaking time zone', () => {
    for (const language of ['en', 'en-US', 'en-GB']) {
        for (const zone of ['America/Argentina/Buenos_Aires', 'Europe/Madrid', 'America/New_York']) {
            assert.equal(chooseAppLanguage(language, zone), 'en', `${language} in ${zone}`);
        }
    }
});

test('another device language gives Spanish in every listed zone and alias', () => {
    assert.equal(SPANISH_TIME_ZONES.size, 64);
    for (const zone of ['Europe/Madrid', 'America/Mexico_City', 'America/Puerto_Rico', 'America/Buenos_Aires']) {
        assert.ok(SPANISH_TIME_ZONES.has(zone), zone);
    }
    for (const zone of SPANISH_TIME_ZONES) {
        assert.equal(chooseAppLanguage('fr-FR', zone), 'es', zone);
    }
});

test('another device language gives English outside the Spanish-speaking zones', () => {
    for (const zone of NOT_SPANISH_TIME_ZONES) {
        assert.equal(SPANISH_TIME_ZONES.has(zone), false, zone);
        assert.equal(chooseAppLanguage('fr-FR', zone), 'en', zone);
    }
});

test('a missing language falls back to the time zone, and a missing or unknown zone to English', () => {
    for (const language of [undefined, null, '', '  ']) {
        assert.equal(chooseAppLanguage(language, 'Europe/Madrid'), 'es', `${language} in Europe/Madrid`);
        for (const zone of [undefined, null, 'Not/A_Zone']) {
            assert.equal(chooseAppLanguage(language, zone), 'en', `${language} in ${zone}`);
        }
    }
});

test('only an exact language code counts, not a longer one starting with the same letters', () => {
    assert.equal(chooseAppLanguage('est', 'Europe/Paris'), 'en');
    assert.equal(chooseAppLanguage('eu-ES', 'Europe/Madrid'), 'es');
    assert.equal(chooseAppLanguage('eu-ES', 'Europe/Paris'), 'en');
});
