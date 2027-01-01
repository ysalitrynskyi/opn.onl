import { describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { normalizeSiteUrl } from './utils/siteUrl';
import { reloadForMissingPage } from './utils/newRelease';

vi.mock('./utils/newRelease', async () => ({
    ...await vi.importActual('./utils/newRelease'),
    reloadForMissingPage: vi.fn(),
}));

// The entry point, loaded the way the browser loads a prerendered page: the
// HTML already holds the head tags of the route it was rendered for.
describe('main.tsx on a prerendered page', () => {
    it('leaves one set of head tags, for the route that is open', async () => {
        // An app-route request is served the prerendered home page.
        document.head.innerHTML = [
            '<meta name="theme-color" content="#2f37d8">',
            '<title data-seo="">opn.onl - Open Source URL Shortener</title>',
            '<meta data-seo="" name="description" content="Home page description">',
            '<link data-seo="" rel="canonical" href="https://opn.onl/">',
        ].join('');
        document.body.innerHTML = '<div id="root" data-prerendered="true"><h1>Prerendered home</h1></div>';
        window.history.pushState({}, '', '/pricing');

        await import('./main');

        await waitFor(() => expect(document.title).toBe('Pricing | opn.onl'));
        const head = document.head;
        expect(head.querySelectorAll('title')).toHaveLength(1);
        expect(head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
        expect([...head.querySelectorAll('link[rel="canonical"]')].map((l) => l.getAttribute('href'))).toEqual([
            `${normalizeSiteUrl(import.meta.env.VITE_FRONTEND_URL)}/pricing`,
        ]);
        expect(head.querySelectorAll('meta[name="theme-color"]')).toHaveLength(1);
    });

    it('reloads when a page file is missing after a release', async () => {
        if (!document.getElementById('root')) document.body.innerHTML = '<div id="root"></div>';
        await import('./main');
        expect(reloadForMissingPage).not.toHaveBeenCalled();

        window.dispatchEvent(new Event('vite:preloadError'));

        expect(reloadForMissingPage).toHaveBeenCalledOnce();
    });
});
