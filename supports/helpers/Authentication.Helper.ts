import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import login from '../../services/Auth.Service';
import { buildCredentials, describeAuthError, DeviceCredentials, parseStoredCredentials } from './AuthCredentials.Helper';

// The user name and password are stored together in one item, so they are always
// written at the same time and can never get out of step with each other.
const CREDENTIALS_KEY = 'credentials';
// Same key ApiConnection.Helper reads the bearer token from.
const TOKEN_KEY = 'token';
const SECRET_BYTE_COUNT = 32;

/**
 * Signs in with this installation's anonymous account and stores the returned token.
 * The account is created on first launch (random UUID user name and random secret) and
 * reused on every later launch. Never throws: a failure is logged as one line and the
 * app keeps working without a new token.
 */
export async function authenticate(abortSignal: AbortSignal): Promise<void> {
    try {
        const credentials = await getOrCreateCredentials();
        const authentication = await login(credentials, abortSignal);
        await SecureStore.setItemAsync(TOKEN_KEY, authentication.token);
    }
    catch (error) {
        if (!abortSignal.aborted) {
            console.warn('[Auth] sign-in failed: ' + describeAuthError(error));
        }
    }
}

async function getOrCreateCredentials(): Promise<DeviceCredentials> {
    let stored: DeviceCredentials | null = null;
    try {
        const raw = await SecureStore.getItemAsync(CREDENTIALS_KEY);
        stored = parseStoredCredentials(raw);
        if (stored === null && raw !== null && __DEV__) {
            console.log('[Auth] stored credentials are unreadable, creating a new identity');
        }
    }
    catch (error) {
        if (__DEV__) {
            console.log('[Auth] could not read stored credentials: ' + describeAuthError(error));
        }
    }

    if (stored !== null) {
        return stored;
    }

    // Any token left over belongs to a previous identity.
    try {
        await SecureStore.deleteItemAsync(TOKEN_KEY);
    }
    catch (error) {
        if (__DEV__) {
            console.log('[Auth] could not clear the previous token: ' + describeAuthError(error));
        }
    }

    const credentials = buildCredentials(Crypto.randomUUID(), Crypto.getRandomBytes(SECRET_BYTE_COUNT));
    try {
        await SecureStore.setItemAsync(CREDENTIALS_KEY, JSON.stringify(credentials));
        if (__DEV__) {
            console.log('[Auth] no stored credentials, created a new identity');
        }
    }
    catch (error) {
        if (__DEV__) {
            console.log('[Auth] could not save the new identity, using it for this session only: ' + describeAuthError(error));
        }
    }

    return credentials;
}
