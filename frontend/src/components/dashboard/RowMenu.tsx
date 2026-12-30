import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';

export interface RowMenuItem {
    /** What the item says, and the full name read out for it. */
    text: string;
    label: string;
    icon: ReactNode;
    onSelect: () => void;
    disabled?: boolean;
    danger?: boolean;
    /** Marks the edit item, so the page can find it again. */
    editId?: number;
}

/** Everything a row can do besides copying, behind one button. */
export default function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
    const [open, setOpen] = useState(false);
    const [above, setAbove] = useState(false);
    const id = useId();
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const list = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
        const outside = (event: PointerEvent) => {
            if (!root.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('pointerdown', outside);
        return () => document.removeEventListener('pointerdown', outside);
    }, [open]);

    const toggle = () => {
        // Open upwards when the list would run off the bottom of the window.
        const box = trigger.current?.getBoundingClientRect();
        setAbove(box != null && box.top > 420 && window.innerHeight - box.bottom < 420);
        setOpen(current => !current);
    };

    const onKeyDown = (event: KeyboardEvent) => {
        if (!open) return;
        if (event.key === 'Escape') {
            event.stopPropagation();
            setOpen(false);
            trigger.current?.focus();
            return;
        }
        if (event.key === 'Tab') {
            setOpen(false);
            return;
        }
        const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
        if (next === undefined || buttons.length === 0) return;
        event.preventDefault();
        buttons.at(next % buttons.length)?.focus();
    };

    return (
        <div ref={root} className="relative" onKeyDown={onKeyDown}>
            <button
                ref={trigger}
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                onClick={toggle}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-ink hover:bg-primary-50 hover:text-primary-600"
            >
                <MoreHorizontal className="h-6 w-6" aria-hidden="true" />
            </button>
            {open && (
                <div
                    ref={list}
                    id={id}
                    role="menu"
                    aria-label={label}
                    className={`absolute right-0 z-20 w-60 rounded-2xl border border-line2 bg-surface py-1.5 shadow-lift ${above ? 'bottom-full mb-1' : 'top-full mt-1'}`}
                >
                    {items.map(item => (
                        <button
                            key={item.text}
                            type="button"
                            role="menuitem"
                            tabIndex={-1}
                            aria-label={item.label}
                            disabled={item.disabled}
                            data-edit-link={item.editId}
                            onClick={() => {
                                // Before the action, so a dialog it opens takes the
                                // row's button as the place to return focus to.
                                trigger.current?.focus();
                                setOpen(false);
                                item.onSelect();
                            }}
                            className={`flex min-h-11 w-full items-center gap-3 px-4 text-left font-medium hover:bg-primary-50 focus-visible:bg-primary-50 disabled:cursor-wait disabled:opacity-60 [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0 ${item.danger ? 'text-danger' : 'text-ink'}`}
                        >
                            {item.icon}
                            {item.text}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
