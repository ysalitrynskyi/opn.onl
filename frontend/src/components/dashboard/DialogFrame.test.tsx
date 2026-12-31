import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '../../test/test-utils';
import DialogFrame from './DialogFrame';

function Page({ onClose = () => {}, busy = false }: { onClose?: () => void; busy?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button onClick={() => setOpen(true)}>Open</button>
            {open && (
                <DialogFrame title="Rename" busy={busy} onClose={() => { onClose(); setOpen(false); }}>
                    <input aria-label="Name" />
                </DialogFrame>
            )}
        </>
    );
}

describe('DialogFrame', () => {
    it('closes on Escape, keeps the key from the page, and gives focus back', async () => {
        const onPage = vi.fn();
        window.addEventListener('keydown', onPage);
        const { user } = render(<Page />);
        await user.click(screen.getByRole('button', { name: 'Open' }));
        expect(screen.getByRole('dialog', { name: 'Rename' })).toContainElement(document.activeElement as HTMLElement);

        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
        expect(onPage).not.toHaveBeenCalled();
        window.removeEventListener('keydown', onPage);
    });

    it('stays while its request runs', async () => {
        const onClose = vi.fn();
        const { user } = render(<Page busy onClose={onClose} />);
        await user.click(screen.getByRole('button', { name: 'Open' }));

        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
        fireEvent.click(screen.getByRole('dialog').parentElement!);
        expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('closes on a click beside it, not when a drag from inside ends there', async () => {
        const { user } = render(<Page />);
        await user.click(screen.getByRole('button', { name: 'Open' }));
        const backdrop = screen.getByRole('dialog').parentElement!;

        fireEvent.pointerDown(screen.getByLabelText('Name'));
        fireEvent.click(backdrop);
        expect(screen.getByRole('dialog')).toBeInTheDocument();

        fireEvent.pointerDown(backdrop);
        fireEvent.click(backdrop);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('closes only the dialog on top', () => {
        const under = vi.fn();
        const top = vi.fn();
        render(
            <>
                <DialogFrame title="Under" onClose={under}>a</DialogFrame>
                <DialogFrame title="Top" onClose={top}>b</DialogFrame>
            </>,
        );
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(top).toHaveBeenCalledTimes(1);
        expect(under).not.toHaveBeenCalled();
    });
});
