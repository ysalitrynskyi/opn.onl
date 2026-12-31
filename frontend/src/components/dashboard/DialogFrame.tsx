import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { iconButton } from './controls';

interface DialogFrameProps {
    title: string;
    onClose: () => void;
    /** While true nothing closes the dialog: its request is still running. */
    busy?: boolean;
    wide?: boolean;
    /** Stays in view while the content scrolls. */
    footer?: ReactNode;
    children: ReactNode;
}

/** Every dialog of the app: keeps focus inside, gives it back, and scrolls on a small screen. */
export default function DialogFrame({ title, onClose, busy = false, wide = false, footer, children }: DialogFrameProps) {
    const titleId = useId();
    const dialogRef = useRef<HTMLDivElement>(null);
    const pressedInside = useRef(false);
    useFocusTrap(dialogRef);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            // One dialog for each press: the last one in the page lies on top.
            const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
            if (open[open.length - 1] !== dialogRef.current) return;
            // The dashboard also listens for Escape, on window, and would
            // clear the search behind the dialog.
            event.stopPropagation();
            // An open <select> takes Escape for itself.
            if (!(event.target instanceof HTMLSelectElement)) event.preventDefault();
            if (!busy) onClose();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [busy, onClose]);

    // On a very low screen (a phone on its side, 400 % zoom) a fixed title and
    // footer would leave no room for the fields: there the whole dialog scrolls.
    return (
        <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/70 p-2 sm:p-6"
            onPointerDown={event => { pressedInside.current = event.target !== event.currentTarget; }}
            onClick={event => {
                // Selecting text and letting go outside the dialog is not a click on the backdrop.
                if (event.target === event.currentTarget && !pressedInside.current && !busy) onClose();
            }}
        >
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className={`flex max-h-full w-full flex-col rounded-2xl bg-surface shadow-lift [@media(max-height:480px)]:block [@media(max-height:480px)]:overflow-y-auto ${wide ? 'max-w-2xl' : 'max-w-md'}`}
            >
                <div className="flex items-center justify-between gap-3 border-b border-line2 py-2 pl-4 pr-2 sm:pl-6 sm:pr-4">
                    <h2 id={titleId} className="min-w-0 text-xl [overflow-wrap:anywhere]">{title}</h2>
                    <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className={iconButton}>
                        <X className="h-6 w-6" aria-hidden="true" />
                    </button>
                </div>
                <div className="min-h-0 overflow-y-auto overscroll-contain [@media(max-height:480px)]:overflow-visible px-4 py-4 sm:px-6 sm:py-5">{children}</div>
                {footer && (
                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line2 px-4 py-3 sm:px-6">{footer}</div>
                )}
            </div>
        </div>
    );
}
