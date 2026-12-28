import type { RecognitionFailureKind } from '../helpers/RecognitionOutcome.Helper';

export type RecognitionErrorCopy = {
    title: string;
    message: string;
};

const SERVICE_TIMEOUT_COPY: RecognitionErrorCopy = {
    title: 'El servicio de reconocimiento tardó demasiado',
    message: 'Inténtalo de nuevo en unos minutos.',
};

const SOMETHING_WENT_WRONG_COPY: RecognitionErrorCopy = {
    title: 'Algo salió mal',
    message: 'Inténtalo de nuevo más tarde.',
};

// What the Loading modal shows when a listen run ends without a song.
export const RecognitionErrors: Record<RecognitionFailureKind, RecognitionErrorCopy> = {
    noMatch: {
        title: 'No pudimos reconocer la canción',
        message: 'Acerca el teléfono a la música e inténtalo de nuevo.',
    },
    unusableAudio: {
        title: 'No pudimos procesar la grabación',
        message: 'Intenta con una grabación más clara, cerca de la música.',
    },
    serviceUnavailable: {
        title: 'El servicio de reconocimiento no está disponible',
        message: 'Inténtalo de nuevo en unos minutos.',
    },
    serviceTimeout: SERVICE_TIMEOUT_COPY,
    // The app gave up waiting: same copy as the service's own timeout.
    uploadTimeout: SERVICE_TIMEOUT_COPY,
    unauthorized: {
        title: 'No pudimos iniciar tu sesión',
        message: 'Revisa tu conexión e inténtalo de nuevo.',
    },
    network: {
        title: 'No pudimos conectar con el servidor',
        message: 'Revisa tu conexión e inténtalo de nuevo.',
    },
    // A success response that is not a song: same copy as any other failure.
    invalidResponse: SOMETHING_WENT_WRONG_COPY,
    other: SOMETHING_WENT_WRONG_COPY,
    microphone: {
        title: 'No podemos usar el micrófono',
        message: 'Permite el acceso al micrófono en los ajustes e inténtalo de nuevo.',
    },
};

export const RETRY_BUTTON_LABEL = 'Reintentar';
