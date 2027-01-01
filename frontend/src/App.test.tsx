import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from './App';
import { blockSiteStorage } from './test/helpers';

// Lazy routes load their module on first visit; give that more than the default
// one second on a cold transform cache.
const LAZY_ROUTE_TIMEOUT = { timeout: 5000 };

const renderAt = (path: string) =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <App />
        </MemoryRouter>,
    );

// A browser that blocks site data throws on any touch of localStorage or
// sessionStorage. The app must still serve every page, treating the visitor as
// signed out, instead of replacing the site with the error screen.
describe('App with site storage blocked by the browser', () => {
    let unblock: () => void;
    beforeEach(() => {
        unblock = blockSiteStorage();
    });
    afterEach(() => unblock());

    it.each([
        ['/', /make a long address short/i],
        ['/login', /sign in to opn\.onl/i],
        ['/register', /create your account/i],
    ])('renders the public page %s', async (path, heading) => {
        renderAt(path);

        expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
        expect(screen.getAllByRole('link', { name: /log in/i }).length).toBeGreaterThan(0);
        expect(screen.queryByText(/something went wrong/i)).not.toBeInTheDocument();
    });

    it.each(['/dashboard', '/overview', '/settings', '/organizations', '/admin', '/analytics/1'])(
        'sends %s to the login page as a signed-out visitor',
        async (path) => {
            renderAt(path);

            expect(
                await screen.findByRole('heading', { level: 1, name: /sign in to opn\.onl/i }, LAZY_ROUTE_TIMEOUT),
            ).toBeInTheDocument();
            expect(screen.queryByText(/something went wrong/i)).not.toBeInTheDocument();
        },
    );

    it('sends a visitor who shortens on the home page on to sign up', async () => {
        const user = userEvent.setup();
        renderAt('/');

        await user.type(await screen.findByRole('textbox', { name: 'URL to shorten' }), 'https://example.com/long');
        await user.click(screen.getByRole('button', { name: /shorten/i }));

        expect(await screen.findByRole('heading', { level: 1, name: /create your account/i })).toBeInTheDocument();
        expect(screen.queryByText(/something went wrong/i)).not.toBeInTheDocument();
    });
});

describe('a page file that arrives', () => {
    it('lets the tab reload again for the next release', async () => {
        window.sessionStorage.setItem('opn.reloadedForPage', '1');
        // A page no other test here opens: its file is asked for only once.
        renderAt('/forgot-password');

        expect(await screen.findByRole('heading', { level: 1, name: 'Forgot your password?' }, LAZY_ROUTE_TIMEOUT)).toBeInTheDocument();
        expect(window.sessionStorage.getItem('opn.reloadedForPage')).toBeNull();
    });
});

describe('where a page opens', () => {
    const scrolledTo = vi.fn();
    beforeEach(() => {
        scrolledTo.mockClear();
        // jsdom has no layout, so it has no scrollIntoView either.
        Element.prototype.scrollIntoView = function (this: Element) { scrolledTo(this.id); };
    });
    afterEach(() => {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('is the section named in the address', async () => {
        renderAt('/privacy#data-security');

        expect(await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument();
        expect(scrolledTo).toHaveBeenCalledWith('data-security');
        expect(window.scrollTo).not.toHaveBeenCalled();
    });

    it.each(['/privacy', '/privacy#no-such-section', '/privacy#%E0%A4%A'])('is the top for %s', async (path) => {
        renderAt(path);

        expect(await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument();
        expect(scrolledTo).not.toHaveBeenCalled();
        expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    });

    it('is the top again when another page is opened', async () => {
        const user = userEvent.setup();
        renderAt('/privacy#data-security');
        await user.click((await screen.findAllByRole('link', { name: /log in/i }))[0]);

        expect(await screen.findByRole('heading', { level: 1, name: /sign in to opn\.onl/i })).toBeInTheDocument();
        expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    });
});
