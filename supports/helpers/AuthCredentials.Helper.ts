// Builds, reads and describes the per-installation sign-in credentials. Keep this module
// free of imports: it is unit-tested directly with Node's type stripping
// (see AuthCredentials.Helper.test.mjs).

export type DeviceCredentials = {
    userName: string;
    password: string;
};

// Number of random bytes in a new password (64 hex characters).
export const SECRET_BYTE_COUNT = 32;

/**
 * The random sources a new identity is made from. Both must be native CSPRNG calls:
 * expo-crypto's randomUUID and getRandomValues qualify. Its getRandomBytes does not,
 * because in development it can fall back to Math.random.
 */
export type SecureRandomSource = {
    randomUUID(): string;
    getRandomValues(typedArray: Uint8Array): Uint8Array;
};

/**
 * Creates the credentials for a new installation from a secure random source.
 */
export function createCredentials(random: SecureRandomSource): DeviceCredentials {
    const secretBytes = random.getRandomValues(new Uint8Array(SECRET_BYTE_COUNT));
    return buildCredentials(random.randomUUID(), secretBytes);
}

/**
 * Credentials for a new installation: the UUID becomes the user name and the random
 * bytes become the password, written as lowercase hex (two characters per byte).
 */
export function buildCredentials(uuid: string, secretBytes: Uint8Array): DeviceCredentials {
    let password = '';
    for (const byte of secretBytes) {
        password += byte.toString(16).padStart(2, '0');
    }
    return { userName: uuid, password: password };
}

/**
 * Reads credentials saved as JSON. Returns null when nothing is stored, the value is
 * not valid JSON, or either field is missing, not a string, or blank.
 */
export function parseStoredCredentials(raw: string | null): DeviceCredentials | null {
    if (!raw) {
        return null;
    }

    let parsed: any;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        return null;
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
    }

    const { userName, password } = parsed;
    if (typeof userName !== 'string' || !userName.trim() || typeof password !== 'string' || !password.trim()) {
        return null;
    }

    return { userName: userName, password: password };
}

/**
 * One short, log-safe description of a sign-in failure: "HTTP <status>" for a failed
 * response, "network error: <message>" when the request never got an answer, otherwise
 * the error message. Response bodies and any other fields are never read, so
 * credentials and tokens can't end up in the logs.
 */
export function describeAuthError(error: unknown): string {
    if (error !== null && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number') {
        return 'HTTP ' + (error as { status: number }).status;
    }

    if (error instanceof TypeError) {
        return 'network error: ' + error.message;
    }

    if (error instanceof Error) {
        return error.message;
    }

    return String(error);
}
