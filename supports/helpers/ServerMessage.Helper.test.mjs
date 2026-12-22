// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/ServerMessage.Helper.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractServerMessage } from './ServerMessage.Helper.ts';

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
