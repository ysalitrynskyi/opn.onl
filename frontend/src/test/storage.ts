import { vi } from 'vitest';

/** What the page really stored, also while `localStorage.getItem` is mocked. */
export const storedLocally = (key: string): string | null =>
    (window as unknown as { __storedLocally: (key: string) => string | null }).__storedLocally(key);

/** Sign in (or out, with null) without answering every other key with the token. */
export function mockStoredToken(token: string | null): void {
    vi.mocked(localStorage.getItem).mockImplementation((key) => (key === 'token' ? token : storedLocally(key)));
}

/** The address kept for after sign-up, if any. */
export const storedPendingUrl = (): string | null => {
    const raw = storedLocally('opn.pendingUrl');
    return raw === null ? null : (JSON.parse(raw) as { url: string }).url;
};
