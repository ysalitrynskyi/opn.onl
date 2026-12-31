import { describe, expect, it } from 'vitest';
import { splitAddress } from './rulerText';
import { addressProblem, withScheme } from '../utils/withScheme';
import { appShell } from '../utils/appShell';

describe('splitAddress', () => {
    const limits = [18, 19, 16] as const;

    it('never prints more on a slat than fits', () => {
        for (const address of [
            'https://example.org/',
            'https://a-very-long-host-name-without-any-break.example/x',
            `https://example.org/${'abcdefghij'.repeat(40)}`,
            '',
        ]) {
            splitAddress(address, limits).forEach((part, i) => expect(part.length).toBeLessThanOrEqual(limits[i]));
        }
    });

    it('breaks after a sign, not inside a word', () => {
        const [first, second] = splitAddress('https://mayachen.example/workshops/spring-glazing', limits);
        expect(first).toBe('mayachen.example/');
        expect(second).toMatch(/[/-]$/);
    });
});

describe('withScheme', () => {
    it.each([
        ['example.org/page', 'https://example.org/page'],
        ['  http://example.org ', 'http://example.org'],
        ['localhost:5173/a', 'https://localhost:5173/a'],
        ['mailto:me@example.org', 'mailto:me@example.org'],
        ['', ''],
    ])('%s becomes %s', (typed, sent) => {
        expect(withScheme(typed)).toBe(sent);
    });
});

describe('addressProblem', () => {
    it.each(['not-a-valid-url', 'two words', 'https://', 'http://nowhere/page'])('stops %s', (typed) => {
        expect(addressProblem(withScheme(typed))).toMatch(/not a web address/);
    });

    it.each(['example.org', 'https://пример.рф/x', 'http://10.0.0.1/', 'http://[::1]/', 'http://localhost:8080/a', 'ftp://ftp.gnu.org/'])(
        'leaves %s to the server',
        (typed) => {
            expect(addressProblem(withScheme(typed))).toBe('');
        },
    );
});

describe('appShell', () => {
    const home = `<!doctype html><html><head><meta name="theme-color" content="#2039db"><title data-seo="">Home</title>`
        + `<link data-seo="" rel="canonical" href="https://opn.onl/"><meta data-seo="" property="og:title" content="Home">`
        + `<script type="application/ld+json">{"@type":"WebApplication"}</script>`
        + `<script type="module" crossorigin src="/assets/index.js"></script></head>`
        + `<body><div id="root" data-prerendered="true"><h1>Make a long address short.</h1></div></body></html>`;

    it('starts the app without the home page or its tags', () => {
        const shell = appShell(home, 'https://opn.onl');
        expect(shell).toContain('src="/assets/index.js"');
        expect(shell).toContain('theme-color');
        expect(shell).toContain('<div id="root"></div>');
        expect(shell).toContain('content="noindex, nofollow"');
        expect(shell).not.toMatch(/canonical|ld\+json|Make a long address|>Home</);
    });
});
