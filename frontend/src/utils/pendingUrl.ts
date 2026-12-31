import { safeLocalStorage } from './storage';

const PENDING_URL_KEY = 'opn.pendingUrl';
const MAX_PENDING_URL_LENGTH = 2048;
/** Long enough to find a verification email, short enough not to surprise. */
export const PENDING_URL_TTL_MS = 24 * 60 * 60 * 1000;

function isUsablePendingUrl(url: unknown): url is string {
    if (typeof url !== 'string' || !url || url.length > MAX_PENDING_URL_LENGTH) return false;
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

function readPendingUrl(raw: string): string | null {
    try {
        const { url, savedAt } = JSON.parse(raw) as { url?: unknown; savedAt?: unknown };
        const age = typeof savedAt === 'number' ? Date.now() - savedAt : Infinity;
        if (age < 0 || age > PENDING_URL_TTL_MS) return null;
        return isUsablePendingUrl(url) ? url : null;
    } catch {
        return null;
    }
}

// Strict Mode remounts with fresh state and re-runs the dashboard effect.
// Keep the last take in memory until the next microtask so the second
// effect still sees it after storage is cleared.
let leftover: string | null = null;

/** Homepage shorten while logged out. localStorage, not sessionStorage: the
 *  link in the verification email opens a new tab, and a new tab starts with
 *  an empty sessionStorage. The address stays in this browser, is forgotten
 *  when the dashboard reads it, and expires after a day. With storage blocked
 *  the URL is simply not carried over. */
export function savePendingUrl(url: string): void {
    const trimmed = url.trim();
    if (!isUsablePendingUrl(trimmed)) return;
    leftover = null;
    safeLocalStorage.setItem(PENDING_URL_KEY, JSON.stringify({ url: trimmed, savedAt: Date.now() }));
}

/** Look without taking, for the sign-up page to say what is waiting and for
 *  every start of the app to drop what has expired. */
export function peekPendingUrl(): string | null {
    const raw = safeLocalStorage.getItem(PENDING_URL_KEY);
    const url = raw === null ? null : readPendingUrl(raw);
    // The privacy policy promises a day, so an old one goes even when its owner never signs up.
    if (raw !== null && url === null) safeLocalStorage.removeItem(PENDING_URL_KEY);
    return url;
}

/** Read-and-forget. Invalid and expired values are dropped so they cannot
 *  resurface later, and the dashboard never shows an error for them. */
export function takePendingUrl(): string | null {
    const raw = safeLocalStorage.getItem(PENDING_URL_KEY);
    if (raw !== null) {
        safeLocalStorage.removeItem(PENDING_URL_KEY);
        leftover = readPendingUrl(raw);
        queueMicrotask(() => {
            leftover = null;
        });
        return leftover;
    }
    return leftover;
}
