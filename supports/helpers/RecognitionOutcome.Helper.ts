// Decides what the Loading modal does after a failed recognition attempt, and builds its
// log lines. Keep this module free of imports: it is unit-tested directly with Node's
// type stripping (see RecognitionOutcome.Helper.test.mjs).

// Attempts in one listen run for a recording the service couldn't recognise (404 or 422).
export const MAX_LISTEN_ATTEMPTS = 3;
// Pause before recording again after an unrecognised attempt.
export const RETRY_PAUSE_MS = 2000;
// Length of each recording sent for recognition.
export const RECORDING_DURATION_MS = 20000;

export type RecognitionFailureKind =
    | 'noMatch'
    | 'unusableAudio'
    | 'unauthorized'
    | 'serviceUnavailable'
    | 'serviceTimeout'
    | 'network'
    | 'microphone'
    | 'other';

export type RecognitionFailure = {
    kind: RecognitionFailureKind;
    // Short, log-safe description: "HTTP <status>", "network error" or "unexpected error (<name>)".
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
 * with a numeric status), a network failure (fetch rejects with a TypeError) or anything
 * else. Only the status and the error's name are read, never a body or a message, so the
 * description can't carry a token, audio data or a file path.
 */
export function classifyRecognitionError(error: unknown): RecognitionFailure {
    const status = (error as { status?: unknown } | null | undefined)?.status;
    if (typeof status === 'number') {
        return { kind: KIND_BY_STATUS[status] ?? 'other', description: 'HTTP ' + status };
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

function createAbortError(): Error {
    const error = new Error('Aborted');
    error.name = 'AbortError';
    return error;
}
