import { useEffect, useId, useRef } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { dangerButton, plainButton } from './lib';
import type { ConfirmRequest } from './types';

/** Asks before an action that takes something down, and says exactly what happens. */
export default function ConfirmDialog({ request, onClose }: { request: ConfirmRequest; onClose: () => void }) {
    const ref = useRef<HTMLDivElement>(null);
    const id = useId();
    // Focus starts on Cancel, the first button, and returns to the opener on close.
    useFocusTrap(ref);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            onClose();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/50 p-4 sm:items-center" onClick={onClose}>
            <div
                ref={ref}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={`${id}-title`}
                aria-describedby={`${id}-text`}
                className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-line2 bg-surface p-6 shadow-lift"
                onClick={(event) => event.stopPropagation()}
            >
                <h2 id={`${id}-title`} className="text-2xl text-ink [overflow-wrap:anywhere]">{request.title}</h2>
                <div id={`${id}-text`} className="mt-3 space-y-2 text-ink">
                    {request.lines.map((line) => <p key={line}>{line}</p>)}
                </div>
                <div className="mt-6 flex flex-wrap justify-end gap-3">
                    <button type="button" onClick={onClose} className={plainButton}>Cancel</button>
                    <button
                        type="button"
                        onClick={() => {
                            // Close first, so focus is back on the opener before the action moves the list.
                            onClose();
                            request.onConfirm();
                        }}
                        className={dangerButton}
                    >
                        {request.action}
                    </button>
                </div>
            </div>
        </div>
    );
}
