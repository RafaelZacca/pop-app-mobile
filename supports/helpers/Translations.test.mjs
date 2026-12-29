// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/Translations.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { RecognitionErrors } from '../constants/RecognitionErrors.Constant.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const es = JSON.parse(read('../../resources/translations/es.json'));
const en = JSON.parse(read('../../resources/translations/en.json'));

// Every screen and component, so a file added later is checked too.
const SCREENS = [
    ...['pages', 'modals', 'components'].flatMap((folder) =>
        readdirSync(new URL(`../../${folder}/`, import.meta.url))
            .filter((file) => file.endsWith('.tsx'))
            .map((file) => `../../${folder}/${file}`)),
    '../../App.tsx',
];

// Every leaf as [path, value]; array items are leaves too ("home.phrases.0").
const leaves = (node, path = []) =>
    typeof node === 'string' ? [[path.join('.'), node]] : Object.entries(node).flatMap(([key, child]) => leaves(child, [...path, key]));
const lookup = (file, key) => key.split('.').reduce((node, part) => node?.[part], file);

test('the Spanish and English files have the same keys and phrase count, with no blank text', () => {
    assert.deepEqual(leaves(en).map(([key]) => key), leaves(es).map(([key]) => key));
    assert.equal(es.home.phrases.length, 8);
    for (const [key, value] of [...leaves(es), ...leaves(en)]) {
        assert.ok(value.trim().length > 0, key);
    }
});

test('the Spanish text is today\'s wording, with the accent fixed in the first phrase', () => {
    assert.equal(es.home.listen, 'Escuchar');
    assert.equal(es.listening.inProgress, 'Escuchando...');
    assert.equal(es.song.back, 'Atrás');
    assert.equal(es.home.phrases[0], 'La música te lleva a ese mundo mágico donde eres libre de ser y sentir');
});

test('the checks below read every screen and component', () => {
    assert.ok(SCREENS.length >= 7, SCREENS.join(', '));
});

test('every key the screens and the error copy use exists in both files', () => {
    const used = new Set(Object.values(RecognitionErrors).flatMap(({ title, message }) => [title, message]));
    for (const screen of SCREENS) {
        for (const [, key] of read(screen).matchAll(/\bt\('([^']+)'\)/g)) used.add(key);
    }
    assert.ok(used.size >= 20);
    for (const key of used) {
        assert.equal(typeof lookup(es, key), 'string', `es ${key}`);
        assert.equal(typeof lookup(en, key), 'string', `en ${key}`);
    }
});

test('no screen holds its own UI text', () => {
    for (const screen of SCREENS) {
        const source = read(screen);
        // Text written straight into the JSX, e.g. <Text>Atrás</Text>.
        assert.doesNotMatch(source, />[^<>{}]*\p{L}[^<>{}]*<\//u, screen);
        // A translated text kept in a string literal.
        for (const [key, value] of [...leaves(es), ...leaves(en)]) {
            for (const quote of ["'", '"', '`']) {
                assert.equal(source.includes(quote + value + quote), false, `${screen} holds the text of ${key}`);
            }
        }
    }
});
