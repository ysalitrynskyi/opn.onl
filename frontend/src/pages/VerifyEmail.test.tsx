import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '../test/test-utils';
import VerifyEmail from './VerifyEmail';

describe('VerifyEmail', () => {
    beforeEach(() => {
        vi.mocked(global.fetch).mockReset();
    });

    it('shows Invalid verification link when the token query parameter is missing', () => {
        render(<VerifyEmail />, { route: '/verify-email' });

        expect(screen.getByText('Invalid verification link. No token provided.')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: /verification failed/i })).toBeInTheDocument();
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it.each([
        ['how long to wait on a 429', 429, () => Promise.resolve({
            error: 'Too many requests',
            message: 'Rate limit exceeded. Please try again in 42 seconds.',
        }), 'Rate limit exceeded. Please try again in 42 seconds.'],
        ['its own message when the answer is not JSON', 502, () => Promise.reject(new SyntaxError('Unexpected token <')),
            'Failed to verify email. The link may have expired.'],
    ])('says %s', async (_what, status, json, text) => {
        vi.mocked(global.fetch).mockResolvedValue({ ok: false, status, json } as unknown as Response);
        render(<VerifyEmail />, { route: '/verify-email?token=t' });

        expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it('clears the token from the address bar and still verifies with it', async () => {
        vi.mocked(global.fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response);

        // StrictMode runs the effects twice, as the dev build does.
        render(
            <StrictMode>
                <VerifyEmail />
            </StrictMode>,
            { route: '/verify-email?token=SECRET-verify-123' },
        );

        expect(await screen.findByRole('heading', { name: /email verified/i })).toBeInTheDocument();
        expect(window.location.pathname).toBe('/verify-email');
        expect(window.location.search).toBe('');
        expect(window.location.href).not.toContain('SECRET-verify-123');

        const calls = vi.mocked(global.fetch).mock.calls;
        expect(calls.length).toBeGreaterThan(0);
        for (const [url, init] of calls) {
            expect(String(url)).toMatch(/\/auth\/verify-email$/);
            expect(JSON.parse(String(init?.body))).toEqual({ token: 'SECRET-verify-123' });
        }
    });
});
