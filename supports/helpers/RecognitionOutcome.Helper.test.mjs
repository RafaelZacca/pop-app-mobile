// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/RecognitionOutcome.Helper.test.mjs
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    MAX_LISTEN_ATTEMPTS,
    RETRY_PAUSE_MS,
    RECORDING_DURATION_MS,
    classifyRecognitionError,
    nextStep,
    formatAttemptFailedLine,
    formatStoppedLine,
    formatRecordingStoppedLine,
    describeErrorName,
    waitUnlessAborted,
} from './RecognitionOutcome.Helper.ts';
import { RecognitionErrors, RETRY_BUTTON_LABEL } from '../constants/RecognitionErrors.Constant.ts';

const ALL_KINDS = ['noMatch', 'unusableAudio', 'unauthorized', 'serviceUnavailable', 'serviceTimeout', 'network', 'microphone', 'other'];

test('the run uses 3 attempts, a 2 s pause and 20 s recordings', () => {
    assert.equal(MAX_LISTEN_ATTEMPTS, 3);
    assert.equal(RETRY_PAUSE_MS, 2000);
    assert.equal(RECORDING_DURATION_MS, 20000);
});

test('HTTP error responses are classified by status', () => {
    const expected = { 404: 'noMatch', 422: 'unusableAudio', 401: 'unauthorized', 502: 'serviceUnavailable', 504: 'serviceTimeout' };
    for (const [status, kind] of Object.entries(expected)) {
        const description = 'HTTP ' + status;
        assert.deepEqual(classifyRecognitionError(new Response(null, { status: Number(status) })), { kind, description });
        assert.deepEqual(classifyRecognitionError({ status: Number(status) }), { kind, description });
    }
});

test('other HTTP statuses are classified as other', () => {
    for (const status of [400, 500, 418]) {
        assert.deepEqual(classifyRecognitionError(new Response(null, { status })), { kind: 'other', description: 'HTTP ' + status });
    }
});

test('a fetch TypeError is a network error', () => {
    assert.deepEqual(classifyRecognitionError(new TypeError('Network request failed')), { kind: 'network', description: 'network error' });
});

test('anything else is an unexpected error described by its name only', () => {
    assert.deepEqual(classifyRecognitionError(new Error('x')), { kind: 'other', description: 'unexpected error (Error)' });
    assert.deepEqual(classifyRecognitionError(undefined), { kind: 'other', description: 'unexpected error (undefined)' });
    assert.deepEqual(classifyRecognitionError(null), { kind: 'other', description: 'unexpected error (null)' });
    assert.deepEqual(classifyRecognitionError('text'), { kind: 'other', description: 'unexpected error (string)' });
    const abort = new Error('Aborted');
    abort.name = 'AbortError';
    assert.deepEqual(classifyRecognitionError(abort), { kind: 'other', description: 'unexpected error (AbortError)' });
    assert.equal(describeErrorName({ name: 'NotAllowedError' }), 'NotAllowedError');
});

test('descriptions never carry bodies, tokens, audio or paths', async () => {
    const base64 = 'SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA'.repeat(10);
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJl';
    const response = new Response(JSON.stringify({ base64, authorization: 'Bearer ' + jwt }), { status: 502 });
    const path = '/Users/someone/Library/Developer/CoreSimulator/Devices/ABC/data/recording-1.caf';
    const failures = [
        classifyRecognitionError(response),
        classifyRecognitionError(new Error('Could not read ' + path)),
        classifyRecognitionError(new TypeError('Network request failed: Bearer ' + jwt)),
    ];
    for (const { description } of failures) {
        for (const secret of [base64.slice(0, 40), 'Bearer', jwt, 'eyJ', path, '/Users/']) {
            assert.ok(!description.includes(secret), description + ' contains ' + secret);
        }
    }
    // The body is left unread.
    assert.equal(response.bodyUsed, false);
});

test('unrecognised recordings are recorded again until the third attempt', () => {
    for (const kind of ['noMatch', 'unusableAudio']) {
        assert.equal(nextStep(kind, 1, false), 'listenAgain');
        assert.equal(nextStep(kind, 2, false), 'listenAgain');
        assert.equal(nextStep(kind, 3, false), 'stop');
        assert.equal(nextStep(kind, 2, true), 'listenAgain');
    }
});

test('a rejected session is renewed once per run, at any attempt', () => {
    assert.equal(nextStep('unauthorized', 1, false), 'renewSession');
    assert.equal(nextStep('unauthorized', 3, false), 'renewSession');
    assert.equal(nextStep('unauthorized', 1, true), 'stop');
    assert.equal(nextStep('unauthorized', 3, true), 'stop');
});

test('service, request, network and microphone failures stop at once', () => {
    for (const status of [400, 500, 502, 504]) {
        assert.equal(nextStep(classifyRecognitionError({ status }).kind, 1, false), 'stop', 'HTTP ' + status);
    }
    for (const kind of ['serviceUnavailable', 'serviceTimeout', 'network', 'microphone', 'other']) {
        assert.equal(nextStep(kind, 1, false), 'stop', kind);
    }
});

// Plays a scripted list of failures through nextStep the way the modal's listen run does.
function simulateRun(kinds) {
    let attempt = 1;
    let sessionRenewed = false;
    let requests = 0;
    for (const kind of kinds) {
        requests++;
        const step = nextStep(kind, attempt, sessionRenewed);
        if (step === 'stop') {
            return { requests, attempt, lastKind: kind };
        }
        if (step === 'renewSession') {
            sessionRenewed = true;
        }
        else {
            attempt++;
        }
    }
    return { requests, attempt, lastKind: null };
}

test('a mix of 404 and 422 shares one cap and keeps the last kind', () => {
    assert.deepEqual(simulateRun(['noMatch', 'unusableAudio', 'noMatch', 'noMatch']), { requests: 3, attempt: 3, lastKind: 'noMatch' });
    assert.deepEqual(simulateRun(['noMatch', 'noMatch', 'unusableAudio', 'noMatch']), { requests: 3, attempt: 3, lastKind: 'unusableAudio' });
});

test('a session renewal resends without using up an attempt', () => {
    assert.deepEqual(simulateRun(['unauthorized', 'noMatch', 'noMatch', 'noMatch', 'noMatch']), { requests: 4, attempt: 3, lastKind: 'noMatch' });
    assert.deepEqual(simulateRun(['unauthorized', 'unauthorized', 'noMatch']), { requests: 2, attempt: 1, lastKind: 'unauthorized' });
});

test('log lines are single lines in the documented format', () => {
    const lines = [
        [formatAttemptFailedLine(1, 'HTTP 404', 'listenAgain'), '[Recognition] attempt 1/3 failed: HTTP 404, listening again in 2 s'],
        [formatAttemptFailedLine(1, 'HTTP 401', 'renewSession'), '[Recognition] attempt 1/3 failed: HTTP 401, signing in again and resending the recording'],
        [formatStoppedLine(3, 'HTTP 404'), '[Recognition] stopped after attempt 3: HTTP 404'],
        [formatStoppedLine(1, 'network error'), '[Recognition] stopped after attempt 1: network error'],
        [formatStoppedLine(1, 'HTTP 401'), '[Recognition] stopped after attempt 1: HTTP 401'],
        [formatRecordingStoppedLine(1, 'microphone permission denied'), '[Recognition] stopped before sending attempt 1: microphone permission denied'],
        [formatRecordingStoppedLine(2, 'recording could not start (Error)'), '[Recognition] stopped before sending attempt 2: recording could not start (Error)'],
    ];
    for (const [actual, expected] of lines) {
        assert.equal(actual, expected);
        assert.ok(actual.startsWith('[Recognition] '));
        assert.doesNotMatch(actual, /[\r\n]/);
    }
});

test('waitUnlessAborted resolves after the given time', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        let resolved = false;
        const wait = waitUnlessAborted(RECORDING_DURATION_MS, new AbortController().signal).then(() => { resolved = true; });
        mock.timers.tick(RECORDING_DURATION_MS - 1);
        await Promise.resolve();
        assert.equal(resolved, false);
        mock.timers.tick(1);
        await wait;
        assert.equal(resolved, true);
    }
    finally {
        mock.timers.reset();
    }
});

test('waitUnlessAborted rejects with an AbortError when aborted mid-wait', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const controller = new AbortController();
        let resolved = false;
        const wait = waitUnlessAborted(RECORDING_DURATION_MS, controller.signal).then(() => { resolved = true; });
        mock.timers.tick(5000);
        controller.abort();
        await assert.rejects(wait, { name: 'AbortError' });
        mock.timers.tick(RECORDING_DURATION_MS);
        await Promise.resolve();
        assert.equal(resolved, false);
    }
    finally {
        mock.timers.reset();
    }
});

test('waitUnlessAborted rejects at once when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(waitUnlessAborted(RETRY_PAUSE_MS, controller.signal), { name: 'AbortError' });
});

test('every failure kind has Spanish copy, exactly as approved', () => {
    const expected = {
        noMatch: ['No pudimos reconocer la canción', 'Acerca el teléfono a la música e inténtalo de nuevo.'],
        unusableAudio: ['No pudimos procesar la grabación', 'Intenta con una grabación más clara, cerca de la música.'],
        serviceUnavailable: ['El servicio de reconocimiento no está disponible', 'Inténtalo de nuevo en unos minutos.'],
        serviceTimeout: ['El servicio de reconocimiento tardó demasiado', 'Inténtalo de nuevo en unos minutos.'],
        unauthorized: ['No pudimos iniciar tu sesión', 'Revisa tu conexión e inténtalo de nuevo.'],
        network: ['No pudimos conectar con el servidor', 'Revisa tu conexión e inténtalo de nuevo.'],
        other: ['Algo salió mal', 'Inténtalo de nuevo más tarde.'],
        microphone: ['No podemos usar el micrófono', 'Permite el acceso al micrófono en los ajustes e inténtalo de nuevo.'],
    };
    assert.deepEqual(Object.keys(RecognitionErrors).sort(), [...ALL_KINDS].sort());
    for (const kind of ALL_KINDS) {
        const { title, message } = RecognitionErrors[kind];
        assert.ok(title && message, kind);
        assert.deepEqual([title, message], expected[kind], kind);
    }
    assert.equal(RETRY_BUTTON_LABEL, 'Reintentar');
});

test('the Loading modal uses these rules and never logs a raw error', () => {
    const source = readFileSync(new URL('../../modals/Loading.Modal.tsx', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /console\.error/);
    assert.doesNotMatch(source, /Recognition error/);
    assert.match(source, /waitUnlessAborted\(RECORDING_DURATION_MS, signal\)/);
    assert.match(source, /waitUnlessAborted\(RETRY_PAUSE_MS, signal\)/);
    assert.match(source, /nextStep\(/);
    assert.match(source, /await authenticate\(signal\)/);
    assert.match(source, /if \(!permission\.granted\)/);
});
