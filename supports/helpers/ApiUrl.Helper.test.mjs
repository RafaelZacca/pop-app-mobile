// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/ApiUrl.Helper.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveApiBaseUrl,
    ANDROID_EMULATOR_API_URL,
    LOCALHOST_API_URL,
    formatRequestUrlForLog,
} from './ApiUrl.Helper.ts';

test('Android in development defaults to the emulator host alias', () => {
    assert.equal(resolveApiBaseUrl(undefined, 'android', true), 'http://10.0.2.2:5080');
    assert.equal(ANDROID_EMULATOR_API_URL, 'http://10.0.2.2:5080');
});

test('iOS in development defaults to localhost', () => {
    assert.equal(resolveApiBaseUrl(undefined, 'ios', true), 'http://localhost:5080');
    assert.equal(LOCALHOST_API_URL, 'http://localhost:5080');
});

test('other platforms in development default to localhost', () => {
    assert.equal(resolveApiBaseUrl(undefined, 'web', true), 'http://localhost:5080');
});

test('a configured URL wins on Android and on iOS', () => {
    assert.equal(resolveApiBaseUrl('http://192.168.1.20:5080', 'android', true), 'http://192.168.1.20:5080');
    assert.equal(resolveApiBaseUrl('http://192.168.1.20:5080', 'ios', true), 'http://192.168.1.20:5080');
});

test('trailing slashes are stripped so request URLs have no double slash', () => {
    for (const value of ['http://h:5080/', 'http://h:5080///', '  http://h:5080/  ']) {
        const base = resolveApiBaseUrl(value, 'android', true);
        assert.equal(base, 'http://h:5080');
        assert.equal(base + '/auth', 'http://h:5080/auth');
    }
});

test('an empty or whitespace-only value is treated as unset', () => {
    assert.equal(resolveApiBaseUrl('', 'android', true), 'http://10.0.2.2:5080');
    assert.equal(resolveApiBaseUrl('   ', 'ios', true), 'http://localhost:5080');
    assert.equal(resolveApiBaseUrl('  ', 'ios', false), null);
});

test('production without a configured URL resolves to null', () => {
    assert.equal(resolveApiBaseUrl(undefined, 'android', false), null);
    assert.equal(resolveApiBaseUrl(undefined, 'ios', false), null);
});

test('production with a configured URL returns it', () => {
    assert.equal(resolveApiBaseUrl('https://api.example.com/', 'ios', false), 'https://api.example.com');
});

test('log URL is base URL plus path when there is no query string', () => {
    assert.equal(formatRequestUrlForLog('http://h:5080', '/recognitions'), 'http://h:5080/recognitions');
    assert.equal(formatRequestUrlForLog('http://h:5080', '/auth', null), 'http://h:5080/auth');
    assert.equal(formatRequestUrlForLog('http://h:5080', '/auth', ''), 'http://h:5080/auth');
});

test('log URL hides the query string values', () => {
    const logged = formatRequestUrlForLog('http://h:5080', '/songs', 'token=secret&page=2');
    assert.equal(logged, 'http://h:5080/songs?…');
    assert.ok(!logged.includes('secret'));
});

test('log URL hides a query string written into the path', () => {
    const logged = formatRequestUrlForLog('http://h:5080', '/songs?token=secret');
    assert.equal(logged, 'http://h:5080/songs?…');
    assert.ok(!logged.includes('secret'));
    assert.equal(formatRequestUrlForLog('http://h:5080', '/songs?a=1', 'b=2'), 'http://h:5080/songs?…');
});

test('log URL drops a fragment and keeps the marker only when a query was present', () => {
    assert.equal(formatRequestUrlForLog('http://h:5080', '/songs#secret'), 'http://h:5080/songs');
    assert.equal(formatRequestUrlForLog('http://h:5080', '/songs?token=secret#frag'), 'http://h:5080/songs?…');
    assert.equal(formatRequestUrlForLog('http://h:5080', '/songs#frag?x=secret'), 'http://h:5080/songs');
});

const qaUnused = 1;
