import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { PENDING_URL_TTL_MS, peekPendingUrl, savePendingUrl, takePendingUrl } from './pendingUrl';

const KEY = 'opn.pendingUrl';

describe('pending URL', () => {
    beforeEach(async () => {
        localStorage.clear();
        sessionStorage.clear();
        // Let the microtask drop any leftover from an earlier take.
        await Promise.resolve();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('returns the same URL on a second take after storage is cleared', () => {
        savePendingUrl('https://example.com/long');
        expect(takePendingUrl()).toBe('https://example.com/long');
        expect(localStorage.getItem(KEY)).toBeNull();
        expect(takePendingUrl()).toBe('https://example.com/long');
    });

    it('survives the new tab a verification email opens', () => {
        savePendingUrl('https://example.com/long');
        // A new tab has its own, empty sessionStorage and the same localStorage.
        sessionStorage.clear();
        expect(takePendingUrl()).toBe('https://example.com/long');
    });

    it('forgets the address after a day', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        savePendingUrl('https://example.com/long');
        vi.setSystemTime(Date.now() + PENDING_URL_TTL_MS + 1);
        expect(takePendingUrl()).toBeNull();
        expect(localStorage.getItem(KEY)).toBeNull();
    });

    it.each(['not json', '"https://example.com"', '{"url":"javascript:alert(1)","savedAt":1}'])(
        'drops the unusable value %s',
        (raw) => {
            localStorage.setItem(KEY, raw);
            expect(takePendingUrl()).toBeNull();
            expect(localStorage.getItem(KEY)).toBeNull();
        },
    );

    it('drops an expired address when somebody only looks', () => {
        vi.useFakeTimers();
        try {
            savePendingUrl('https://example.org/old');
            expect(peekPendingUrl()).toBe('https://example.org/old');
            expect(localStorage.length).toBe(1);
            vi.setSystemTime(Date.now() + PENDING_URL_TTL_MS + 1);
            expect(peekPendingUrl()).toBeNull();
            expect(localStorage.length).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });
});
