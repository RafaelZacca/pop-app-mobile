import type { RecognitionFailureKind } from '../helpers/RecognitionOutcome.Helper';

// Translation keys (resources/translations/*.json) of an error screen's text.
export type RecognitionErrorCopy = {
    title: string;
    message: string;
};

const SERVICE_TIMEOUT_COPY: RecognitionErrorCopy = {
    title: 'errors.serviceTimeout.title',
    message: 'errors.serviceTimeout.message',
};

const SOMETHING_WENT_WRONG_COPY: RecognitionErrorCopy = {
    title: 'errors.somethingWentWrong.title',
    message: 'errors.somethingWentWrong.message',
};

// What the Loading modal shows when a listen run ends without a song.
export const RecognitionErrors: Record<RecognitionFailureKind, RecognitionErrorCopy> = {
    noMatch: {
        title: 'errors.noMatch.title',
        message: 'errors.noMatch.message',
    },
    unusableAudio: {
        title: 'errors.unusableAudio.title',
        message: 'errors.unusableAudio.message',
    },
    serviceUnavailable: {
        title: 'errors.serviceUnavailable.title',
        message: 'errors.serviceUnavailable.message',
    },
    serviceTimeout: SERVICE_TIMEOUT_COPY,
    // The app gave up waiting: same copy as the service's own timeout.
    uploadTimeout: SERVICE_TIMEOUT_COPY,
    unauthorized: {
        title: 'errors.unauthorized.title',
        message: 'errors.unauthorized.message',
    },
    network: {
        title: 'errors.network.title',
        message: 'errors.network.message',
    },
    // A success response that is not a song: same copy as any other failure.
    invalidResponse: SOMETHING_WENT_WRONG_COPY,
    other: SOMETHING_WENT_WRONG_COPY,
    microphone: {
        title: 'errors.microphone.title',
        message: 'errors.microphone.message',
    },
};
