// Reads the message out of an API error response body. Keep this module free of
// imports: it is unit-tested directly with Node's type stripping
// (see ServerMessage.Helper.test.mjs).

/**
 * The server's message from an error response body, or null when there is none.
 * Accepts plain text (what the API sends for handled errors), a JSON string, or a JSON
 * object with a "message" or "title" field (ASP.NET problem details).
 */
export function extractServerMessage(body: string): string | null {
    const text = body.trim();
    if (!text) {
        return null;
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        return text;
    }

    if (typeof parsed === 'string') {
        return parsed.trim() || null;
    }

    if (parsed === null) {
        return null;
    }

    if (typeof parsed === 'object') {
        const { message, title } = parsed as { message?: unknown; title?: unknown };
        if (typeof message === 'string' && message.trim()) {
            return message.trim();
        }
        if (typeof title === 'string' && title.trim()) {
            return title.trim();
        }
        return null;
    }

    return text;
}
