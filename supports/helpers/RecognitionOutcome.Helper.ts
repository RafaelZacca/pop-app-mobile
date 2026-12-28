// The Loading modal's listen run: what it does after a failed recognition attempt, its log
// lines, the run itself with its side effects passed in, and the session that owns its
// abort signal. Keep this module free of imports: it is unit-tested directly with Node's
// type stripping (see RecognitionOutcome.Helper.test.mjs).

// Attempts in one listen run for a recording the service couldn't recognise (404 or 422).
export const MAX_LISTEN_ATTEMPTS = 3;
// Pause before recording again after an unrecognised attempt.
export const RETRY_PAUSE_MS = 2000;
// Length of each recording sent for recognition.
export const RECORDING_DURATION_MS = 20000;
// Longest wait for a recognition answer, upload and body included.
export const UPLOAD_TIMEOUT_MS = 30000;
// Longest wait for the previous screen's session to release the microphone; after it, the new session records anyway.
export const PREVIOUS_SESSION_WAIT_MS = 5000;

export type RecognitionFailureKind =
    | 'noMatch'
    | 'unusableAudio'
    | 'unauthorized'
    | 'serviceUnavailable'
    | 'serviceTimeout'
    | 'uploadTimeout'
    | 'network'
    | 'microphone'
    | 'invalidResponse'
    | 'other';

export type RecognitionFailure = {
    kind: RecognitionFailureKind;
    // Short, log-safe description: "HTTP <status>", "no response within <n> s", "network error",
    // "response is not a song" or "unexpected error (<name>)".
    description: string;
};

export type RecognitionNextStep = 'listenAgain' | 'renewSession' | 'stop';

const KIND_BY_STATUS: Record<number, RecognitionFailureKind> = {
    401: 'unauthorized',
    404: 'noMatch',
    422: 'unusableAudio',
    502: 'serviceUnavailable',
    504: 'serviceTimeout',
};

/**
 * Classifies what a failed recognition request threw: an HTTP error response (anything
 * with a numeric status), no answer in time (a TimeoutError from withUploadTimeout), a
 * network failure (fetch rejects with a TypeError) or anything else. Only the status and
 * the error's name are read, never a body or a message, so the description can't carry a
 * token, audio data or a file path.
 */
export function classifyRecognitionError(error: unknown): RecognitionFailure {
    const status = (error as { status?: unknown } | null | undefined)?.status;
    if (typeof status === 'number') {
        return { kind: KIND_BY_STATUS[status] ?? 'other', description: 'HTTP ' + status };
    }
    if (describeErrorName(error) === 'TimeoutError') {
        return { kind: 'uploadTimeout', description: 'no response within ' + UPLOAD_TIMEOUT_MS / 1000 + ' s' };
    }
    if (error instanceof TypeError) {
        return { kind: 'network', description: 'network error' };
    }
    return { kind: 'other', description: 'unexpected error (' + describeErrorName(error) + ')' };
}

/**
 * What to do after a failed attempt. An unrecognised recording is recorded again until
 * MAX_LISTEN_ATTEMPTS is reached. A rejected session is renewed once per listen run.
 * Every other failure stops the run at once.
 */
export function nextStep(kind: RecognitionFailureKind, attempt: number, sessionRenewed: boolean): RecognitionNextStep {
    if (kind === 'unauthorized' && !sessionRenewed) {
        return 'renewSession';
    }
    if ((kind === 'noMatch' || kind === 'unusableAudio') && attempt < MAX_LISTEN_ATTEMPTS) {
        return 'listenAgain';
    }
    return 'stop';
}

/**
 * Whether Reintentar resends the recording that was sent, with its key, instead of
 * recording again. Only when the upload got no usable answer (no answer in time, a
 * connection failure or a success response that is not a song): the API may have the
 * result stored under that key, and a resend gets it without recognising the clip again.
 * Every other failure records again with a new key.
 */
export function retryResendsRecording(kind: RecognitionFailureKind): boolean {
    return kind === 'uploadTimeout' || kind === 'network' || kind === 'invalidResponse';
}

/** Log line for an attempt that failed but doesn't end the run. */
export function formatAttemptFailedLine(attempt: number, description: string, step: 'listenAgain' | 'renewSession'): string {
    const next = step === 'listenAgain'
        ? 'listening again in ' + RETRY_PAUSE_MS / 1000 + ' s'
        : 'signing in again and resending the recording';
    return '[Recognition] attempt ' + attempt + '/' + MAX_LISTEN_ATTEMPTS + ' failed: ' + description + ', ' + next;
}

/** Log line for the failure that ends the run. */
export function formatStoppedLine(attempt: number, description: string): string {
    return '[Recognition] stopped after attempt ' + attempt + ': ' + description;
}

/** Log line for a run that ends because the recording couldn't be made or read. */
export function formatRecordingStoppedLine(attempt: number, reason: string): string {
    return '[Recognition] stopped before sending attempt ' + attempt + ': ' + reason;
}

/** The error's name only (for example "AbortError"), or its type when it has none. */
export function describeErrorName(error: unknown): string {
    if (error instanceof Error) {
        return error.name || 'Error';
    }
    const name = (error as { name?: unknown } | null | undefined)?.name;
    if (typeof name === 'string' && name) {
        return name;
    }
    return error === null ? 'null' : typeof error;
}

/**
 * Resolves after ms milliseconds. Rejects with an AbortError as soon as the signal is
 * aborted (at once if it already is), so a closed screen doesn't keep waiting.
 */
export function waitUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(createAbortError());
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(createAbortError());
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * Runs task with its own signal and gives it ms milliseconds to settle. When the time is
 * up, the task's signal is aborted and the promise rejects with a TimeoutError. When the
 * run's signal is aborted (or already is), it rejects at once with an AbortError, aborting
 * the task's signal too. It settles exactly once: whatever the task does afterwards is
 * ignored, so the run never depends on the request honouring its abort.
 */
export function withUploadTimeout<T>(
    task: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
    ms: number = UPLOAD_TIMEOUT_MS,
): Promise<T> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(createAbortError());
            return;
        }
        const controller = new AbortController();
        let settled = false;
        // Settles once and releases the timer and the run's listener.
        const settle = (finish: () => void) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
            finish();
        };
        const onAbort = () => settle(() => {
            controller.abort();
            reject(createAbortError());
        });
        const timer = setTimeout(() => settle(() => {
            controller.abort();
            reject(createTimeoutError());
        }), ms);
        signal.addEventListener('abort', onAbort, { once: true });

        let running: Promise<T>;
        try {
            running = task(controller.signal);
        }
        catch (error) {
            running = Promise.reject(error);
        }
        running.then(
            (value) => settle(() => resolve(value)),
            (error) => settle(() => reject(error)),
        );
    });
}

/** Resolves when promise settles or after ms milliseconds, whichever comes first. Never rejects. */
function settledOrAfter(promise: Promise<unknown>, ms: number): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        const done = () => {
            clearTimeout(timer);
            resolve();
        };
        promise.then(done, done);
    });
}

function createAbortError(): Error {
    const error = new Error('Aborted');
    error.name = 'AbortError';
    return error;
}

function createTimeoutError(): Error {
    const error = new Error('Timed out');
    error.name = 'TimeoutError';
    return error;
}

/** One recording, as the listen run uses it. */
export type ClipRecording = {
    prepare: () => Promise<void>;
    start: () => Promise<void>;
    stopAndUnload: () => Promise<void>;
    // Reads the finished recording as base64. Only called after stopAndUnload.
    readBase64: () => Promise<string>;
};

/** Access to the microphone. */
export type ClipRecorder = {
    // Resolves true when the microphone may be used.
    requestPermission: () => Promise<boolean>;
    setAudioMode: () => Promise<void>;
    createRecording: () => ClipRecording;
};

/** A recording as it is sent: its audio and the idempotency key that goes with it. */
export type KeptUpload = { base64: string; key: string };

/** What one screen's listen runs share: the upload Reintentar resends (see runListen). */
export type ListenMemory = { kept: KeptUpload | null };

/** The side effects of a listen run, so the run itself has none of its own. */
export type ListenRunEffects<Song> = {
    record: ClipRecorder;
    // Sends a recording with its idempotency key; resolves with the parsed body, rejects with
    // what the request threw.
    upload: (base64: string, key: string, signal: AbortSignal) => Promise<unknown>;
    // A new idempotency key, one per recording.
    createKey: () => string;
    // True when a success response is a song that can be shown.
    isSong: (value: unknown) => value is Song;
    // Signs in again. Expected not to throw.
    authenticate: (signal: AbortSignal) => Promise<void>;
    // Resolves after ms; rejects as soon as the signal is aborted (see waitUnlessAborted).
    wait: (ms: number, signal: AbortSignal) => Promise<void>;
    navigate: (song: Song) => void;
    // null while listening, the failure kind once the run has stopped.
    setFailure: (kind: RecognitionFailureKind | null) => void;
    log: {
        // An attempt failed and the run goes on (development only).
        retry: (line: string) => void;
        // The run gave up: exactly one line per stopped run.
        stop: (line: string) => void;
    };
};

type RecordedClip = { base64: string };
type RecordingFailure = { kind: RecognitionFailureKind; reason: string };
type SendResult<Song> = { song: Song } | { failure: RecognitionFailure };

/**
 * One listen run: records and sends clips until a song is recognised or a failure ends
 * the run (see nextStep). If the previous run kept its upload (see retryResendsRecording),
 * this run resends it first, without recording. Aborting the signal ends the run at its
 * next step without uploading, logging or changing state, and releases the recording in
 * progress.
 */
export async function runListen<Song>(
    effects: ListenRunEffects<Song>,
    signal: AbortSignal,
    memory: ListenMemory = { kept: null },
): Promise<void> {
    effects.setFailure(null);

    // A kept upload is resent once; only a stop that keeps it again offers it to the next run.
    let resend = memory.kept;
    memory.kept = null;

    let attempt = 1;
    let sessionRenewed = false;
    try {
        while (true) {
            let upload: KeptUpload;
            if (resend !== null) {
                upload = resend;
                resend = null;
            }
            else {
                const clip = await recordClip(effects.record, effects.wait, signal);
                if (signal.aborted || clip === null) return;
                if ('reason' in clip) {
                    effects.log.stop(formatRecordingStoppedLine(attempt, clip.reason));
                    effects.setFailure(clip.kind);
                    return;
                }
                // Each new recording gets its own key; the 401 resend below reuses both.
                upload = { base64: clip.base64, key: effects.createKey() };
            }

            let result = await sendRecording(effects, upload, signal);
            if (signal.aborted) return;
            if ('failure' in result && nextStep(result.failure.kind, attempt, sessionRenewed) === 'renewSession') {
                // The session was rejected: sign in again once in this run and resend the same
                // recording, without recording again and without using up an attempt.
                effects.log.retry(formatAttemptFailedLine(attempt, result.failure.description, 'renewSession'));
                await effects.authenticate(signal);
                if (signal.aborted) return;
                sessionRenewed = true;
                result = await sendRecording(effects, upload, signal);
                if (signal.aborted) return;
            }
            if ('song' in result) {
                effects.navigate(result.song);
                return;
            }

            const step = nextStep(result.failure.kind, attempt, sessionRenewed);
            if (step !== 'listenAgain') {
                if (retryResendsRecording(result.failure.kind)) {
                    memory.kept = upload;
                }
                effects.log.stop(formatStoppedLine(attempt, result.failure.description));
                effects.setFailure(result.failure.kind);
                return;
            }

            effects.log.retry(formatAttemptFailedLine(attempt, result.failure.description, step));
            await effects.wait(RETRY_PAUSE_MS, signal);
            attempt++;
        }
    }
    catch (error) {
        if (signal.aborted) return;
        effects.log.stop(formatStoppedLine(attempt, classifyRecognitionError(error).description));
        effects.setFailure('other');
    }
}

/** One screen's listen runs, sharing one abort signal (see createListenSession). */
export type ListenSession = {
    // Starts a run, unless one is in progress (returns that run) or the session has ended.
    listen: () => Promise<void>;
    // Aborts the session's signal: the run in progress ends and no new run starts.
    end: () => void;
    // Resolves once no run of this session is in progress. Never rejects.
    idle: () => Promise<void>;
};

/**
 * A listen session: it owns one abort signal and runs one listen run at a time with it.
 * When it takes over from a previous session (a reopened screen, or Fast Refresh re-running
 * the screen's effect), its first run waits until the previous session's run has settled,
 * so the microphone is free again, but at most PREVIOUS_SESSION_WAIT_MS. A session ended
 * while waiting keeps waiting, so a session that follows it still covers the older
 * release, and then never runs.
 */
export function createListenSession(
    run: (signal: AbortSignal) => Promise<void>,
    previous: ListenSession | null = null,
): ListenSession {
    const controller = new AbortController();
    let waitFor = previous;
    let current: Promise<void> | null = null;

    const start = async () => {
        if (waitFor !== null) {
            const settling = waitFor.idle();
            waitFor = null;
            await settledOrAfter(settling, PREVIOUS_SESSION_WAIT_MS);
            if (controller.signal.aborted) return;
        }
        await run(controller.signal);
    };

    const listen = () => {
        if (current !== null) return current;
        if (controller.signal.aborted) return Promise.resolve();
        const running = start();
        current = running;
        const clear = () => {
            if (current === running) current = null;
        };
        running.then(clear, clear);
        return running;
    };

    const idle = () => (current === null ? Promise.resolve() : current.then(() => {}, () => {}));

    return { listen, end: () => controller.abort(), idle };
}

/** Hands each new screen's listen session the session made before it (see createListenSession). */
export type ListenSessionChain = {
    // Makes a session that follows the last one made with this chain, or `fallback` when
    // the chain has made none yet (a screen's own previous session, after Fast Refresh).
    next: (run: (signal: AbortSignal) => Promise<void>, fallback?: ListenSession | null) => ListenSession;
};

export function createListenSessionChain(): ListenSessionChain {
    let last: ListenSession | null = null;
    return {
        next: (run, fallback = null) => {
            const session = createListenSession(run, last ?? fallback);
            last = session;
            return session;
        },
    };
}

/**
 * Records one clip. A denied permission or a recording that can't start is a microphone
 * failure; a finished recording that can't be read is any other failure. Returns null
 * when the signal was aborted. This function is the only owner of the recording it makes
 * and releases it exactly once on every path out, before returning (expo-av allows only
 * one prepared recording at a time).
 */
async function recordClip(
    recorder: ClipRecorder,
    wait: ListenRunEffects<unknown>['wait'],
    signal: AbortSignal,
): Promise<RecordedClip | RecordingFailure | null> {
    let recording: ClipRecording | null = null;
    let released = false;
    const release = async () => {
        if (recording === null || released) return;
        released = true;
        await recording.stopAndUnload();
    };
    // Stops and unloads without uploading, for the paths that give the recording up.
    const releaseQuietly = () => release().catch(() => {});

    try {
        const granted = await recorder.requestPermission();
        if (signal.aborted) return null;
        if (!granted) {
            return { kind: 'microphone', reason: 'microphone permission denied' };
        }
        await recorder.setAudioMode();
        if (signal.aborted) return null;

        recording = recorder.createRecording();
        await recording.prepare();
        if (signal.aborted) {
            await releaseQuietly();
            return null;
        }
        await recording.start();
        if (signal.aborted) {
            await releaseQuietly();
            return null;
        }
    }
    catch (error) {
        await releaseQuietly();
        if (signal.aborted) return null;
        return { kind: 'microphone', reason: 'recording could not start (' + describeErrorName(error) + ')' };
    }

    try {
        await wait(RECORDING_DURATION_MS, signal);
    }
    catch {
        await releaseQuietly();
        return null;
    }

    try {
        await release();
        if (signal.aborted) return null;

        const base64 = await recording.readBase64();
        if (signal.aborted) return null;
        return { base64 };
    }
    catch (error) {
        if (signal.aborted) return null;
        return { kind: 'other', reason: 'recording could not be read (' + describeErrorName(error) + ')' };
    }
}

async function sendRecording<Song>(
    effects: ListenRunEffects<Song>,
    upload: KeptUpload,
    signal: AbortSignal,
): Promise<SendResult<Song>> {
    try {
        const value = await withUploadTimeout(
            (uploadSignal) => effects.upload(upload.base64, upload.key, uploadSignal),
            signal,
        );
        if (!effects.isSong(value)) {
            // Only the verdict is logged, never the body.
            return { failure: { kind: 'invalidResponse', description: 'response is not a song' } };
        }
        return { song: value };
    }
    catch (error) {
        return { failure: classifyRecognitionError(error) };
    }
}
