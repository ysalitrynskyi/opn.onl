import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import App from './App';

// The team page fails here as it does in a tab left open across a release.
vi.mock('./pages/Organizations', () => ({
    default: () => { throw new Error('Failed to fetch dynamically imported module'); },
}));

describe('leaving a page that failed', () => {
    it('shows the page gone back to', async () => {
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        const BackButton = () => {
            const navigate = useNavigate();
            return <button onClick={() => navigate(-1)}>Browser back</button>;
        };
        render(
            <MemoryRouter initialEntries={['/privacy', '/organizations']}>
                <BackButton />
                <App />
            </MemoryRouter>,
        );
        expect(await screen.findByRole('heading', { name: 'Something went wrong' }, { timeout: 5000 })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));

        expect(await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument();
        quiet.mockRestore();
    });
});
