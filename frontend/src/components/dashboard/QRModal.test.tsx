import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '../../test/test-utils';
import QRModal from './QRModal';
import type { LinkData } from './types';

const baseLink: LinkData = {
    id: 1,
    code: 'abc_123',
    original_url: 'https://example.com/original',
    short_url: 'https://opn.onl/abc_123',
    title: null,
    click_count: 0,
    created_at: '2026-01-01 00:00:00',
    expires_at: null,
    has_password: false,
    notes: null,
    is_active: true,
    is_pinned: false,
    tags: [],
};

describe('QRModal', () => {
    it('focuses the first control, traps Tab, and restores focus on close', async () => {
        function Harness() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOpen(true)}>Open QR</button>
                    {open && (
                        <QRModal
                            link={baseLink}
                            onClose={() => setOpen(false)}
                            brandingEnabled={false}
                        />
                    )}
                </>
            );
        }

        const { user } = render(<Harness />);
        const opener = screen.getByRole('button', { name: 'Open QR' });
        await user.click(opener);

        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog).toHaveAccessibleName('QR code');
        expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();

        for (let i = 0; i < 6; i++) {
            await user.tab();
            expect(dialog.contains(document.activeElement)).toBe(true);
            expect(opener).not.toHaveFocus();
        }

        await user.click(screen.getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(opener).toHaveFocus();
    });

    describe('with branding', () => {
        function open(answer: () => Promise<unknown> = () => Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(new Blob()) })) {
            vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:qr');
            vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
            global.fetch = vi.fn(answer) as unknown as typeof fetch;
            return render(<QRModal link={baseLink} onClose={() => {}} brandingEnabled />);
        }
        const asked = () => new URL(String(vi.mocked(global.fetch).mock.calls.at(-1)![0])).searchParams;

        it('warns only when the color is too pale to scan', () => {
            open();
            for (const preset of screen.getAllByRole('button', { pressed: false })) {
                fireEvent.click(preset);
                expect(screen.queryByText(/too pale to scan/i), preset.textContent!).not.toBeInTheDocument();
            }
            fireEvent.change(screen.getByLabelText('Pick a custom color'), { target: { value: '#ffd400' } });
            expect(screen.getByText(/too pale to scan/i)).toHaveTextContent('1.4 to 1');
        });

        it('asks for the chosen size, and for none with SVG', async () => {
            const { user } = open();
            await waitFor(() => expect(asked().get('size')).toBe('512'));
            await user.selectOptions(screen.getByLabelText('File'), '1024');
            await waitFor(() => expect(asked().get('size')).toBe('1024'));
            expect(screen.getByText('Prints sharp up to about 8 cm wide.')).toBeInTheDocument();
            await user.selectOptions(screen.getByLabelText('File'), 'svg');
            await waitFor(() => expect(asked().get('format')).toBe('svg'));
            expect(asked().has('size')).toBe(false);
        });

        it('does not offer the old picture for download while the new one loads', async () => {
            const { user } = open();
            const download = screen.getByRole('button', { name: 'Download' });
            await waitFor(() => expect(download).toBeEnabled());
            global.fetch = vi.fn(() => new Promise(() => {})) as unknown as typeof fetch;
            await user.selectOptions(screen.getByLabelText('File'), 'svg');
            expect(download).toBeDisabled();
        });
    });
});
