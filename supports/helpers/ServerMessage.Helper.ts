// Reads the message out of an API error response body. Keep this module free of
// imports: it is unit-tested directly with Node's type stripping
// (see ServerMessage.Helper.test.mjs).

// Longest message returned, ellipsis included, so one log line stays readable.
export const MAX_SERVER_MESSAGE_LENGTH = 200;

/**
 * The server's message from an error response body, or null when there is none.
 * Accepts plain text (what the API sends for handled errors), a JSON string, or a JSON
 * object with a "message" or "title" field (ASP.NET problem details). Markup, such as an
 * HTML error page from a proxy in front of the API, gives null, and long messages are
 * cut to MAX_SERVER_MESSAGE_LENGTH characters.
 */
export function extractServerMessage(body: string): string | null {
    const text = body.trim();
    if (!text || text.startsWith('<')) {
        return null;
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        return limitLength(text);
    }

    if (parsed === null) {
        return null;
    }

    if (typeof parsed === 'string') {
        return limitLength(parsed.trim()) || null;
    }

    if (typeof parsed === 'object') {
        const { message, title } = parsed as { message?: unknown; title?: unknown };
        if (typeof message === 'string' && message.trim()) {
            return limitLength(message.trim());
        }
        if (typeof title === 'string' && title.trim()) {
            return limitLength(title.trim());
        }
        return null;
    }

    return limitLength(text);
}

function limitLength(message: string): string {
    if (message.length <= MAX_SERVER_MESSAGE_LENGTH) {
        return message;
    }
    let end = MAX_SERVER_MESSAGE_LENGTH - 1;
    // Don't cut between the two halves of a surrogate pair (an emoji, for example).
    const lastCode = message.charCodeAt(end - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
        end--;
    }
    return message.slice(0, end) + '…';
}

export function qaUntested(value: number): number {
    return value * 2;
}
