// Run with:
// node --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test supports/helpers/RecognitionOutcome.Helper.test.mjs
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    MAX_LISTEN_ATTEMPTS,
    RETRY_PAUSE_MS,
    RECORDING_DURATION_MS,
    UPLOAD_TIMEOUT_MS,
    PREVIOUS_SESSION_WAIT_MS,
    classifyRecognitionError,
    nextStep,
    retryResendsRecording,
    formatAttemptFailedLine,
    formatStoppedLine,
    formatRecordingStoppedLine,
    describeErrorName,
    waitUnlessAborted,
    withUploadTimeout,
    runListen,
    createListenSession,
    createListenSessionChain,
} from './RecognitionOutcome.Helper.ts';
import { RecognitionErrors } from '../constants/RecognitionErrors.Constant.ts';

const es = JSON.parse(readFileSync(new URL('../../resources/translations/es.json', import.meta.url), 'utf8'));
const inSpanish = (key) => key.split('.').reduce((node, part) => node?.[part], es);

const ALL_KINDS = ['noMatch', 'unusableAudio', 'unauthorized', 'serviceUnavailable', 'serviceTimeout', 'uploadTimeout', 'network', 'microphone', 'invalidResponse', 'other'];

test('the run uses 3 attempts, a 2 s pause, 20 s recordings, a 30 s answer limit and waits at most 5 s for the previous session', () => {
    assert.equal(MAX_LISTEN_ATTEMPTS, 3);
    assert.equal(RETRY_PAUSE_MS, 2000);
    assert.equal(RECORDING_DURATION_MS, 20000);
    assert.equal(UPLOAD_TIMEOUT_MS, 30000);
    assert.equal(PREVIOUS_SESSION_WAIT_MS, 5000);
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

test('classifyRecognitionError: a TimeoutError is an upload timeout', () => {
    const timeout = Object.assign(new Error('Timed out'), { name: 'TimeoutError' });
    assert.deepEqual(classifyRecognitionError(timeout), { kind: 'uploadTimeout', description: 'no response within 30 s' });
    assert.deepEqual(classifyRecognitionError({ name: 'TimeoutError' }), { kind: 'uploadTimeout', description: 'no response within 30 s' });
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

test('retryResendsRecording: only timeouts, connection failures and bad responses resend', () => {
    const resending = ['uploadTimeout', 'network', 'invalidResponse'];
    assert.equal(ALL_KINDS.length, 10);
    for (const kind of ALL_KINDS) {
        assert.equal(retryResendsRecording(kind), resending.includes(kind), kind);
    }
});

// Fake side effects for runListen. Every call is recorded in `calls`, in order. `uploads`
// scripts what each upload does: a status (rejects with a Response, like apiPost), 'song'
// (resolves), 'hang' (never answers; rejects with an AbortError once its signal is
// aborted, like fetch), { value } (resolves with that value, which is not a song unless
// it is { title: 'Song' }), or an Error to reject with. `abortAt` aborts the run while
// that effect is in progress (for example 'upload:2' aborts during the second upload).
// An aborted upload rejects with an AbortError, like fetch, unless `answerAfterAbort`
// (a response that was already on its way). Each upload's idempotency key is recorded
// in `keys`, in order.
// `memory` is the ListenMemory every `run()` shares, like the modal's runs (Reintentar).
function fakeRun({ uploads = [], permission = true, failAt = {}, abortAt = null, authenticateError = null, answerAfterAbort = false, memory = { kept: null } } = {}) {
    const controller = new AbortController();
    const calls = [];
    const keys = [];
    const uploadSignals = [];
    let keyCount = 0;
    const recordings = [];
    const failures = [];
    const lines = { retry: [], stop: [] };
    const counts = {};
    // Records the call and aborts if this is the step to abort at.
    const step = (name) => {
        counts[name] = (counts[name] ?? 0) + 1;
        calls.push(name);
        if (abortAt === name || abortAt === name + ':' + counts[name]) {
            controller.abort();
        }
    };
    const maybeFail = async (name) => {
        if (failAt[name]) throw failAt[name];
    };
    const effects = {
        record: {
            requestPermission: async () => { step('permission'); await maybeFail('permission'); return permission; },
            setAudioMode: async () => { step('audioMode'); await maybeFail('audioMode'); },
            createRecording: () => {
                const recording = { id: recordings.length + 1, stops: 0 };
                recordings.push(recording);
                return {
                    prepare: async () => { step('prepare'); await maybeFail('prepare'); },
                    start: async () => { step('start'); await maybeFail('start'); },
                    stopAndUnload: async () => { recording.stops++; step('stop'); await maybeFail('stop'); },
                    readBase64: async () => { step('read'); await maybeFail('read'); return 'clip-' + recording.id; },
                };
            },
        },
        upload: async (base64, key, signal) => {
            step('upload');
            calls[calls.length - 1] = 'upload ' + base64;
            keys.push(key);
            uploadSignals.push(signal);
            const outcome = uploads.shift();
            if (outcome === 'hang') {
                return new Promise((resolve, reject) => {
                    signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
                });
            }
            if (signal.aborted && !answerAfterAbort) {
                throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
            }
            if (outcome === 'song') return { title: 'Song' };
            if (outcome !== null && typeof outcome === 'object' && 'value' in outcome) return outcome.value;
            if (typeof outcome === 'number') throw new Response(null, { status: outcome });
            throw outcome ?? new Error('no scripted upload left');
        },
        createKey: () => 'key-' + (++keyCount),
        isSong: (value) => value?.title === 'Song',
        authenticate: async () => {
            step('authenticate');
            if (authenticateError) throw authenticateError;
        },
        wait: async (ms, signal) => {
            step('wait ' + ms);
            if (signal.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
        },
        navigate: (song) => calls.push('navigate ' + song.title),
        setFailure: (kind) => failures.push(kind),
        log: {
            retry: (line) => lines.retry.push(line),
            stop: (line) => lines.stop.push(line),
        },
    };
    return {
        run: () => runListen(effects, controller.signal, memory),
        abort: () => controller.abort(),
        calls, keys, uploadSignals, recordings, failures, lines, memory,
        // Each recording that was made was stopped and unloaded exactly once.
        assertEachRecordingReleasedOnce() {
            for (const recording of recordings) {
                assert.equal(recording.stops, 1, 'recording ' + recording.id + ' stopped ' + recording.stops + ' times');
            }
        },
    };
}

// The calls of one successful recording that ends with sending it.
const RECORD = (n) => ['permission', 'audioMode', 'prepare', 'start', 'wait 20000', 'stop', 'read', 'upload clip-' + n];

test('runListen: a recognised song navigates after one request and logs nothing', async () => {
    const run = fakeRun({ uploads: ['song'] });
    await run.run();
    assert.deepEqual(run.calls, [...RECORD(1), 'navigate Song']);
    assert.deepEqual(run.failures, [null]);
    assert.deepEqual(run.lines, { retry: [], stop: [] });
    run.assertEachRecordingReleasedOnce();
});

test('runListen: unrecognised recordings are recorded again up to 3 attempts, then it stops', async () => {
    const run = fakeRun({ uploads: [404, 404, 404, 404] });
    await run.run();
    assert.deepEqual(run.calls, [...RECORD(1), 'wait 2000', ...RECORD(2), 'wait 2000', ...RECORD(3)]);
    assert.deepEqual(run.failures, [null, 'noMatch']);
    assert.deepEqual(run.lines.retry, [
        '[Recognition] attempt 1/3 failed: HTTP 404, listening again in 2 s',
        '[Recognition] attempt 2/3 failed: HTTP 404, listening again in 2 s',
    ]);
    assert.deepEqual(run.lines.stop, ['[Recognition] stopped after attempt 3: HTTP 404']);
    run.assertEachRecordingReleasedOnce();
});

test('runListen: a mix of 404 and 422 shares one cap and shows the last kind', async () => {
    for (const [uploads, kind] of [[[404, 422, 404, 404], 'noMatch'], [[404, 404, 422, 404], 'unusableAudio']]) {
        const run = fakeRun({ uploads });
        await run.run();
        assert.equal(run.calls.filter((call) => call.startsWith('upload')).length, 3);
        assert.deepEqual(run.failures, [null, kind]);
        assert.equal(run.lines.stop.length, 1);
    }
});

test('runListen: a song after an unrecognised attempt navigates', async () => {
    const run = fakeRun({ uploads: [404, 'song'] });
    await run.run();
    assert.deepEqual(run.calls, [...RECORD(1), 'wait 2000', ...RECORD(2), 'navigate Song']);
    assert.deepEqual(run.failures, [null]);
    assert.deepEqual(run.lines.stop, []);
});

test('runListen: service, request and network failures stop at once', async () => {
    const cases = [
        [502, 'serviceUnavailable', 'HTTP 502'],
        [504, 'serviceTimeout', 'HTTP 504'],
        [500, 'other', 'HTTP 500'],
        [400, 'other', 'HTTP 400'],
        [new TypeError('Network request failed'), 'network', 'network error'],
    ];
    for (const [outcome, kind, description] of cases) {
        const run = fakeRun({ uploads: [outcome, 'song'] });
        await run.run();
        assert.deepEqual(run.calls, RECORD(1), description);
        assert.deepEqual(run.failures, [null, kind], description);
        assert.deepEqual(run.lines, { retry: [], stop: ['[Recognition] stopped after attempt 1: ' + description] });
    }
});

test('runListen: a rejected session signs in again once and resends the same recording', async () => {
    const run = fakeRun({ uploads: [401, 'song'] });
    await run.run();
    assert.deepEqual(run.calls, [...RECORD(1), 'authenticate', 'upload clip-1', 'navigate Song']);
    assert.equal(run.recordings.length, 1);
    assert.deepEqual(run.lines.retry, ['[Recognition] attempt 1/3 failed: HTTP 401, signing in again and resending the recording']);
    run.assertEachRecordingReleasedOnce();
});

test('runListen: each recording gets its own key', async () => {
    const run = fakeRun({ uploads: [404, 422, 'song'] });
    await run.run();
    assert.deepEqual(run.calls.filter((call) => call.startsWith('upload')), ['upload clip-1', 'upload clip-2', 'upload clip-3']);
    assert.deepEqual(run.keys, ['key-1', 'key-2', 'key-3']);
    assert.equal(new Set(run.keys).size, 3);
});

test('runListen: a resend after a 401 keeps the body and key', async () => {
    const run = fakeRun({ uploads: [401, 'song'] });
    await run.run();
    assert.deepEqual(run.calls.filter((call) => call.startsWith('upload')), ['upload clip-1', 'upload clip-1']);
    assert.deepEqual(run.keys, ['key-1', 'key-1']);
});

test('runListen: a session renewal does not use up an attempt', async () => {
    const run = fakeRun({ uploads: [401, 404, 404, 404, 404] });
    await run.run();
    assert.deepEqual(run.calls.filter((call) => call.startsWith('upload')), ['upload clip-1', 'upload clip-1', 'upload clip-2', 'upload clip-3']);
    assert.equal(run.calls.filter((call) => call === 'authenticate').length, 1);
    assert.deepEqual(run.lines.stop, ['[Recognition] stopped after attempt 3: HTTP 404']);
    assert.deepEqual(run.failures, [null, 'noMatch']);
});

test('runListen: a second rejected session in the run stops with the session error', async () => {
    const run = fakeRun({ uploads: [401, 401, 'song'] });
    await run.run();
    assert.deepEqual(run.calls, [...RECORD(1), 'authenticate', 'upload clip-1']);
    assert.deepEqual(run.failures, [null, 'unauthorized']);
    assert.deepEqual(run.lines.stop, ['[Recognition] stopped after attempt 1: HTTP 401']);

    // Also after a renewal at an earlier attempt.
    const later = fakeRun({ uploads: [401, 404, 401, 'song'] });
    await later.run();
    assert.equal(later.calls.filter((call) => call === 'authenticate').length, 1);
    assert.deepEqual(later.failures, [null, 'unauthorized']);
    assert.deepEqual(later.lines.stop, ['[Recognition] stopped after attempt 2: HTTP 401']);
});

test('runListen: a denied microphone stops before recording or sending', async () => {
    const run = fakeRun({ permission: false, uploads: ['song'] });
    await run.run();
    assert.deepEqual(run.calls, ['permission']);
    assert.deepEqual(run.failures, [null, 'microphone']);
    assert.deepEqual(run.lines, { retry: [], stop: ['[Recognition] stopped before sending attempt 1: microphone permission denied'] });
});

test('runListen: a recording that cannot start is a microphone failure and is released once', async () => {
    for (const failing of ['audioMode', 'prepare', 'start']) {
        const run = fakeRun({ failAt: { [failing]: new Error('native details /Users/someone') }, uploads: ['song'] });
        await run.run();
        assert.ok(!run.calls.some((call) => call.startsWith('upload')), failing);
        assert.deepEqual(run.failures, [null, 'microphone'], failing);
        assert.deepEqual(run.lines.stop, ['[Recognition] stopped before sending attempt 1: recording could not start (Error)'], failing);
        assert.equal(run.recordings.length, failing === 'audioMode' ? 0 : 1, failing);
        run.assertEachRecordingReleasedOnce();
    }
});

test('runListen: a recording that cannot be read is another failure and is released once', async () => {
    for (const failing of ['stop', 'read']) {
        const run = fakeRun({ failAt: { [failing]: new RangeError('file:///data/recording-1.m4a') }, uploads: ['song'] });
        await run.run();
        assert.ok(!run.calls.some((call) => call.startsWith('upload')), failing);
        assert.deepEqual(run.failures, [null, 'other'], failing);
        assert.deepEqual(run.lines.stop, ['[Recognition] stopped before sending attempt 1: recording could not be read (RangeError)'], failing);
        run.assertEachRecordingReleasedOnce();
    }
});

test('runListen: an unexpected error is logged by its name only', async () => {
    const run = fakeRun({ uploads: [401], authenticateError: new Error('Bearer eyJhbGciOiJIUzI1NiJ9 at /Users/someone') });
    await run.run();
    assert.deepEqual(run.failures, [null, 'other']);
    assert.deepEqual(run.lines.stop, ['[Recognition] stopped after attempt 1: unexpected error (Error)']);
});

test('runListen: aborting at any step ends the run silently and releases the recording once', async () => {
    const renewLine = '[Recognition] attempt 1/3 failed: HTTP 401, signing in again and resending the recording';
    const retryLine = '[Recognition] attempt 1/3 failed: HTTP 404, listening again in 2 s';
    // [abort during this step, what the uploads answer, the calls made, the retry lines logged]
    const cases = [
        ['permission', [401, 'song'], ['permission'], []],
        ['audioMode', [401, 'song'], ['permission', 'audioMode'], []],
        ['prepare', [401, 'song'], ['permission', 'audioMode', 'prepare', 'stop'], []],
        ['start', [401, 'song'], ['permission', 'audioMode', 'prepare', 'start', 'stop'], []],
        ['wait 20000', [401, 'song'], ['permission', 'audioMode', 'prepare', 'start', 'wait 20000', 'stop'], []],
        ['stop', [401, 'song'], ['permission', 'audioMode', 'prepare', 'start', 'wait 20000', 'stop'], []],
        ['read', [401, 'song'], ['permission', 'audioMode', 'prepare', 'start', 'wait 20000', 'stop', 'read'], []],
        ['upload:1', [401, 'song'], RECORD(1), []],
        ['authenticate', [401, 'song'], [...RECORD(1), 'authenticate'], [renewLine]],
        ['upload:2', [401, 'song'], [...RECORD(1), 'authenticate', 'upload clip-1'], [renewLine]],
        ['wait 2000', [404, 'song'], [...RECORD(1), 'wait 2000'], [retryLine]],
    ];
    for (const [abortAt, uploads, calls, retry] of cases) {
        const run = fakeRun({ abortAt, uploads });
        await run.run();
        assert.deepEqual(run.calls, calls, abortAt);
        assert.deepEqual(run.failures, [null], abortAt);
        assert.deepEqual(run.lines, { retry, stop: [] }, abortAt);
        run.assertEachRecordingReleasedOnce();
    }
});

test('runListen: an upload that answers after the abort is ignored', async () => {
    for (const outcome of ['song', 404, 502]) {
        const run = fakeRun({ uploads: [outcome], abortAt: 'upload', answerAfterAbort: true });
        await run.run();
        assert.deepEqual(run.calls, RECORD(1), String(outcome));
        assert.deepEqual(run.failures, [null], String(outcome));
        assert.deepEqual(run.lines, { retry: [], stop: [] }, String(outcome));
    }
});

test('runListen: a response that is not a song stops with invalidResponse', async () => {
    for (const value of [null, {}, { title: 'x' }, '<html>QA</html>']) {
        const run = fakeRun({ uploads: [{ value }, 'song'] });
        await run.run();
        assert.deepEqual(run.calls, RECORD(1), JSON.stringify(value));
        assert.deepEqual(run.failures, [null, 'invalidResponse'], JSON.stringify(value));
        assert.deepEqual(run.lines, { retry: [], stop: ['[Recognition] stopped after attempt 1: response is not a song'] });
        assert.deepEqual(run.memory.kept, { base64: 'clip-1', key: 'key-1' }, JSON.stringify(value));
    }
});

test('runListen: an upload with no answer stops after 30 s with the timeout failure', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const run = fakeRun({ uploads: ['hang', 'song'] });
        const running = run.run();
        await settle();
        mock.timers.tick(UPLOAD_TIMEOUT_MS - 1);
        await settle();
        assert.deepEqual(run.failures, [null]);
        assert.deepEqual(run.lines.stop, []);

        mock.timers.tick(1);
        await running;
        assert.deepEqual(run.calls, RECORD(1));
        assert.deepEqual(run.failures, [null, 'uploadTimeout']);
        assert.deepEqual(run.lines, { retry: [], stop: ['[Recognition] stopped after attempt 1: no response within 30 s'] });
        assert.equal(run.uploadSignals[0].aborted, true);
        assert.deepEqual(run.memory.kept, { base64: 'clip-1', key: 'key-1' });

        // Nothing more is sent by itself.
        mock.timers.tick(2 * UPLOAD_TIMEOUT_MS);
        await settle();
        assert.deepEqual(run.calls, RECORD(1));
        assert.equal(run.lines.stop.length, 1);
    }
    finally {
        mock.timers.reset();
    }
});

test('runListen: aborting keeps nothing and logs nothing', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const run = fakeRun({ uploads: ['hang'] });
        const running = run.run();
        await settle();
        mock.timers.tick(5000);
        run.abort();
        await running;
        mock.timers.tick(UPLOAD_TIMEOUT_MS);
        await settle();
        assert.deepEqual(run.calls, RECORD(1));
        assert.deepEqual(run.failures, [null]);
        assert.deepEqual(run.lines, { retry: [], stop: [] });
        assert.equal(run.memory.kept, null);

        // Also while resending a kept upload: it is dropped, not kept again.
        const resend = fakeRun({ uploads: ['hang'], memory: { kept: { base64: 'clip-9', key: 'key-9' } } });
        const resending = resend.run();
        await settle();
        resend.abort();
        await resending;
        mock.timers.tick(UPLOAD_TIMEOUT_MS);
        await settle();
        assert.deepEqual(resend.calls, ['upload clip-9']);
        assert.deepEqual(resend.lines, { retry: [], stop: [] });
        assert.equal(resend.memory.kept, null);
    }
    finally {
        mock.timers.reset();
    }
});

test('runListen: Reintentar resends the kept recording without recording', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const run = fakeRun({ uploads: ['hang', 'hang', 'song'] });
        const first = run.run();
        await settle();
        mock.timers.tick(UPLOAD_TIMEOUT_MS);
        await first;
        assert.deepEqual(run.memory.kept, { base64: 'clip-1', key: 'key-1' });

        // The resend times out too: the same pair is kept again.
        let before = run.calls.length;
        const second = run.run();
        await settle();
        mock.timers.tick(UPLOAD_TIMEOUT_MS);
        await second;
        assert.deepEqual(run.calls.slice(before), ['upload clip-1']);
        assert.deepEqual(run.failures, [null, 'uploadTimeout', null, 'uploadTimeout']);
        assert.deepEqual(run.memory.kept, { base64: 'clip-1', key: 'key-1' });

        before = run.calls.length;
        await run.run();
        assert.deepEqual(run.calls.slice(before), ['upload clip-1', 'navigate Song']);
        assert.deepEqual(run.keys, ['key-1', 'key-1', 'key-1']);
        assert.equal(run.recordings.length, 1);
        assert.equal(run.memory.kept, null);
        assert.deepEqual(run.failures, [null, 'uploadTimeout', null, 'uploadTimeout', null]);
    }
    finally {
        mock.timers.reset();
    }
});

test('runListen: a network failure keeps the recording for Reintentar', async () => {
    const run = fakeRun({ uploads: [new TypeError('Network request failed'), 'song'] });
    await run.run();
    assert.deepEqual(run.failures, [null, 'network']);
    assert.deepEqual(run.memory.kept, { base64: 'clip-1', key: 'key-1' });

    const before = run.calls.length;
    await run.run();
    assert.deepEqual(run.calls.slice(before), ['upload clip-1', 'navigate Song']);
    assert.deepEqual(run.keys, ['key-1', 'key-1']);
    assert.equal(run.memory.kept, null);
});

test('runListen: Reintentar after a response that is not a song resends the same recording', async () => {
    const run = fakeRun({ uploads: [{ value: {} }, 'song'] });
    await run.run();
    const before = run.calls.length;
    await run.run();
    assert.deepEqual(run.calls.slice(before), ['upload clip-1', 'navigate Song']);
    assert.deepEqual(run.keys, ['key-1', 'key-1']);
});

test('runListen: other failures keep nothing and Reintentar records again', async () => {
    // [case, fakeRun options]
    const cases = [
        ['HTTP 400', { uploads: [400, 'song'] }],
        ['HTTP 500', { uploads: [500, 'song'] }],
        ['HTTP 502', { uploads: [502, 'song'] }],
        ['HTTP 504', { uploads: [504, 'song'] }],
        ['HTTP 401 twice', { uploads: [401, 401, 'song'] }],
        ['HTTP 404 three times', { uploads: [404, 404, 404, 'song'] }],
        ['HTTP 422 three times', { uploads: [422, 422, 422, 'song'] }],
        ['microphone denied', { permission: false }],
        ['recording unreadable', { failAt: { read: new Error('x') } }],
        ['unexpected error', { uploads: [401, 'song'], authenticateError: new Error('x') }],
    ];
    for (const [name, options] of cases) {
        const run = fakeRun(options);
        await run.run();
        assert.equal(run.memory.kept, null, name);
        const keysBefore = run.keys.length;
        const before = run.calls.length;
        await run.run();
        assert.equal(run.calls[before], 'permission', name);
        // Any upload of the new run carries a key not used before.
        for (const key of run.keys.slice(keysBefore)) {
            assert.ok(!run.keys.slice(0, keysBefore).includes(key), name + ' reused ' + key);
        }
        if (options.uploads?.at(-1) === 'song' && !options.authenticateError) {
            assert.deepEqual(run.calls.slice(before), [...RECORD(run.recordings.length), 'navigate Song'], name);
        }
    }
});

test('runListen: the upload gets a signal that aborts when the run is aborted', async () => {
    const run = fakeRun({ uploads: ['hang'] });
    const running = run.run();
    await settle();
    assert.equal(run.uploadSignals.length, 1);
    assert.equal(run.uploadSignals[0].aborted, false);
    run.abort();
    assert.equal(run.uploadSignals[0].aborted, true);
    await running;
    assert.deepEqual(run.lines, { retry: [], stop: [] });
});

// A promise with its resolve and reject exposed, to hold a fake step until the test lets it go.
function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

// Lets every pending promise callback run.
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('runListen: a recording given up on any path ends the run only after it is released', async () => {
    // [how the recording is given up, the step it happens in, what that step does]
    const cases = [
        ['abort in prepare', 'prepare', 'abort'],
        ['abort in start', 'start', 'abort'],
        ['prepare rejects', 'prepare', 'reject'],
        ['start rejects', 'start', 'reject'],
        ['abort in wait', 'wait', 'abort'],
    ];
    for (const [name, at, action] of cases) {
        const controller = new AbortController();
        const unloaded = deferred();
        let stops = 0;
        let uploads = 0;
        let navigations = 0;
        // Aborts the run or throws, when this is the step the case gives the recording up in.
        const step = (current) => {
            if (current !== at) return;
            if (action === 'reject') throw new Error('native details');
            controller.abort();
        };
        const effects = {
            record: {
                requestPermission: async () => true,
                setAudioMode: async () => {},
                createRecording: () => ({
                    prepare: async () => step('prepare'),
                    start: async () => step('start'),
                    stopAndUnload: () => {
                        stops++;
                        return unloaded.promise;
                    },
                    readBase64: async () => 'clip',
                }),
            },
            upload: async () => {
                uploads++;
                throw new Error('not reached');
            },
            authenticate: async () => {},
            wait: async (ms, signal) => {
                step('wait');
                if (signal.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
            },
            navigate: () => {
                navigations++;
            },
            setFailure: () => {},
            log: { retry: () => {}, stop: () => {} },
        };

        let ended = false;
        const run = runListen(effects, controller.signal).then(() => {
            ended = true;
        });
        await settle();
        assert.equal(stops, 1, name);
        assert.equal(ended, false, name + ': the run ended before the recording was released');

        unloaded.resolve();
        await run;
        assert.equal(ended, true, name);
        assert.equal(stops, 1, name);
        assert.equal(uploads, 0, name + ': uploaded a given-up recording');
        assert.equal(navigations, 0, name + ': navigated');
    }
});

// A fake listen run for createListenSession: each call is recorded with its signal and
// waits on its own deferred, so the test decides when the run ends.
function fakeSessionRun() {
    const runs = [];
    const run = (signal) => {
        const done = deferred();
        runs.push({ signal, done });
        return done.promise;
    };
    return { run, runs };
}

test('createListenSession: runs with a signal that is not aborted', async () => {
    const { run, runs } = fakeSessionRun();
    const session = createListenSession(run);
    const listening = session.listen();
    await settle();
    assert.equal(runs.length, 1);
    assert.equal(runs[0].signal.aborted, false);
    runs[0].done.resolve();
    await listening;
});

test('createListenSession: a second listen while running does not start another run', async () => {
    const { run, runs } = fakeSessionRun();
    const session = createListenSession(run);
    const first = session.listen();
    const second = session.listen();
    await settle();
    assert.equal(runs.length, 1);
    assert.equal(first, second);
    runs[0].done.resolve();
    await first;
});

test('createListenSession: listen runs again after the run ended', async () => {
    const { run, runs } = fakeSessionRun();
    const session = createListenSession(run);
    const first = session.listen();
    await settle();
    runs[0].done.resolve();
    await first;
    await session.idle();

    const again = session.listen();
    await settle();
    assert.equal(runs.length, 2);
    assert.equal(runs[1].signal, runs[0].signal);
    assert.equal(runs[1].signal.aborted, false);
    runs[1].done.resolve();
    await again;
});

test('createListenSession: end aborts the running signal and later listens do nothing', async () => {
    const { run, runs } = fakeSessionRun();
    const session = createListenSession(run);
    const listening = session.listen();
    await settle();
    session.end();
    assert.equal(runs[0].signal.aborted, true);
    runs[0].done.resolve();
    await listening;

    await session.listen();
    await settle();
    assert.equal(runs.length, 1);
});

test('createListenSession: a session made after an ended one (Fast Refresh) starts with a fresh signal and waits for the old run to settle', async () => {
    const { run, runs } = fakeSessionRun();
    const old = createListenSession(run);
    const oldListening = old.listen();
    await settle();
    old.end();

    const session = createListenSession(run, old);
    const listening = session.listen();
    await settle();
    assert.equal(runs.length, 1, 'the new run started before the old one settled');

    runs[0].done.resolve();
    await oldListening;
    await settle();
    assert.equal(runs.length, 2);
    assert.equal(runs[1].signal.aborted, false);
    assert.notEqual(runs[1].signal, runs[0].signal);
    runs[1].done.resolve();
    await listening;
    assert.equal(runs.length, 2);
});

test('createListenSession: a session ended while waiting for the previous run never runs', async () => {
    const { run, runs } = fakeSessionRun();
    const old = createListenSession(run);
    old.listen();
    await settle();
    old.end();

    const session = createListenSession(run, old);
    const listening = session.listen();
    session.end();
    runs[0].done.resolve();
    await listening;
    await settle();
    assert.equal(runs.length, 1);
});

test('createListenSession: idle resolves even if the previous run rejected', async () => {
    const { run, runs } = fakeSessionRun();
    const old = createListenSession(run);
    const oldListening = old.listen();
    await settle();
    old.end();

    const session = createListenSession(run, old);
    const listening = session.listen();
    runs[0].done.reject(new Error('stop failed'));
    await assert.rejects(oldListening, /stop failed/);
    await old.idle();
    await settle();
    assert.equal(runs.length, 2);
    assert.equal(runs[1].signal.aborted, false);
    runs[1].done.resolve();
    await listening;
});

test('createListenSession: stops waiting for a previous run that never settles after PREVIOUS_SESSION_WAIT_MS and runs', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const { run, runs } = fakeSessionRun();
        const old = createListenSession(run);
        old.listen();
        await settle();
        old.end();

        const session = createListenSession(run, old);
        session.listen();
        mock.timers.tick(PREVIOUS_SESSION_WAIT_MS - 1);
        await settle();
        assert.equal(runs.length, 1, 'the new run started before the limit');

        mock.timers.tick(1);
        await settle();
        assert.equal(runs.length, 2);
        assert.equal(runs[1].signal.aborted, false);
        assert.notEqual(runs[1].signal, runs[0].signal);
    }
    finally {
        mock.timers.reset();
    }
});

test('createListenSession: a session ended during the limited wait never runs', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const { run, runs } = fakeSessionRun();
        const old = createListenSession(run);
        old.listen();
        await settle();
        old.end();

        const session = createListenSession(run, old);
        const listening = session.listen();
        mock.timers.tick(PREVIOUS_SESSION_WAIT_MS - 1);
        await settle();
        session.end();
        mock.timers.tick(PREVIOUS_SESSION_WAIT_MS);
        await listening;
        await settle();
        assert.equal(runs.length, 1);
    }
    finally {
        mock.timers.reset();
    }
});

test('createListenSession: a previous run that settles before the limit starts the new run with no added delay and clears the timer', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const scheduled = mock.method(globalThis, 'setTimeout');
    const cleared = mock.method(globalThis, 'clearTimeout');
    try {
        const { run, runs } = fakeSessionRun();
        const old = createListenSession(run);
        old.listen();
        await settle();
        old.end();

        const session = createListenSession(run, old);
        session.listen();
        await settle();
        assert.equal(runs.length, 1);
        assert.equal(scheduled.mock.callCount(), 1);
        assert.equal(scheduled.mock.calls[0].arguments[1], PREVIOUS_SESSION_WAIT_MS);

        runs[0].done.resolve();
        await settle();
        assert.equal(runs.length, 2, 'the new run waited for a timer after the previous run settled');
        assert.equal(cleared.mock.callCount(), 1);
        assert.deepEqual(cleared.mock.calls[0].arguments, [scheduled.mock.calls[0].result]);
    }
    finally {
        scheduled.mock.restore();
        cleared.mock.restore();
        mock.timers.reset();
    }
});

test('createListenSession: a previous session with no run in progress adds no delay', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const { run, runs } = fakeSessionRun();
        const old = createListenSession(run);
        const oldListening = old.listen();
        await settle();
        runs[0].done.resolve();
        await oldListening;
        old.end();

        const session = createListenSession(run, old);
        session.listen();
        await settle();
        assert.equal(runs.length, 2);
        assert.equal(runs[1].signal.aborted, false);
    }
    finally {
        mock.timers.reset();
    }
});

// A microphone shared by several screens that, like expo-av, allows one prepared recording
// at a time for the whole app: prepare throws while another recording is prepared and not
// yet released. Releasing a prepared recording waits on its own deferred (`release`), so
// the limit holds until the test resolves it. Unloading a recording that never prepared
// rejects at once, as expo-av does.
function fakeOneRecordingRecorder() {
    const recordings = [];
    let prepared = null;
    const createRecording = (screen) => {
        const recording = { id: recordings.length + 1, screen, prepares: 0, starts: 0, stops: 0, release: deferred() };
        recordings.push(recording);
        return {
            prepare: async () => {
                recording.prepares++;
                if (prepared !== null) throw new Error('Only one Recording object can be prepared at a given time.');
                prepared = recording;
            },
            start: async () => {
                recording.starts++;
            },
            stopAndUnload: async () => {
                recording.stops++;
                if (prepared !== recording) throw new Error('Cannot unload a Recording that has not been prepared.');
                await recording.release.promise;
                prepared = null;
            },
            readBase64: async () => 'clip-' + recording.id,
        };
    };
    return { recordings, createRecording, of: (screen) => recordings.filter((recording) => recording.screen === screen) };
}

// One Loading screen's listen run around the shared recorder. Its recording is under way
// until the screen is closed (the wait ends only when the signal aborts). It counts its
// runs and uploads and keeps its failures and log lines.
function fakeScreen(microphone, name) {
    const screen = { runs: 0, uploads: 0, failures: [], lines: { retry: [], stop: [] } };
    const effects = {
        record: {
            requestPermission: async () => true,
            setAudioMode: async () => {},
            createRecording: () => microphone.createRecording(name),
        },
        upload: async () => {
            screen.uploads++;
            return { title: 'Song' };
        },
        createKey: () => name + '-key',
        isSong: (value) => value?.title === 'Song',
        authenticate: async () => {},
        wait: (ms, signal) => new Promise((resolve, reject) => {
            const abort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            if (signal.aborted) abort();
            else signal.addEventListener('abort', abort, { once: true });
        }),
        navigate: () => {},
        setFailure: (kind) => screen.failures.push(kind),
        log: {
            retry: (line) => screen.lines.retry.push(line),
            stop: (line) => screen.lines.stop.push(line),
        },
    };
    screen.run = (signal) => {
        screen.runs++;
        return runListen(effects, signal, { kept: null });
    };
    return screen;
}

// Screen A is recording, then closed: its release starts and is held open.
async function closedWhileRecording(microphone, session) {
    session.listen();
    await settle();
    const [recording] = microphone.of('A');
    assert.equal(recording.starts, 1, 'A is not recording');
    session.end();
    await settle();
    assert.equal(recording.stops, 1, 'A did not start releasing');
    return recording;
}

test('createListenSessionChain: a reopened screen records only after the closed screen released the microphone', async () => {
    const microphone = fakeOneRecordingRecorder();
    const chain = createListenSessionChain();
    const a = fakeScreen(microphone, 'A');
    const b = fakeScreen(microphone, 'B');
    const sessionA = chain.next(a.run);
    const recordingA = await closedWhileRecording(microphone, sessionA);

    const sessionB = chain.next(b.run);
    sessionB.listen();
    await settle();
    assert.deepEqual(b.failures, [], 'B failed before A released the microphone');
    assert.deepEqual(b.lines, { retry: [], stop: [] });
    assert.deepEqual(microphone.of('B'), [], 'B prepared before A released');
    assert.equal(b.runs, 0);

    recordingA.release.resolve();
    await settle();
    const recordingsB = microphone.of('B');
    assert.equal(recordingsB.length, 1);
    assert.equal(recordingsB[0].prepares, 1);
    assert.equal(recordingsB[0].starts, 1);
    assert.deepEqual(b.failures, [null]);
    assert.deepEqual(b.lines, { retry: [], stop: [] });
    assert.equal(recordingA.stops, 1);

    sessionB.end();
    recordingsB[0].release.resolve();
    await sessionB.idle();
    assert.equal(a.uploads + b.uploads, 0);
});

test('createListenSessionChain: without the link, the recorder limit makes the reopened screen fail on the microphone', async () => {
    const microphone = fakeOneRecordingRecorder();
    const a = fakeScreen(microphone, 'A');
    const b = fakeScreen(microphone, 'B');
    const recordingA = await closedWhileRecording(microphone, createListenSession(a.run));

    const sessionB = createListenSession(b.run, null);
    await sessionB.listen();
    assert.deepEqual(b.failures, [null, 'microphone']);
    assert.deepEqual(b.lines.stop, [formatRecordingStoppedLine(1, 'recording could not start (Error)')]);
    recordingA.release.resolve();
    await settle();
});

test('createListenSessionChain: a screen closed while waiting never records, and only the last screen records once', async () => {
    const microphone = fakeOneRecordingRecorder();
    const chain = createListenSessionChain();
    const a = fakeScreen(microphone, 'A');
    const b = fakeScreen(microphone, 'B');
    const c = fakeScreen(microphone, 'C');
    const recordingA = await closedWhileRecording(microphone, chain.next(a.run));

    const sessionB = chain.next(b.run);
    const listeningB = sessionB.listen();
    sessionB.end();
    const sessionC = chain.next(c.run);
    sessionC.listen();
    await settle();
    assert.deepEqual(microphone.of('B'), []);
    assert.deepEqual(microphone.of('C'), []);

    recordingA.release.resolve();
    await listeningB;
    await settle();
    assert.equal(b.runs, 0);
    assert.deepEqual(microphone.of('B'), []);
    assert.deepEqual(b.failures, []);
    assert.deepEqual(b.lines, { retry: [], stop: [] });
    const recordingsC = microphone.of('C');
    assert.equal(recordingsC.length, 1);
    assert.equal(recordingsC[0].starts, 1);
    assert.deepEqual(c.failures, [null]);
    assert.deepEqual(c.lines, { retry: [], stop: [] });
    assert.equal(microphone.recordings.length, 2);

    sessionC.end();
    recordingsC[0].release.resolve();
    await sessionC.idle();
});

test('createListenSessionChain: the first session runs at once, an empty chain waits for the fallback, and the last session wins over it', async () => {
    const { run, runs } = fakeSessionRun();
    const chain = createListenSessionChain();
    const first = chain.next(run);
    first.listen();
    await settle();
    assert.equal(runs.length, 1, 'the first session waited');

    // Fast Refresh: the modal module re-runs with an empty chain and the screen's own session as fallback.
    const refreshed = createListenSessionChain();
    first.end();
    const afterRefresh = refreshed.next(run, first);
    afterRefresh.listen();
    await settle();
    assert.equal(runs.length, 1, 'an empty chain ignored the fallback');
    runs[0].done.resolve();
    await settle();
    assert.equal(runs.length, 2);

    // A free fallback is ignored once the chain has a session: the next one waits for afterRefresh.
    const idle = createListenSession(run);
    afterRefresh.end();
    const next = refreshed.next(run, idle);
    next.listen();
    await settle();
    assert.equal(runs.length, 2, 'the fallback won over the last session');
    runs[1].done.resolve();
    await settle();
    assert.equal(runs.length, 3);
    runs[2].done.resolve();
    await next.idle();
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

test('waitUnlessAborted removes its abort listener when the time is up', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const controller = new AbortController();
    const added = mock.method(controller.signal, 'addEventListener');
    const removed = mock.method(controller.signal, 'removeEventListener');
    try {
        const wait = waitUnlessAborted(RETRY_PAUSE_MS, controller.signal);
        assert.equal(added.mock.callCount(), 1);
        assert.equal(removed.mock.callCount(), 0);
        mock.timers.tick(RETRY_PAUSE_MS);
        await wait;
        assert.equal(removed.mock.callCount(), 1);
        assert.deepEqual(removed.mock.calls[0].arguments, ['abort', added.mock.calls[0].arguments[1]]);
    }
    finally {
        added.mock.restore();
        removed.mock.restore();
        mock.timers.reset();
    }
});

test('waitUnlessAborted clears its timer when aborted', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const scheduled = mock.method(globalThis, 'setTimeout');
    const cleared = mock.method(globalThis, 'clearTimeout');
    try {
        const controller = new AbortController();
        const wait = waitUnlessAborted(RECORDING_DURATION_MS, controller.signal);
        assert.equal(scheduled.mock.callCount(), 1);
        assert.equal(cleared.mock.callCount(), 0);
        controller.abort();
        await assert.rejects(wait, { name: 'AbortError' });
        assert.equal(cleared.mock.callCount(), 1);
        assert.deepEqual(cleared.mock.calls[0].arguments, [scheduled.mock.calls[0].result]);
    }
    finally {
        scheduled.mock.restore();
        cleared.mock.restore();
        mock.timers.reset();
    }
});

test('waitUnlessAborted rejects at once when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(waitUnlessAborted(RETRY_PAUSE_MS, controller.signal), { name: 'AbortError' });
});

test('withUploadTimeout: a result before the limit is returned and the timer is cleared', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const cleared = mock.method(globalThis, 'clearTimeout');
    const controller = new AbortController();
    const removed = mock.method(controller.signal, 'removeEventListener');
    try {
        const answer = deferred();
        let taskSignal;
        const upload = withUploadTimeout((signal) => {
            taskSignal = signal;
            return answer.promise;
        }, controller.signal);
        mock.timers.tick(UPLOAD_TIMEOUT_MS - 1);
        answer.resolve('song');
        assert.equal(await upload, 'song');
        assert.equal(cleared.mock.callCount(), 1);
        assert.equal(removed.mock.callCount(), 1);
        mock.timers.tick(60000);
        await settle();
        assert.equal(taskSignal.aborted, false);
    }
    finally {
        cleared.mock.restore();
        removed.mock.restore();
        mock.timers.reset();
    }
});

test('withUploadTimeout: a failure before the limit is passed on as it is', async () => {
    const failure = new Response(null, { status: 404 });
    await assert.rejects(withUploadTimeout(async () => { throw failure; }, new AbortController().signal), (error) => error === failure);
    await assert.rejects(withUploadTimeout(() => { throw failure; }, new AbortController().signal), (error) => error === failure);
});

test('withUploadTimeout: no answer in 30 s rejects with a TimeoutError and aborts the request', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const answer = deferred();
        let taskSignal;
        let outcome = 'pending';
        const upload = withUploadTimeout((signal) => {
            taskSignal = signal;
            return answer.promise;
        }, new AbortController().signal);
        upload.then(() => { outcome = 'resolved'; }, (error) => { outcome = error.name; });
        mock.timers.tick(UPLOAD_TIMEOUT_MS - 1);
        await settle();
        assert.equal(outcome, 'pending');
        assert.equal(taskSignal.aborted, false);

        mock.timers.tick(1);
        await assert.rejects(upload, { name: 'TimeoutError' });
        assert.equal(taskSignal.aborted, true);

        // A result that arrives later is ignored.
        answer.resolve('late song');
        await settle();
        assert.equal(outcome, 'TimeoutError');
    }
    finally {
        mock.timers.reset();
    }
});

test('withUploadTimeout: aborting the run rejects at once with an AbortError, and no timeout follows', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const controller = new AbortController();
        let taskSignal;
        const errors = [];
        const upload = withUploadTimeout((signal) => {
            taskSignal = signal;
            return new Promise(() => {});
        }, controller.signal);
        upload.catch((error) => errors.push(error.name));
        mock.timers.tick(5000);
        controller.abort();
        await assert.rejects(upload, { name: 'AbortError' });
        assert.equal(taskSignal.aborted, true);
        mock.timers.tick(UPLOAD_TIMEOUT_MS);
        await settle();
        assert.deepEqual(errors, ['AbortError']);

        // An already aborted run doesn't start the task.
        let started = false;
        await assert.rejects(withUploadTimeout(async () => { started = true; }, controller.signal), { name: 'AbortError' });
        assert.equal(started, false);
    }
    finally {
        mock.timers.reset();
    }
});

test('every failure kind has Spanish copy, exactly as approved', () => {
    const expected = {
        noMatch: ['No pudimos reconocer la canción', 'Acerca el teléfono a la música e inténtalo de nuevo.'],
        unusableAudio: ['No pudimos procesar la grabación', 'Intenta con una grabación más clara, cerca de la música.'],
        serviceUnavailable: ['El servicio de reconocimiento no está disponible', 'Inténtalo de nuevo en unos minutos.'],
        serviceTimeout: ['El servicio de reconocimiento tardó demasiado', 'Inténtalo de nuevo en unos minutos.'],
        uploadTimeout: ['El servicio de reconocimiento tardó demasiado', 'Inténtalo de nuevo en unos minutos.'],
        unauthorized: ['No pudimos iniciar tu sesión', 'Revisa tu conexión e inténtalo de nuevo.'],
        network: ['No pudimos conectar con el servidor', 'Revisa tu conexión e inténtalo de nuevo.'],
        other: ['Algo salió mal', 'Inténtalo de nuevo más tarde.'],
        invalidResponse: ['Algo salió mal', 'Inténtalo de nuevo más tarde.'],
        microphone: ['No podemos usar el micrófono', 'Permite el acceso al micrófono en los ajustes e inténtalo de nuevo.'],
    };
    assert.deepEqual(Object.keys(RecognitionErrors).sort(), [...ALL_KINDS].sort());
    for (const kind of ALL_KINDS) {
        const title = inSpanish(RecognitionErrors[kind].title);
        const message = inSpanish(RecognitionErrors[kind].message);
        assert.ok(title && message, kind);
        assert.deepEqual([title, message], expected[kind], kind);
    }
    assert.equal(es.errors.retry, 'Reintentar');
});

test('the Loading modal runs runListen in a listen session with the real effects and never logs a raw error', () => {
    const source = readFileSync(new URL('../../modals/Loading.Modal.tsx', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /console\.error/);
    assert.doesNotMatch(source, /Recognition error/);
    // One chain for the module, so a reopened modal waits for the previous modal's session.
    assert.match(source, /^const listenSessions = createListenSessionChain\(\);/m);
    assert.match(source, /listenSessions\.next\(\(signal\) => runListen\(effects, signal, memory\), sessionRef\.current\)/);
    // The upload Reintentar resends belongs to the effect run; the cleanup drops it on close (asserted below).
    assert.match(source, /const memory: ListenMemory = \{ kept: null \};/);
    // Each effect run keeps its session for Reintentar and starts listening with it.
    assert.match(source, /sessionRef\.current = session;\s*session\.listen\(\);/);
    assert.match(source, /const retry = \(\) => \{\s*sessionRef\.current\?\.listen\(\);\s*\};/);
    // The song takes the modal's place, so going back from SongPage lands on Home.
    assert.match(source, /navigate: \(song\) => navigation\.replace\('SongPage', song\),/);
    assert.match(source, /wait: waitUnlessAborted,/);
    // Each recording is sent with its own key from the native random source.
    assert.match(source, /upload: \(base64, key, signal\) => sendMusicAndRecognizeSong\(/);
    assert.match(source, /createKey: \(\) => Crypto\.randomUUID\(\),/);
    // A success response is shown only if it is a song.
    assert.match(source, /isSong: isRecognizedSong,/);
    assert.match(source, /authenticate: \(signal\) => authenticate\(signal\),/);
    assert.match(source, /return permission\.granted;/);
    assert.match(source, /retry: \(line\) => \{\s*if \(__DEV__\) console\.log\(line\);\s*\}/);
    assert.match(source, /stop: \(line\) => console\.warn\(line\)/);
    // Closing ends the session (the run releases the recording it made) and drops the kept upload.
    assert.match(source, /session\.end\(\);\s*memory\.kept = null;/);
    assert.doesNotMatch(source, /stopAndUnloadAsync\(\)\.catch/);
});
