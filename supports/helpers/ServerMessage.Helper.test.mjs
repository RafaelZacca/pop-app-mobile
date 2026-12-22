// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/ServerMessage.Helper.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractServerMessage, MAX_SERVER_MESSAGE_LENGTH } from './ServerMessage.Helper.ts';

const MESSAGE = 'Something wrong happened in our servers, please try again or contact an administrator';

test('a plain-text body is the message', () => {
    assert.equal(extractServerMessage(MESSAGE), MESSAGE);
    assert.equal(extractServerMessage('  ' + MESSAGE + '\n'), MESSAGE);
});

test('a JSON string body is unwrapped', () => {
    assert.equal(extractServerMessage(JSON.stringify(MESSAGE)), MESSAGE);
});

test('a JSON object body uses its message, then its title', () => {
    assert.equal(extractServerMessage(JSON.stringify({ message: MESSAGE, title: 'Bad Request' })), MESSAGE);
    assert.equal(extractServerMessage(JSON.stringify({ type: 'https://tools.ietf.org/html/rfc9110#section-15.5.2', title: 'Unauthorized', status: 401 })), 'Unauthorized');
});

test('bodies without a message give null', () => {
    for (const body of ['', '   ', '""', '{}', '{"status":401}', '{"message":"  "}', 'null', '[]']) {
        assert.equal(extractServerMessage(body), null, 'body: ' + JSON.stringify(body));
    }
});

test('other JSON values are returned as text', () => {
    assert.equal(extractServerMessage('42'), '42');
    assert.equal(extractServerMessage('true'), 'true');
});

test('a markup body, such as a proxy error page, gives null', () => {
    const page = '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>';
    assert.equal(extractServerMessage(page), null);
    assert.equal(extractServerMessage('\n  <html><body>Error</body></html>'), null);
});

test('long messages are cut to MAX_SERVER_MESSAGE_LENGTH characters ending in an ellipsis', () => {
    const long = 'x'.repeat(5000);
    for (const body of [long, JSON.stringify(long), JSON.stringify({ message: long }), JSON.stringify({ title: long })]) {
        const message = extractServerMessage(body);
        assert.equal(message.length, MAX_SERVER_MESSAGE_LENGTH);
        assert.ok(message.endsWith('…'));
        assert.ok(message.startsWith('x'.repeat(MAX_SERVER_MESSAGE_LENGTH - 1)));
    }
    const exact = 'y'.repeat(MAX_SERVER_MESSAGE_LENGTH);
    assert.equal(extractServerMessage(exact), exact);
});

test('capping never splits an emoji into a lone surrogate', () => {
    // The cut lands on a high surrogate with the first body, and on a low one with the second.
    for (const body of ['😀'.repeat(150), 'a' + '😀'.repeat(150)]) {
        const message = extractServerMessage(body);
        assert.ok(message.isWellFormed(), 'body starts with: ' + body.slice(0, 3));
        assert.ok(message.length <= MAX_SERVER_MESSAGE_LENGTH);
        assert.ok(message.endsWith('😀…'));
    }
});
