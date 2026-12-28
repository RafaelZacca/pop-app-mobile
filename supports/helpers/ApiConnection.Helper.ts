import { ApiMethodsEnum } from '../enums/ApiMethods.Enum';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { API_URL_MISSING_MESSAGE, formatRequestUrlForLog, resolveApiBaseUrl } from './ApiUrl.Helper';
import { extractServerMessage } from './ServerMessage.Helper';

const HEALTH_CHECK_TIMEOUT_MS = 5000;

// Keep the literal dotted access: Expo only inlines process.env.EXPO_PUBLIC_* member expressions.
export function getApiBaseUrl(): string | null {
    return resolveApiBaseUrl(process.env.EXPO_PUBLIC_API_URL, Platform.OS, __DEV__);
}

export function apiGet<T>(url: string, abortSignal: AbortSignal, queryString?: string, showDefaultMsg?: boolean): Promise<T> {
    return processRequest(url, ApiMethodsEnum.Get, abortSignal, null, queryString, showDefaultMsg);
}

export function apiPost<T>(url: string, request: T | any, abortSignal: AbortSignal, showDefaultMsg?: boolean, headers?: Record<string, string>): Promise<T> {
    return processRequest(url, ApiMethodsEnum.Post, abortSignal, JSON.stringify(request), null, showDefaultMsg, headers);
}

export function apiPut<T>(url: string, id: number, request: T, abortSignal: AbortSignal, showDefaultMsg?: boolean): Promise<T> {
    return processRequest(url + '/' + id, ApiMethodsEnum.Put, abortSignal, JSON.stringify(request), null, showDefaultMsg);
}

export function apiDelete<bool>(url: string, id: number, abortSignal: AbortSignal, showDefaultMsg: boolean | null = null): Promise<bool> {
    return processRequest(url + '/' + id, ApiMethodsEnum.Delete, abortSignal, null, null, showDefaultMsg);
}

export async function logApiDiagnostics(): Promise<void> {
    const baseUrl = getApiBaseUrl();
    if (baseUrl === null) {
        console.error('[API] ' + API_URL_MISSING_MESSAGE);
        return;
    }

    if (__DEV__) {
        const healthUrl = baseUrl + '/health';
        const abortController = new AbortController();
        const timeout = setTimeout(() => abortController.abort(), HEALTH_CHECK_TIMEOUT_MS);
        try {
            const response = await fetch(healthUrl, { signal: abortController.signal });
            console.log('[API] base URL ' + baseUrl + ' | GET ' + healthUrl + ' -> ' + response.status);
        }
        catch (error: any) {
            const outcome = abortController.signal.aborted
                ? 'timed out after ' + HEALTH_CHECK_TIMEOUT_MS / 1000 + ' s'
                : 'network error: ' + (error?.message ?? error);
            console.log('[API] base URL ' + baseUrl + ' | GET ' + healthUrl + ' -> ' + outcome);
        }
        finally {
            clearTimeout(timeout);
        }
    }
}

async function processRequest(url: string, method: ApiMethodsEnum, abortSignal: AbortSignal, jsonRequest?: string | null, queryString?: string | null, showDefaultMsg?: boolean | null, extraHeaders?: Record<string, string> | null) {
    const baseUrl = getApiBaseUrl();
    if (baseUrl === null) {
        throw new Error(API_URL_MISSING_MESSAGE);
    }

    const token = await SecureStore.getItemAsync('token');
    let requestHeaders: Record<string, string>;

    if (token) {
        requestHeaders = {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token
        }
    }
    else {
        requestHeaders = {
            'Content-Type': 'application/json'
        }
    }
    if (extraHeaders) {
        Object.assign(requestHeaders, extraHeaders);
    }

    //Filling request options
    const requestOptions = {
        signal: abortSignal,
        method: method,
        headers: requestHeaders,
    } as RequestInit;
    if (method === ApiMethodsEnum.Post || method === ApiMethodsEnum.Put) {
        requestOptions.body = jsonRequest;
    }

    let requestUrl = queryString ? baseUrl + url + '?' + queryString : baseUrl + url

    return fetch(requestUrl, requestOptions)
        .then(
            (response) => {
                if (__DEV__) {
                    console.log('[API] ' + method + ' ' + formatRequestUrlForLog(baseUrl, url, queryString) + ' -> ' + response.status);
                }
                return response;
            },
            (error) => {
                if (__DEV__) {
                    console.log('[API] ' + method + ' ' + formatRequestUrlForLog(baseUrl, url, queryString) + ' -> network error: ' + (error?.message ?? error));
                }
                throw error;
            })
        .then((response) => {
            if (!response.ok) {
                throw response;
            }

            return response.json().catch(() => null);
        })
        .then((data) => {
            return data;
        })
        .catch((error) => {
            try{
                let errorCloned = error.clone();
                if (showDefaultMsg == null || showDefaultMsg === true) {
                    if (error && error.bodyUsed !== null && !error.bodyUsed) {
                        processWarning(error);
                    }
                    else {
                        processServerCommunicationError(error);
                    }
                }
                throw errorCloned;
            }
            catch{
                throw error;
            }
        });
}

function processServerCommunicationError(err: any, message: string = "Server communication failed") {
    console.log("❌ " + message);
}

function processWarning(err: any, message: string = "Warning") {
    err.text().then((body: string) => {
        console.log("⚠️ " + (extractServerMessage(body) ?? message));
    }).catch(() => processServerCommunicationError(err));
}
