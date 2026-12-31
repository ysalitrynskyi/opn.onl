import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { API_ENDPOINTS, authFetch, failureMessage } from '../../config/api';
import { pluralize } from '../../utils/plural';
import { dangerButton, fieldClass, formatDate, listClass, plainButton } from './lib';
import { NotLoaded } from './parts';
import type { AdminTools, BlockedEntry } from './types';

interface Kind {
    title: string;
    listTitle: string;
    /** What a block does, shown above the form and, where a confirmation is asked, in it. */
    effect: string;
    field: 'url' | 'domain';
    fieldLabel: string;
    inputType: 'url' | 'text';
    placeholder: string;
    endpoint: string;
    one: (id: number) => string;
    /** The start of the success sentence: "URL blocked: …". */
    name: string;
    unblockLabel: (value: string) => string;
    /** Said after an unblock: what does not come back by itself. */
    afterUnblock: string;
    /** Asked before blocking; none for a single address. */
    confirmLine?: string;
}

const KINDS: Kind[] = [
    {
        title: 'Block a URL',
        listTitle: 'Blocked URLs',
        effect: 'No link may lead to this exact address. Links that already do stop redirecting until it is unblocked.',
        field: 'url',
        fieldLabel: 'Address',
        inputType: 'url',
        placeholder: 'https://example.com/malicious',
        endpoint: API_ENDPOINTS.adminBlockedLinks,
        one: API_ENDPOINTS.adminBlockedLink,
        name: 'URL',
        unblockLabel: (value) => `Unblock ${value}`,
        afterUnblock: 'URL unblocked',
    },
    {
        title: 'Block a destination domain',
        listTitle: 'Blocked destination domains',
        effect: 'All existing and future links to this host stop working.',
        field: 'domain',
        fieldLabel: 'Domain',
        inputType: 'text',
        placeholder: 'malicious-domain.com',
        endpoint: API_ENDPOINTS.adminBlockedDomains,
        one: API_ENDPOINTS.adminBlockedDomain,
        name: 'Domain',
        unblockLabel: (value) => `Unblock ${value}`,
        afterUnblock: 'Domain unblocked. Links deleted by the block stay deleted: restore them under Links.',
        confirmLine: 'The existing links are deleted. Unblocking later does not bring them back: each has to be restored by hand.',
    },
    {
        title: 'Block an email domain',
        listTitle: 'Blocked email domains',
        effect: 'Rejects future signups/resets for this email domain and disables existing matching users. Their links and bio pages stop working until they are re-enabled; no data is deleted.',
        field: 'domain',
        fieldLabel: 'Email domain',
        inputType: 'text',
        placeholder: 'throwaway-mail.com',
        endpoint: API_ENDPOINTS.adminBlockedEmailDomains,
        one: API_ENDPOINTS.adminBlockedEmailDomain,
        name: 'Email domain',
        unblockLabel: (value) => `Unblock email domain ${value}`,
        afterUnblock: 'Email domain unblocked. Accounts disabled by the block stay disabled: enable them under Users.',
        confirmLine: 'Unblocking later does not enable the accounts again: each has to be enabled by hand.',
    },
];

export default function BlockedTab({ tools }: { tools: AdminTools }) {
    const [lists, setLists] = useState<(BlockedEntry[] | null)[]>([null, null, null]);
    const [failed, setFailed] = useState(false);
    const { fail } = tools;

    const load = useCallback(async () => {
        const answers = await Promise.all(KINDS.map((kind) => authFetch(kind.endpoint)));
        const bodies = await Promise.all(answers.map((res) => (res.ok ? res.json() : null)));
        setLists((current) => bodies.map((body, i) => (Array.isArray(body) ? body : current[i])));
        if (answers.some((res) => !res.ok)) throw new Error('not loaded');
    }, []);
    const reload = useCallback(
        async () => {
            setFailed(false);
            try {
                await load();
            } catch (err) {
                setFailed(true);
                fail(failureMessage(err, 'Failed to load blocked content'));
            }
        },
        [load, fail],
    );

    useEffect(() => {
        (async () => {
            await reload();
        })();
    }, [reload]);

    return (
        <div className="space-y-12">
            {KINDS.map((kind, i) => (
                <BlockSection key={kind.title} kind={kind} entries={lists[i]} failed={failed} reload={reload} tools={tools} />
            ))}
        </div>
    );
}

function BlockSection({ kind, entries, failed, reload, tools }: { kind: Kind; entries: BlockedEntry[] | null; failed: boolean; reload: () => Promise<void>; tools: AdminTools }) {
    const id = useId();
    const [value, setValue] = useState('');
    const [reason, setReason] = useState('');

    const block = (target: string) => tools.run(
        () => authFetch(kind.endpoint, {
            method: 'POST',
            body: JSON.stringify({ [kind.field]: target, reason: reason.trim() || null }),
        }),
        // The server stores a normalized spelling of what was typed (lower-case,
        // punycode, no fragment, ...). Show that, so the admin sees what is blocked.
        (data) => {
            const stored = data[kind.field];
            const hit = typeof data.affected_links === 'number'
                ? ` (${data.affected_links} ${pluralize(data.affected_links, 'link')} disabled)`
                : typeof data.affected_users === 'number'
                    ? ` (${data.affected_users} ${pluralize(data.affected_users, 'user')} disabled)`
                    : '';
            return `${typeof stored === 'string' ? `${kind.name} blocked: ${stored}` : `${kind.name} blocked successfully`}${hit}`;
        },
        () => {
            setValue('');
            setReason('');
            return reload();
        },
    );

    const submit = (event: FormEvent) => {
        event.preventDefault();
        const target = value.trim();
        if (!target) return;
        if (!kind.confirmLine) {
            void block(target);
            return;
        }
        tools.confirm({
            title: `Block ${target}?`,
            lines: [kind.effect, kind.confirmLine],
            action: 'Block',
            onConfirm: () => block(target),
        });
    };

    return (
        <section aria-labelledby={`${id}-title`}>
            <h2 id={`${id}-title`} className="text-2xl lg:text-3xl">{kind.title}</h2>
            <p className="mt-1 max-w-[62ch] text-muted">{kind.effect}</p>
            <form onSubmit={submit} noValidate className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
                <label className="grid gap-1 font-medium text-ink">
                    {kind.fieldLabel}
                    <input type={kind.inputType} value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind.placeholder} autoComplete="off" className={`${fieldClass} font-normal`} />
                </label>
                <label className="grid gap-1 font-medium text-ink">
                    Reason (optional)
                    <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} className={`${fieldClass} font-normal`} />
                </label>
                <button type="submit" className={dangerButton}>Block</button>
            </form>

            <h3 className="mt-6 text-lg">{kind.listTitle}</h3>
            {entries === null ? (
                <NotLoaded failed={failed} retry={() => void reload()} />
            ) : entries.length === 0 ? (
                <p className="py-3 text-muted">None.</p>
            ) : (
                <ul className={`mt-2 ${listClass}`}>
                    {entries.map((entry) => {
                        const what = entry[kind.field] ?? '';
                        return (
                            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3">
                                <div className="min-w-0">
                                    <p className="font-mono text-ink [overflow-wrap:anywhere]">{what}</p>
                                    <p className="flex flex-wrap gap-x-4 text-[0.95rem] text-muted">
                                        {entry.reason && <span>{entry.reason}</span>}
                                        <span>blocked {formatDate(entry.created_at)}</span>
                                        {typeof entry.affected_links === 'number' && <span>{entry.affected_links.toLocaleString()} {pluralize(entry.affected_links, 'link')} affected</span>}
                                        {typeof entry.affected_users === 'number' && <span>{entry.affected_users.toLocaleString()} {pluralize(entry.affected_users, 'account')} disabled</span>}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => tools.run(() => authFetch(kind.one(entry.id), { method: 'DELETE' }), kind.afterUnblock, reload)}
                                    aria-label={kind.unblockLabel(what)}
                                    className={plainButton}
                                >
                                    Unblock
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}
