import { ApiMethodsEnum } from '../enums/ApiMethods.Enum';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { API_URL_MISSING_MESSAGE, resolveApiBaseUrl } from './ApiUrl.Helper';

// Keep the literal dotted access: Expo only inlines process.env.EXPO_PUBLIC_* member expressions.
export function getApiBaseUrl(): string | null {
    return resolveApiBaseUrl(process.env.EXPO_PUBLIC_API_URL, Platform.OS, __DEV__);
}

export function apiGet<T>(url: string, abortSignal: AbortSignal, queryString?: string, showDefaultMsg?: boolean): Promise<T> {
    return processRequest(url, ApiMethodsEnum.Get, abortSignal, null, queryString, showDefaultMsg);
}

export function apiPost<T>(url: string, request: T | any, abortSignal: AbortSignal, showDefaultMsg?: boolean): Promise<T> {
    return processRequest(url, ApiMethodsEnum.Post, abortSignal, JSON.stringify(request), null, showDefaultMsg);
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
        const timeout = setTimeout(() => abortController.abort(), 5000);
        try {
            const response = await fetch(healthUrl, { signal: abortController.signal });
            console.log('[API] base URL ' + baseUrl + ' | GET ' + healthUrl + ' -> ' + response.status);
        }
        catch (error: any) {
            console.log('[API] base URL ' + baseUrl + ' | GET ' + healthUrl + ' -> network error: ' + (error?.message ?? error));
        }
        finally {
            clearTimeout(timeout);
        }
    }
}

async function processRequest(url: string, method: ApiMethodsEnum, abortSignal: AbortSignal, jsonRequest?: string | null, queryString?: string | null, showDefaultMsg?: boolean | null) {
    const baseUrl = getApiBaseUrl();
    if (baseUrl === null) {
        throw new Error(API_URL_MISSING_MESSAGE);
    }

    const token = await SecureStore.getItemAsync('token');
    let requestHeaders: HeadersInit;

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
                    console.log('[API] ' + method + ' ' + requestUrl + ' -> ' + response.status);
                }
                return response;
            },
            (error) => {
                if (__DEV__) {
                    console.log('[API] ' + method + ' ' + requestUrl + ' -> network error: ' + (error?.message ?? error));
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
                if (showDefaultMsg == null || showDefaultMsg == true) {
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
    err.json().then((serverMessage: any) => {
        let warningMessage: string = JSON.parse(serverMessage) ? JSON.parse(serverMessage) : message;
        console.log("⚠️ " + warningMessage);
    }).catch(() => processServerCommunicationError(err));
}
