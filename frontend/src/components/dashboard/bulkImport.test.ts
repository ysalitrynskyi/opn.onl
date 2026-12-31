import { describe, expect, it } from 'vitest';
import { readBulkErrors, splitBulkLines } from './bulkImport';

describe('splitBulkLines', () => {
    it('trims the lines, drops blank ones and adds a missing scheme', () => {
        const text = '  https://a.example/1  \n\nexample.org/page\nHTTP://c.example/2\n';
        expect(splitBulkLines(text)).toEqual({
            urls: ['https://a.example/1', 'https://example.org/page', 'HTTP://c.example/2'],
            rejected: [],
        });
    });

    it('names every line that is not a web address', () => {
        expect(splitBulkLines('not a url\nftp://b.example\nhttps://a.example/1')).toEqual({
            urls: ['https://a.example/1'],
            rejected: [
                { url: 'not a url', reason: 'This is not a web address. It looks like example.org/page.' },
                { url: 'ftp://b.example', reason: 'This is not a web address. It looks like example.org/page.' },
            ],
        });
    });
});

describe('readBulkErrors', () => {
    const sent = ['https://a.example/1', 'https://b.example/2', 'https://c.example/3', 'https://d.example/4'];

    it('splits both message shapes into the URL and the reason', () => {
        const { failures } = readBulkErrors(sent, [
            'https://b.example/2: Invalid URL',
            'Failed to shorten https://c.example/3: connection reset: by peer',
        ]);

        expect(failures).toEqual([
            { url: 'https://b.example/2', reason: 'Invalid URL' },
            { url: 'https://c.example/3', reason: 'connection reset: by peer' },
        ]);
    });

    it('leaves only the failed URLs, in the order they were sent', () => {
        const { remaining } = readBulkErrors(sent, [
            'https://d.example/4: blocked',
            'https://b.example/2: Invalid URL',
        ]);

        expect(remaining).toEqual(['https://b.example/2', 'https://d.example/4']);
    });

    it('leaves nothing when there are no failures', () => {
        expect(readBulkErrors(sent, [])).toEqual({ failures: [], remaining: [] });
    });

    it('keeps one line per failure when a URL was pasted twice', () => {
        const twice = ['https://a.example/1', 'https://b.example/2', 'https://a.example/1'];

        const oneFailed = readBulkErrors(twice, ['https://a.example/1: blocked']);
        const bothFailed = readBulkErrors(twice, ['https://a.example/1: blocked', 'https://a.example/1: blocked']);

        expect(oneFailed.remaining).toEqual(['https://a.example/1']);
        expect(bothFailed.remaining).toEqual(['https://a.example/1', 'https://a.example/1']);
    });

    it('shows a message that names no sent URL as it came, and keeps no line for it', () => {
        const { failures, remaining } = readBulkErrors(sent, ['Too many URLs in one request (max 500)']);

        expect(failures).toEqual([{ url: null, reason: 'Too many URLs in one request (max 500)' }]);
        expect(remaining).toEqual([]);
    });

    it('prefers the structured failed list, whatever the messages say', () => {
        const { failures, remaining } = readBulkErrors(
            sent,
            ['a message that names no URL at all'],
            [
                { url: 'https://c.example/3', error: 'Failed to shorten https://c.example/3: timeout: upstream' },
                { url: 'https://a.example/1', error: 'https://a.example/1: blocked' },
                { url: 'https://d.example/4', error: 'account link limit reached' },
            ],
        );

        expect(failures).toEqual([
            { url: 'https://c.example/3', reason: 'timeout: upstream' },
            { url: 'https://a.example/1', reason: 'blocked' },
            { url: 'https://d.example/4', reason: 'account link limit reached' },
        ]);
        expect(remaining).toEqual(['https://a.example/1', 'https://c.example/3', 'https://d.example/4']);
    });
});
