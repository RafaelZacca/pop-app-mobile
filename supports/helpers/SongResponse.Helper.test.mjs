// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/SongResponse.Helper.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecognizedSong } from './SongResponse.Helper.ts';

// A song exactly as the API sends it: no id, and a recommendation without an image URL.
const API_SONG = JSON.parse('{"name":"Bohemian Rhapsody","artistName":"Queen","recommendedSongs":[{"name":"Somebody to Love","artistName":"Queen","image":{"url":null,"width":0,"height":0},"recommendedSongs":null}]}');
const song = (fields) => ({ name: 'Bohemian Rhapsody', artistName: 'Queen', ...fields });

test('isRecognizedSong accepts the song the API sends', () => {
    assert.equal(isRecognizedSong(API_SONG), true);
});

test('isRecognizedSong accepts empty, missing or null recommendations and extra fields', () => {
    const accepted = [
        song({ recommendedSongs: [] }),
        song({}),
        song({ recommendedSongs: null }),
        song({ id: 7, image: { url: 'https://example.com/a.png', width: 1, height: 1 } }),
    ];
    for (const value of accepted) {
        assert.equal(isRecognizedSong(value), true, JSON.stringify(value));
    }
});

test('isRecognizedSong rejects anything that is not a song object', () => {
    const rejected = [null, undefined, '<html><body>Bad gateway</body></html>', '', 42, true, {}, [], [API_SONG]];
    for (const value of rejected) {
        assert.equal(isRecognizedSong(value), false, JSON.stringify(value));
    }
});

test('isRecognizedSong rejects a blank, missing or non-text name or artist', () => {
    for (const field of ['name', 'artistName']) {
        for (const bad of ['', '   ', undefined, 42, null, ['Queen']]) {
            const value = song({ [field]: bad });
            if (bad === undefined) delete value[field];
            assert.equal(isRecognizedSong(value), false, field + ' = ' + JSON.stringify(bad));
        }
    }
});

test('isRecognizedSong rejects recommendations that are not a list of objects', () => {
    for (const bad of ['x', {}, [1], [null], [[]], [API_SONG, 'x']]) {
        assert.equal(isRecognizedSong(song({ recommendedSongs: bad })), false, JSON.stringify(bad));
    }
});
