import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { fieldClass, plainButton } from './lib';
import type { AdminTools, StateWord } from './types';

/** The search box of a list. It waits for a pause in typing, and follows the address on back and forward. */
export function SearchField({ label, placeholder, tools }: { label: string; placeholder: string; tools: AdminTools }) {
    const value = tools.params.get('q') ?? '';
    const [draft, setDraft] = useState(value);
    const [sent, setSent] = useState(value);
    const [seen, setSeen] = useState(value);
    if (value !== seen) {
        setSeen(value);
        if (value !== sent) {
            setDraft(value);
            setSent(value);
        }
    }
    const { setParams } = tools;

    useEffect(() => {
        if (draft === value) return;
        const timer = setTimeout(() => {
            setSent(draft);
            setParams({ q: draft || null, page: null }, true);
        }, 300);
        return () => clearTimeout(timer);
    }, [draft, value, setParams]);

    return (
        <div className="relative min-w-0 flex-1 basis-64">
            <Search className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input
                type="search"
                aria-label={label}
                placeholder={placeholder}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className={`${fieldClass} w-full pl-11`}
            />
        </div>
    );
}

export function Pager({ page, pages, tools }: { page: number; pages: number; tools: AdminTools }) {
    if (pages <= 1) return null;
    const go = (to: number) => tools.setParams({ page: to > 1 ? String(to) : null });
    const arrow = 'inline-flex h-11 w-11 items-center justify-center rounded-lg border border-faint bg-surface text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-50';
    return (
        <nav aria-label="Pages" className="flex items-center justify-end gap-3 pt-5">
            <button type="button" onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Previous page" className={arrow}>
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="tabular-nums text-ink" aria-live="polite">Page {page} of {pages}</span>
            <button type="button" onClick={() => go(page + 1)} disabled={page >= pages} aria-label="Next page" className={arrow}>
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
        </nav>
    );
}

/** What is special about a row, in words with an icon beside them. */
export function States({ states }: { states: StateWord[] }) {
    if (states.length === 0) return null;
    return (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 [grid-area:state] lg:block lg:space-y-1 lg:pt-2.5">
            {states.map((state) => (
                <li
                    key={state.text}
                    className={`flex items-start gap-2 text-[0.95rem] font-semibold [&>svg]:mt-[0.2rem] [&>svg]:h-[1.1rem] [&>svg]:w-[1.1rem] [&>svg]:shrink-0 ${state.bad ? 'text-danger' : 'text-ink'}`}
                >
                    {state.icon}
                    <span className="min-w-0 [overflow-wrap:anywhere]">{state.text}</span>
                </li>
            ))}
        </ul>
    );
}

/** The count above a list; only the name until the list has arrived. */
export function ListHead({ list, noun }: { list: { total: number; loaded: boolean }; noun: string }) {
    const many = `${noun}s`;
    return (
        <h2 className="text-2xl lg:text-3xl">
            {list.loaded
                ? `${list.total.toLocaleString()} ${list.total === 1 ? noun : many}`
                : many[0].toUpperCase() + many.slice(1)}
        </h2>
    );
}

/** What stands in place of a list that has not arrived. The page says why above. */
export function NotLoaded({ failed, retry }: { failed: boolean; retry: () => void }) {
    if (!failed) return <p className="py-8 text-muted">Loading…</p>;
    return (
        <div className="py-8">
            <p className="text-lg text-muted">This list did not load.</p>
            <button type="button" onClick={retry} className={`${plainButton} mt-3`}>Try again</button>
        </div>
    );
}
