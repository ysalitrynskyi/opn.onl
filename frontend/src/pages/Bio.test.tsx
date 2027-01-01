import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Bio from './Bio';

function json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

function renderBio(username: string) {
    render(
        <MemoryRouter initialEntries={[`/@${username}`]}>
            <Routes>
                <Route path=":code" element={<Bio />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe('Bio page theme', () => {
    it('renders a known theme and the link label', async () => {
        vi.mocked(fetch).mockImplementation(async (input) => {
            const url = String(input);
            if (url.includes('/api/bio/ada')) {
                return json({
                    username: 'ada',
                    display_name: 'Ada',
                    theme: 'ink',
                    links: [{ code: 'shop', short_url: 'https://links.example.org/shop', label: 'Shop window' }],
                });
            }
            return json({ error: 'not found' }, 404);
        });

        renderBio('ada');

        expect(await screen.findByRole('heading', { name: 'Ada' })).toBeInTheDocument();
        expect(document.querySelector('[data-bio-theme="ink"]')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Shop window' })).toBeInTheDocument();
    });

    it('falls back to the light page when the stored theme is missing or unknown', async () => {
        vi.mocked(fetch).mockImplementation(async (input) => {
            const url = String(input);
            if (url.includes('/api/bio/nope')) {
                return json({ username: 'nope', display_name: 'Nope', theme: 'neon', links: [] });
            }
            if (url.includes('/api/bio/plain')) {
                return json({ username: 'plain', display_name: 'Plain', links: [] });
            }
            return json({ error: 'not found' }, 404);
        });

        const { unmount } = render(
            <MemoryRouter initialEntries={['/@nope']}>
                <Routes>
                    <Route path=":code" element={<Bio />} />
                </Routes>
            </MemoryRouter>,
        );
        expect(await screen.findByRole('heading', { name: 'Nope' })).toBeInTheDocument();
        expect(document.querySelector('[data-bio-theme="light"]')).toBeInTheDocument();
        unmount();

        renderBio('plain');
        expect(await screen.findByRole('heading', { name: 'Plain' })).toBeInTheDocument();
        expect(document.querySelector('[data-bio-theme="light"]')).toBeInTheDocument();
    });
});

describe('Bio page that does not load', () => {
    const ada = { username: 'ada', display_name: 'Ada', links: [] };

    it.each([
        ['an outage', () => Promise.resolve(json({ error: 'unavailable' }, 503))],
        ['a rate limit', () => Promise.resolve(json({ error: 'Too many requests' }, 429))],
        ['a dropped connection', () => Promise.reject(new TypeError('Failed to fetch'))],
    ])('says so on %s, and loads on a second try', async (_what, firstAnswer) => {
        vi.mocked(fetch).mockImplementationOnce(firstAnswer).mockImplementation(async () => json(ada));
        renderBio('ada');

        expect(await screen.findByRole('heading', { name: 'This page could not be loaded' })).toBeInTheDocument();
        expect(screen.queryByText(/profile not found/i)).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

        expect(await screen.findByRole('heading', { name: 'Ada' })).toBeInTheDocument();
    });

    it('says a profile the server does not know was not found', async () => {
        vi.mocked(fetch).mockImplementation(async () => json({ error: 'Not found' }, 404));
        renderBio('ada');

        expect(await screen.findByRole('heading', { name: 'Profile not found' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });
});
