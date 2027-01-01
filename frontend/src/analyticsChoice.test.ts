import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const GA_ID = 'G-TEST123';
const DISABLED = `ga-disable-${GA_ID}`;
type Page = Window & Record<string, unknown>;
const page = window as unknown as Page;

/** The last thing the tag was told about analytics_storage. */
function storage(): unknown {
    const calls = [...((page.dataLayer as ArrayLike<unknown>[] | undefined) ?? [])].map((args) => Array.from(args));
    return calls.filter(([name]) => name === 'consent').map(([, , signals]) => signals as Record<string, string>).at(-1)?.analytics_storage;
}

const tags = () => document.head.querySelectorAll('script[src*="googletagmanager"]').length;

// The real inline script, since the banner and the privacy page only call it.
describe('the analytics script of index.html', () => {
    const forget = () => {
        for (const name of [DISABLED, '__gaLoaded', 'gtag', 'dataLayer', 'GA_ID', 'GA_CONSENT_MODE', 'loadAnalytics', 'disableAnalytics']) {
            delete page[name];
        }
        document.head.innerHTML = '';
    };

    function open(mode: string) {
        const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
        const source = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
            .map(([, code]) => code)
            .find((code) => code.includes('window.loadAnalytics ='));
        page.GA_ID = GA_ID;
        page.GA_CONSENT_MODE = mode;
        new Function(source!)();
    }

    beforeEach(forget);
    afterEach(forget);

    it('measures again when Accept follows Decline on a tag that runs already', () => {
        open('opt-out');
        expect(tags()).toBe(1);

        window.disableAnalytics!();
        expect(page[DISABLED]).toBe(true);
        expect(storage()).toBe('denied');

        window.loadAnalytics!();
        expect(page[DISABLED]).toBe(false);
        expect(storage()).toBe('granted');
        expect(tags()).toBe(1);
        // The advertising signals are never granted.
        expect(JSON.stringify(page.dataLayer)).not.toMatch(/"ad_\w+":"granted"/);
    });

    it('measures when Accept follows Decline before any tag was loaded', () => {
        open('opt-in');
        expect(tags()).toBe(0);

        window.disableAnalytics!();
        window.loadAnalytics!();

        expect(page[DISABLED]).toBe(false);
        expect(storage()).toBe('granted');
        expect(tags()).toBe(1);
    });
});
