import { useEffect, useMemo, useRef, useState } from 'react';
import {
    Ban, CalendarDays, Check, Copy, Eye, Flame, Globe, Lock, MousePointerClick, Pin, RotateCcw, ShieldAlert,
    Trash2, UserRound, X,
} from 'lucide-react';
import { API_ENDPOINTS, authFetch, shortLinkBase } from '../../config/api';
import RowMenu from '../dashboard/RowMenu';
import { pluralize } from '../../utils/plural';
import { dangerButton, fieldClass, formatDate, listClass, pageOf, PER_PAGE, plainButton, usePagedList } from './lib';
import { ListHead, NotLoaded, Pager, SearchField, States } from './parts';
import type { AdminLink, AdminTools, StateWord } from './types';

const SORTS = ['created_desc', 'created_asc', 'clicks_desc'];
const STATUSES = ['all', 'live', 'deleted'];
const NONE = new Set<number>();

function hostOf(url: string) {
    try {
        return new URL(url).host;
    } catch {
        return url;
    }
}

function linkStates(link: AdminLink): StateWord[] {
    const states: StateWord[] = [];
    if (link.suspicious) states.push({ text: `Suspicious: ${link.suspicion_reason ?? 'unusual destination'}`, icon: <ShieldAlert aria-hidden="true" />, bad: true });
    if (link.deleted_at) states.push({ text: 'Deleted', icon: <Trash2 aria-hidden="true" />, bad: true });
    else if (link.is_active) states.push({ text: 'Active', icon: <Check aria-hidden="true" /> });
    else states.push({ text: `Not active${link.inactive_reason ? `: ${link.inactive_reason}` : ''}`, icon: <Ban aria-hidden="true" />, bad: true });
    if (link.starts_at && new Date(link.starts_at).getTime() > Date.now()) states.push({ text: `Starts ${formatDate(link.starts_at)}`, icon: <CalendarDays aria-hidden="true" /> });
    if (link.expires_at) states.push({ text: `${new Date(link.expires_at).getTime() > Date.now() ? 'Ends' : 'Ended'} ${formatDate(link.expires_at)}`, icon: <CalendarDays aria-hidden="true" /> });
    if (link.max_clicks != null) states.push({ text: `Limit of ${link.max_clicks.toLocaleString()} ${pluralize(link.max_clicks, 'click')}`, icon: <MousePointerClick aria-hidden="true" /> });
    if (link.has_password) states.push({ text: 'Asks for a password', icon: <Lock aria-hidden="true" /> });
    if (link.burn_after_reading) states.push({ text: 'Opens once', icon: <Flame aria-hidden="true" /> });
    if (link.safe_link_interstitial) states.push({ text: 'Shows a warning page first', icon: <Eye aria-hidden="true" /> });
    if (link.bio_visible) states.push({ text: 'On the bio page', icon: <Globe aria-hidden="true" /> });
    if (link.is_pinned) states.push({ text: 'Pinned', icon: <Pin aria-hidden="true" /> });
    return states;
}

export default function LinksTab({ tools }: { tools: AdminTools }) {
    const { params, setParams, run, confirm, say, fail } = tools;
    const status = STATUSES.find((name) => name === params.get('status')) ?? 'all';
    const sort = SORTS.find((name) => name === params.get('sort')) ?? 'created_desc';
    const suspiciousOnly = params.get('suspicious') === '1';
    const owner = Number(params.get('user')) || null;
    const search = (params.get('q') ?? '').trim();

    const query = new URLSearchParams({ page: String(pageOf(params)), per_page: String(PER_PAGE) });
    if (search) query.set('search', search);
    if (status !== 'all') query.set('status', status);
    if (suspiciousOnly) query.set('suspicious', 'true');
    if (owner) query.set('user_id', String(owner));
    if (sort === 'clicks_desc') query.set('sort', 'clicks');
    if (sort === 'created_asc') query.set('order', 'asc');
    const list = usePagedList<AdminLink>(`${API_ENDPOINTS.adminLinks}?${query}`, 'links', 'Failed to load links', tools);
    const links = list.rows;

    // Ticks belong to one page of one filter, and only to rows still listed.
    const listUrl = `${API_ENDPOINTS.adminLinks}?${query}`;
    const [picked, setPicked] = useState<{ url: string; ids: Set<number> }>({ url: listUrl, ids: NONE });
    const selected = useMemo(
        () => (picked.url === listUrl ? new Set(links.filter((link) => picked.ids.has(link.id)).map((link) => link.id)) : NONE),
        [picked, listUrl, links],
    );
    const setSelected = (ids: Set<number>) => setPicked({ url: listUrl, ids });
    const selectAll = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (selectAll.current) selectAll.current.indeterminate = selected.size > 0 && selected.size < links.length;
    }, [selected, links]);

    const toggle = (id: number) => {
        const next = new Set(selected);
        if (next.has(id)) next.delete(id); else next.add(id);
        setSelected(next);
    };

    const copy = async (code: string) => {
        try {
            await navigator.clipboard.writeText(`${shortLinkBase()}/${code}`);
            say('Short URL copied');
        } catch {
            fail('Could not copy to clipboard');
        }
    };

    const remove = (link: AdminLink) => confirm({
        title: `Delete link /${link.code}?`,
        lines: ['It stops redirecting immediately.', 'You can restore it until it is permanently removed: show deleted links and choose Restore.'],
        action: 'Delete link',
        onConfirm: () => run(() => authFetch(API_ENDPOINTS.adminLink(link.id), { method: 'DELETE' }), 'Link deleted', list.load),
    });

    const restore = (link: AdminLink) => run(
        () => authFetch(API_ENDPOINTS.adminLinkRestore(link.id), { method: 'POST' }),
        'Link restored',
        list.load,
    );

    const blockDomain = (link: AdminLink) => confirm({
        title: `Block ${hostOf(link.original_url)} and delete /${link.code}?`,
        lines: [
            'All existing and future links to this host stop working.',
            'Unblocking the domain later does not bring the deleted links back: each has to be restored by hand, before it is permanently removed.',
        ],
        action: 'Block domain',
        onConfirm: () => run(
            () => authFetch(API_ENDPOINTS.adminLinkBlockDomain(link.id), { method: 'POST' }),
            (data) => {
                const taken = typeof data.affected_links === 'number' ? ` ${data.affected_links.toLocaleString()} ${pluralize(data.affected_links, 'link')} deleted.` : '';
                return `Domain ${typeof data.domain === 'string' ? `${data.domain} ` : ''}blocked.${taken}`;
            },
            list.load,
        ),
    });

    // The server skips links that are already in the asked state and answers
    // with how many it changed.
    const bulk = (endpoint: string, verb: string) => {
        const ids = [...selected];
        return run(
            () => authFetch(endpoint, { method: 'POST', body: JSON.stringify({ ids }) }),
            (data) => {
                setSelected(NONE);
                const count = typeof data.affected === 'number' ? data.affected : ids.length;
                return `${verb} ${count.toLocaleString()} ${pluralize(count, 'link')}`;
            },
            list.load,
        );
    };

    const bulkDelete = () => confirm({
        title: `Delete ${selected.size} selected ${pluralize(selected.size, 'link')}?`,
        lines: ['They stop redirecting immediately.', 'You can restore them from the deleted links until they are permanently removed.'],
        action: `Delete ${selected.size} ${pluralize(selected.size, 'link')}`,
        onConfirm: () => bulk(API_ENDPOINTS.adminLinksBulkDelete, 'Deleted'),
    });

    const ownerEmail = owner ? links.find((link) => link.user_id === owner)?.user_email ?? `user #${owner}` : null;

    return (
        <div>
            <ListHead list={list} noun="link" />
            <div className="mt-3 flex flex-wrap gap-2 sm:gap-3">
                <SearchField label="Search links" placeholder="Search code, URL, title or owner email" tools={tools} />
                <select
                    aria-label="Filter links"
                    value={status}
                    onChange={(e) => setParams({ status: e.target.value === 'all' ? null : e.target.value, page: null })}
                    className={fieldClass}
                >
                    <option value="all">All links</option>
                    <option value="live">Not deleted</option>
                    <option value="deleted">Deleted</option>
                </select>
                <select
                    aria-label="Sort links"
                    value={sort}
                    onChange={(e) => setParams({ sort: e.target.value === 'created_desc' ? null : e.target.value, page: null })}
                    className={fieldClass}
                >
                    <option value="created_desc">Newest first</option>
                    <option value="created_asc">Oldest first</option>
                    <option value="clicks_desc">Most clicks</option>
                </select>
                <button
                    type="button"
                    aria-pressed={suspiciousOnly}
                    onClick={() => setParams({ suspicious: suspiciousOnly ? null : '1', page: null })}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 font-semibold ${
                        suspiciousOnly ? 'border-primary-600 bg-primary-50 text-ink' : 'border-faint bg-surface text-ink hover:border-ink'
                    }`}
                >
                    {suspiciousOnly ? <Check className="h-5 w-5" aria-hidden="true" /> : <ShieldAlert className="h-5 w-5" aria-hidden="true" />}
                    Suspicious only
                </button>
                {ownerEmail && (
                    <button
                        type="button"
                        onClick={() => setParams({ user: null, page: null })}
                        aria-label={`Clear user filter, ${ownerEmail}`}
                        className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-lg border border-primary-600 bg-primary-50 px-3 font-semibold text-ink"
                    >
                        <span className="min-w-0 truncate">Owner: {ownerEmail}</span>
                        <X className="h-5 w-5 shrink-0" aria-hidden="true" />
                    </button>
                )}
            </div>

            {!list.loaded ? (
                <NotLoaded failed={list.failed} retry={list.load} />
            ) : links.length === 0 ? (
                <p className="py-8 text-lg text-muted">No links match this filter.</p>
            ) : (
                <>
                    <label className="mt-3 flex min-h-11 w-fit cursor-pointer items-center gap-3 text-muted">
                        <input
                            ref={selectAll}
                            type="checkbox"
                            aria-label="Select all links on this page"
                            checked={selected.size === links.length}
                            onChange={() => setSelected(selected.size === links.length ? new Set() : new Set(links.map((link) => link.id)))}
                            className="h-5 w-5 accent-primary-600"
                        />
                        Select all on this page
                    </label>
                    <ul className={listClass}>
                        {links.map((link) => (
                            <li
                                key={link.id}
                                className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1 py-4 [grid-template-areas:'pick_main_act'_'._state_state'_'._nums_nums'] lg:grid-cols-[auto_minmax(0,1fr)_17rem_8rem_auto] lg:gap-x-5 lg:[grid-template-areas:'pick_main_state_nums_act'] ${selected.has(link.id) ? 'bg-primary-50' : ''}`}
                            >
                                <label className="flex h-11 w-8 cursor-pointer items-center [grid-area:pick]">
                                    <input
                                        type="checkbox"
                                        aria-label={`Select link ${link.code}`}
                                        checked={selected.has(link.id)}
                                        onChange={() => toggle(link.id)}
                                        className="h-5 w-5 accent-primary-600"
                                    />
                                </label>
                                <div className="min-w-0 [grid-area:main]">
                                    <p className="flex min-h-11 flex-wrap items-center gap-x-3">
                                        <span className={`font-display text-xl font-extrabold tracking-tight [font-stretch:92%] [overflow-wrap:anywhere] ${link.deleted_at ? 'text-muted line-through' : 'text-ink'}`}>/{link.code}</span>
                                        {link.title && <span className="min-w-0 truncate font-medium text-ink">{link.title}</span>}
                                    </p>
                                    <a
                                        href={link.original_url}
                                        target="_blank"
                                        rel="noopener noreferrer nofollow"
                                        title={link.original_url}
                                        className="line-clamp-2 text-muted underline-offset-4 [overflow-wrap:anywhere] hover:text-ink hover:underline"
                                    >
                                        {link.original_url}
                                    </a>
                                    <p className="mt-1 flex flex-wrap gap-x-4 text-[0.95rem] text-muted">
                                        <span className="min-w-0 [overflow-wrap:anywhere]">{link.user_email ?? 'anonymous'}</span>
                                        {link.org_id != null && <span>organization link</span>}
                                        <span>made {formatDate(link.created_at)}</span>
                                    </p>
                                </div>
                                <States states={linkStates(link)} />
                                <p className="tabular-nums [grid-area:nums] lg:pt-2 lg:text-right">
                                    <span className="text-lg font-bold text-ink">{link.click_count.toLocaleString()}</span>{' '}
                                    <span className="text-muted">{pluralize(link.click_count, 'click')}</span>
                                </p>
                                <div className="flex justify-end [grid-area:act]">
                                    {link.deleted_at ? (
                                        <button type="button" onClick={() => restore(link)} aria-label={`Restore link ${link.code}`} className={plainButton}>
                                            <RotateCcw className="h-5 w-5" aria-hidden="true" />
                                            Restore
                                        </button>
                                    ) : (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => copy(link.code)}
                                                title="Copy short URL"
                                                aria-label={`Copy short URL for ${link.code}`}
                                                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-ink hover:bg-primary-50 hover:text-primary-600"
                                            >
                                                <Copy className="h-[1.4rem] w-[1.4rem]" aria-hidden="true" />
                                            </button>
                                            <RowMenu
                                                label={`More for ${link.code}`}
                                                items={[
                                                    ...(link.user_id != null && link.user_id !== owner ? [{
                                                        text: 'Links of this owner',
                                                        label: `Links of the owner of ${link.code}`,
                                                        icon: <UserRound aria-hidden="true" />,
                                                        onSelect: () => setParams({ user: String(link.user_id), q: null, page: null }),
                                                    }] : []),
                                                    { text: 'Block domain', label: `Block domain of ${link.code}`, icon: <Ban aria-hidden="true" />, onSelect: () => blockDomain(link), danger: true },
                                                    { text: 'Delete', label: `Delete link ${link.code}`, icon: <Trash2 aria-hidden="true" />, onSelect: () => remove(link), danger: true },
                                                ]}
                                            />
                                        </>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            <Pager page={list.page} pages={list.pages} tools={tools} />

            {selected.size > 0 && (
                <div role="toolbar" aria-label="Selected links" className="sticky bottom-0 z-20 -mx-2 mt-4 flex flex-wrap items-center gap-2 border-t border-line2 bg-surface px-2 py-3">
                    <span className="mr-auto font-semibold text-ink" aria-live="polite">{selected.size} selected</span>
                    <button type="button" onClick={bulkDelete} className={dangerButton}>
                        <Trash2 className="h-5 w-5" aria-hidden="true" /> Delete selected
                    </button>
                    <button type="button" onClick={() => bulk(API_ENDPOINTS.adminLinksBulkRestore, 'Restored')} className={plainButton}>
                        <RotateCcw className="h-5 w-5" aria-hidden="true" /> Restore selected
                    </button>
                    <button type="button" onClick={() => setSelected(new Set())} className={plainButton}>Clear</button>
                </div>
            )}
        </div>
    );
}
