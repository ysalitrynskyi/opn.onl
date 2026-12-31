import { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch, failureMessage } from '../../config/api';
import type { AdminTools } from './types';

export const PER_PAGE = 25;

export const fieldClass = 'min-h-11 min-w-0 rounded-lg border border-faint bg-surface px-3 text-ink';
export const plainButton =
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-faint bg-surface px-4 font-semibold text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-50';
export const mainButton =
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary-600 px-5 font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50';
export const dangerButton =
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-danger px-5 font-semibold text-white hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50';
export const wordLink = 'font-semibold text-primary-600 underline underline-offset-4 decoration-1 hover:decoration-2';

/** A row of a list: a short block on a phone, one line on a wide screen. */
export const rowClass =
    "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-4 [grid-template-areas:'main_act'_'state_state'_'nums_nums'] lg:grid-cols-[minmax(0,1fr)_17rem_11rem_auto] lg:gap-x-6 lg:[grid-template-areas:'main_state_nums_act']";
export const listClass = 'divide-y divide-line border-y border-line';

export function formatDate(value: string) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString();
}

export function pageOf(params: URLSearchParams) {
    const page = Number(params.get('page'));
    return Number.isInteger(page) && page > 0 ? page : 1;
}

/**
 * One page of a list. A newer request always wins, also when the older one
 * answers or fails last.
 */
export function usePagedList<T>(url: string, key: string, failText: string, tools: AdminTools) {
    const [state, setState] = useState<{ rows: T[]; total: number; loaded: boolean; url: string }>({ rows: [], total: 0, loaded: false, url: '' });
    const [failed, setFailed] = useState(false);
    const loadId = useRef(0);
    const { fail, setParams, params } = tools;

    const load = useCallback(async () => {
        const id = ++loadId.current;
        setFailed(false);
        try {
            const res = await authFetch(url);
            if (id !== loadId.current) return;
            if (!res.ok) throw new Error(failText);
            const data = await res.json();
            if (id !== loadId.current) return;
            setState({
                rows: Array.isArray(data[key]) ? data[key] : [],
                total: typeof data.total === 'number' ? data.total : 0,
                loaded: true,
                url,
            });
        } catch (err) {
            if (id !== loadId.current) return;
            setFailed(true);
            fail(failureMessage(err, failText));
        }
    }, [url, key, failText, fail]);

    useEffect(() => {
        void load();
    }, [load]);

    // For an action that answers after the admin has turned the page: it
    // reloads the page that is open then, not the one it started from.
    const latest = useRef(load);
    useEffect(() => {
        latest.current = load;
    }, [load]);
    const reload = useCallback(() => latest.current(), []);

    // A delete or a filter can shrink the list below the page that is open.
    // The pager hides itself at one page, so that would leave no way back.
    // Only the answer to this very address counts: after Back, the total on
    // screen still belongs to the filter that was just left.
    const pages = Math.max(1, Math.ceil(state.total / PER_PAGE));
    const page = pageOf(params);
    useEffect(() => {
        if (state.url === url && page > pages) setParams({ page: pages > 1 ? String(pages) : null }, true);
    }, [state.url, url, page, pages, setParams]);

    return { ...state, failed, load: reload, page, pages };
}
