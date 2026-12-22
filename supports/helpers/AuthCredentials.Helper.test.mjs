// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/AuthCredentials.Helper.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    SECRET_BYTE_COUNT,
    createCredentials,
    buildCredentials,
    parseStoredCredentials,
    describeAuthError,
} from './AuthCredentials.Helper.ts';

const UUID = '3f2a9c4e-8b1d-4e6f-9a7c-2d5b8e1f0c3a';
const SECRET = 'c0ffee0a'.repeat(8);

test('the UUID becomes the user name and 32 bytes become a 64-char lowercase hex password', () => {
    const bytes = new Uint8Array(32).map((_, index) => index * 8);
    const credentials = buildCredentials(UUID, bytes);
    assert.equal(credentials.userName, UUID);
    assert.equal(credentials.password.length, 64);
    assert.match(credentials.password, /^[0-9a-f]+$/);
});

test('bytes are zero-padded and map to a known hex string', () => {
    const credentials = buildCredentials(UUID, new Uint8Array([0x00, 0x0a, 0xff, 0x10, 0xab]));
    assert.equal(credentials.password, '000aff10ab');
});

test('stored credentials round-trip through JSON', () => {
    const credentials = buildCredentials(UUID, new Uint8Array(32).fill(0x5c));
    assert.deepEqual(parseStoredCredentials(JSON.stringify(credentials)), credentials);
});

test('missing, malformed or incomplete stored values are treated as no credentials', () => {
    const invalid = [
        null,
        '',
        'not json',
        'null',
        '[]',
        '42',
        '"text"',
        JSON.stringify({ userName: UUID }),
        JSON.stringify({ password: SECRET }),
        JSON.stringify({ userName: UUID, password: 123 }),
        JSON.stringify({ userName: null, password: SECRET }),
        JSON.stringify({ userName: '   ', password: SECRET }),
        JSON.stringify({ userName: UUID, password: '   ' }),
    ];
    for (const raw of invalid) {
        assert.equal(parseStoredCredentials(raw), null, 'expected null for ' + raw);
    }
});

test('a failed response is described by its HTTP status', () => {
    assert.equal(describeAuthError({ status: 400 }), 'HTTP 400');
    assert.equal(describeAuthError(new Response(null, { status: 400 })), 'HTTP 400');
    assert.equal(describeAuthError(new Response(null, { status: 401 })), 'HTTP 401');
});

test('a request that never got an answer is described as a network error', () => {
    assert.equal(describeAuthError(new TypeError('Network request failed')), 'network error: Network request failed');
});

test('other errors are described by their message or string form', () => {
    assert.equal(describeAuthError(new Error('x')), 'x');
    assert.equal(describeAuthError(undefined), 'undefined');
    assert.equal(describeAuthError('plain text'), 'plain text');
});

test('the description never contains credentials, tokens or response bodies', () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.payload.signature';
    const response = new Response(JSON.stringify({ userName: UUID, password: SECRET, token: token }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
    });
    const described = [
        describeAuthError(response),
        describeAuthError({ status: 401, userName: UUID, password: SECRET, token: 'Bearer ' + token }),
    ];
    for (const text of described) {
        for (const secret of [UUID, SECRET, token, 'Bearer']) {
            assert.ok(!text.includes(secret), text + ' must not include ' + secret);
        }
    }
});

// Stands in for expo-crypto. getRandomBytes is present (as it is in the real module) but
// must never be called: in development it can fall back to Math.random.
function fakeExpoCrypto() {
    const calls = { getRandomValues: [], getRandomBytes: 0, randomUUID: 0 };
    const crypto = {
        randomUUID() {
            calls.randomUUID++;
            return UUID;
        },
        getRandomValues(typedArray) {
            calls.getRandomValues.push(typedArray);
            return typedArray.fill(0xab);
        },
        getRandomBytes() {
            calls.getRandomBytes++;
            throw new Error('getRandomBytes is not a secure source in development');
        },
    };
    return { crypto, calls };
}

test('a new identity takes its secret from getRandomValues and never from getRandomBytes', () => {
    const { crypto, calls } = fakeExpoCrypto();
    const credentials = createCredentials(crypto);

    assert.equal(calls.getRandomBytes, 0);
    assert.equal(calls.getRandomValues.length, 1);
    assert.ok(calls.getRandomValues[0] instanceof Uint8Array);
    assert.equal(calls.getRandomValues[0].length, SECRET_BYTE_COUNT);
    assert.equal(calls.randomUUID, 1);
    assert.deepEqual(credentials, { userName: UUID, password: 'ab'.repeat(SECRET_BYTE_COUNT) });
});

test('the sign-in helper creates identities through createCredentials, not getRandomBytes', () => {
    const source = readFileSync(new URL('./Authentication.Helper.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /getRandomBytes/);
    assert.match(source, /createCredentials\(Crypto\)/);
});
