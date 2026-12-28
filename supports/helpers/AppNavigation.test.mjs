// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/AppNavigation.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');

const screenBlock = (name) => {
    const match = source.match(new RegExp(`<Stack\\.Screen\\s+name="${name}"[\\s\\S]*?/>`));
    assert.ok(match, `${name} screen not found in App.tsx`);
    return match[0];
};

test('the SongPage back swipe starts within 50 pt of the left edge', () => {
    const songPage = screenBlock('SongPage');
    assert.match(songPage, /component=\{SongPage\}/);
    assert.match(songPage, /fullScreenGestureEnabled: true,/);
    assert.match(songPage, /gestureResponseDistance: \{ end: 50 \},/);
});

test('no screen turns the back gesture off', () => {
    assert.doesNotMatch(source, /gestureEnabled: false/);
});

test('the Loading and Recommendations screens are still modals', () => {
    assert.match(screenBlock('LoadingModal'), /options=\{\{ presentation: 'modal' \}\}/);
    assert.match(screenBlock('RecommendationsModal'), /options=\{\{ presentation: 'modal' \}\}/);
});
