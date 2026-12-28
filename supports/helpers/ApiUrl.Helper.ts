// Resolves the API base URL. Keep this module free of imports: it is unit-tested
// directly with Node's type stripping (see ApiUrl.Helper.test.mjs).

export const ANDROID_EMULATOR_API_URL = 'http://10.0.2.2:5080';
export const LOCALHOST_API_URL = 'http://localhost:5080';
export const API_URL_MISSING_MESSAGE = 'No API URL configured. Set EXPO_PUBLIC_API_URL (e.g. in .env.local) and restart with "npx expo start -c".';

/**
 * Precedence: a non-empty configured URL (trimmed, trailing slashes removed), then,
 * in development only, the per-platform default for a local API on port 5080.
 * Returns null when nothing applies (production without a configured URL).
 */
export function resolveApiBaseUrl(configuredUrl: string | undefined, platform: string, isDev: boolean): string | null {
    const trimmed = (configuredUrl ?? '').trim().replace(/\/+$/, '');
    if (trimmed) {
        return trimmed;
    }

    if (!isDev) {
        return null;
    }

    // The Android emulator reaches the host machine through 10.0.2.2; iOS simulator shares the host's network.
    return platform === 'android' ? ANDROID_EMULATOR_API_URL : LOCALHOST_API_URL;
}

/**
 * URL for log lines: base URL and path only. Any query string (passed separately or
 * written into the path) is replaced with "?…" and a "#" fragment is dropped, so
 * values in them never reach the logs.
 */
export function formatRequestUrlForLog(baseUrl: string, url: string, queryString?: string | null): string {
    const path = url.split(/[?#]/)[0];
    const hasQuery = !!queryString || url.split('#')[0].includes('?');
    return baseUrl + path + (hasQuery ? '?…' : '');
}

export const qaWrong: number = 'x';
