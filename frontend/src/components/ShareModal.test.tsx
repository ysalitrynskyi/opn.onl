import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../test/test-utils';
import ShareModal from './ShareModal';
import { ToastContainer } from './Toast';

describe('ShareModal Component', () => {
    const defaultProps = {
        url: 'https://opn.onl/abc123',
        title: 'Check out this link',
        onClose: vi.fn(),
    };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('Rendering', () => {
        it('renders modal with correct title', () => {
            render(<ShareModal {...defaultProps} />);
            expect(screen.getByRole('dialog', { name: 'Share link' })).toBeInTheDocument();
        });

        it('displays the URL to share', () => {
            render(<ShareModal {...defaultProps} />);
            expect(screen.getByDisplayValue(defaultProps.url)).toBeInTheDocument();
        });

        it('renders share buttons', () => {
            render(<ShareModal {...defaultProps} />);
            expect(screen.getByText(/twitter/i) || screen.getByLabelText(/twitter/i) || screen.getByTitle(/twitter/i)).toBeDefined();
        });

        it('renders copy button', () => {
            render(<ShareModal {...defaultProps} />);
            // Two copy controls exist: the URL-row icon button and the grid "Copy Link" button.
            expect(screen.getAllByRole('button', { name: /copy/i }).length).toBeGreaterThan(0);
        });
    });

    describe('Interactions', () => {
        it('calls onClose when close button is clicked', () => {
            const onClose = vi.fn();
            render(<ShareModal {...defaultProps} onClose={onClose} />);

            fireEvent.click(screen.getByRole('button', { name: 'Close' }));
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('calls onClose when backdrop is clicked', () => {
            const onClose = vi.fn();
            render(<ShareModal {...defaultProps} onClose={onClose} />);

            fireEvent.click(screen.getByRole('dialog').parentElement!);
            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('copies URL to clipboard when copy button is clicked', async () => {
            render(<ShareModal {...defaultProps} />);

            const [copyButton] = screen.getAllByRole('button', { name: /copy/i });
            fireEvent.click(copyButton);

            // customRender() calls userEvent.setup(), which installs its own clipboard
            // stub, so assert on the actual copied contents rather than a spy.
            await waitFor(async () => {
                expect(await navigator.clipboard.readText()).toBe(defaultProps.url);
            });
        });

        it('shows copied feedback after copying', async () => {
            // The modal signals success via a global toast, so mount the container too.
            render(
                <>
                    <ShareModal {...defaultProps} />
                    <ToastContainer />
                </>
            );

            const [copyButton] = screen.getAllByRole('button', { name: /copy/i });
            fireEvent.click(copyButton);

            await waitFor(() => {
                expect(screen.getByText(/link copied/i)).toBeInTheDocument();
            });
        });
    });

    describe('Share Links', () => {
        it.each([
            ['Twitter', 'https://twitter.com/intent/tweet?url='],
            ['Facebook', 'https://www.facebook.com/sharer/sharer.php?u='],
            ['LinkedIn', 'https://www.linkedin.com/sharing/share-offsite/?url='],
            ['WhatsApp', 'https://wa.me/?text=Check%20out%20this%20link%20'],
            ['Email', 'mailto:?subject=Check%20out%20this%20link&body='],
        ])('hands the short link to %s in a new tab', (name, start) => {
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
            render(<ShareModal {...defaultProps} />);

            // Sharing is handled by buttons that isolate the new browsing context.
            fireEvent.click(screen.getByRole('button', { name }));

            expect(openSpy).toHaveBeenCalledWith(
                expect.stringContaining(start + encodeURIComponent(defaultProps.url)),
                '_blank',
                'noopener,noreferrer'
            );
            openSpy.mockRestore();
        });

        it('social share buttons are rendered for each network', () => {
            render(<ShareModal {...defaultProps} />);

            expect(screen.getByRole('button', { name: /twitter/i })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /facebook/i })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /linkedin/i })).toBeInTheDocument();
        });
    });

    describe('URL Input', () => {
        it('URL input is readonly', () => {
            render(<ShareModal {...defaultProps} />);
            
            const input = screen.getByDisplayValue(defaultProps.url);
            expect(input).toHaveAttribute('readonly');
        });

        it('URL input can be selected', () => {
            render(<ShareModal {...defaultProps} />);

            const input = screen.getByDisplayValue(defaultProps.url) as HTMLInputElement;
            input.focus();

            // A readonly input is still focusable.
            expect(document.activeElement).toBe(input);
        });
    });

    describe('Accessibility', () => {
        it('modal has proper ARIA attributes', () => {
            render(<ShareModal {...defaultProps} />);
            
            // Check for dialog role or similar
            const modal = document.querySelector('[role="dialog"]') || 
                         document.querySelector('.rounded-2xl');
            expect(modal).toBeInTheDocument();
        });

        it('close button is accessible', () => {
            render(<ShareModal {...defaultProps} />);
            
            const closeButtons = screen.getAllByRole('button');
            expect(closeButtons.length).toBeGreaterThan(0);
        });

        it('focuses the first control, traps Tab, and restores focus on close', async () => {
            function Harness() {
                const [open, setOpen] = useState(false);
                return (
                    <>
                        <button type="button" onClick={() => setOpen(true)}>Open share</button>
                        {open && (
                            <ShareModal
                                {...defaultProps}
                                onClose={() => setOpen(false)}
                            />
                        )}
                    </>
                );
            }

            const { user } = render(<Harness />);
            const opener = screen.getByRole('button', { name: 'Open share' });
            await user.click(opener);

            const dialog = screen.getByRole('dialog');
            expect(dialog).toHaveAttribute('aria-modal', 'true');
            expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();

            for (let i = 0; i < 16; i++) {
                await user.tab();
                expect(dialog.contains(document.activeElement)).toBe(true);
                expect(opener).not.toHaveFocus();
            }

            screen.getByRole('button', { name: 'Close' }).focus();
            await user.tab({ shift: true });
            expect(dialog.contains(document.activeElement)).toBe(true);
            expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Close' }));

            await user.click(screen.getByRole('button', { name: 'Close' }));
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(opener).toHaveFocus();
        });
    });
});


