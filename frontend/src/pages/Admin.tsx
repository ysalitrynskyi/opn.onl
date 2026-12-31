import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Check, X } from 'lucide-react';
import { API_ENDPOINTS, authFetch, failureMessage } from '../config/api';
import SEO from '../components/SEO';
import { safeLocalStorage } from '../utils/storage';
import ConfirmDialog from '../components/admin/ConfirmDialog';
import OverviewTab from '../components/admin/OverviewTab';
import ReportsTab from '../components/admin/ReportsTab';
import LinksTab from '../components/admin/LinksTab';
import UsersTab from '../components/admin/UsersTab';
import OrgsTab from '../components/admin/OrgsTab';
import BlockedTab from '../components/admin/BlockedTab';
import { TABS, type ActivityDay, type AdminStats, type AdminTools, type BackupState, type ConfirmRequest, type Tab } from '../components/admin/types';

const TAB_NAMES: Record<Tab, string> = {
    overview: 'Overview',
    reports: 'Reports',
    links: 'Links',
    users: 'Users',
    orgs: 'Organizations',
    blocked: 'Blocked',
};

const messageOf = (value: unknown) => (typeof value === 'string' && value ? value : '');

export default function Admin() {
    const navigate = useNavigate();
    const [params, setSearchParams] = useSearchParams();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');
    const [asking, setAsking] = useState<ConfirmRequest | null>(null);
    const [stats, setStats] = useState<AdminStats | null>(null);
    const [activity, setActivity] = useState<ActivityDay[]>([]);
    const [backupState, setBackupState] = useState<BackupState>({ status: 'loading' });
    const panel = useRef<HTMLDivElement>(null);

    // The open tab and its filters live in the address, so reload, back and a
    // shared link all lead to the same list.
    const asked = params.get('tab');
    const tab: Tab = TABS.find((name) => name === asked) ?? 'overview';

    // Read from the address itself, not from the last render: two changes in
    // one turn (a filter, and the page clamp of a list) must not undo each other.
    const setParams = useCallback((changes: Record<string, string | null>, replace = false) => {
        const next = new URLSearchParams(window.location.search);
        for (const [key, value] of Object.entries(changes)) {
            if (value === null) next.delete(key); else next.set(key, value);
        }
        setSearchParams(next, { replace });
    }, [setSearchParams]);

    const openTab = (name: Tab) => setSearchParams(name === 'overview' ? {} : { tab: name });

    // Actions can overlap, so an older answer must not replace a newer one.
    const overviewLoadId = useRef(0);
    const loadOverview = useCallback(async () => {
        const loadId = ++overviewLoadId.current;
        const [statsRes, activityRes] = await Promise.all([
            authFetch(API_ENDPOINTS.adminStats),
            authFetch(`${API_ENDPOINTS.adminActivity}?days=30`),
        ]);
        if (loadId !== overviewLoadId.current) return;
        if (statsRes.status === 403) {
            navigate('/dashboard');
            return;
        }
        const statsBody = statsRes.ok ? await statsRes.json() : null;
        const activityBody = activityRes.ok ? await activityRes.json() : null;
        if (loadId !== overviewLoadId.current) return;
        if (statsBody) setStats(statsBody); else setError('Failed to load admin data');
        if (activityBody) setActivity(activityBody.days ?? []);
    }, [navigate]);

    const loadBackups = useCallback(async () => {
        try {
            const res = await authFetch(API_ENDPOINTS.adminBackup);
            if (res.status === 503) {
                setBackupState({ status: 'unconfigured' });
            } else if (res.ok) {
                const data = await res.json();
                setBackupState({
                    status: 'ready',
                    backups: data.backups ?? [],
                    automatic: data.automatic ?? [],
                    schedule: data.schedule ?? null,
                });
            } else {
                setBackupState({ status: 'error' });
            }
        } catch {
            setBackupState({ status: 'error' });
        }
    }, []);

    // The overview decides whether the visitor is an admin at all.
    useEffect(() => {
        if (!safeLocalStorage.getItem('token')) {
            navigate('/login');
            return;
        }
        (async () => {
            try {
                await loadOverview();
            } catch (err) {
                setError(failureMessage(err, 'Failed to load admin data'));
            } finally {
                setLoading(false);
            }
        })();
    }, [navigate, loadOverview]);

    // Backups live in the bucket, not the database, so they load on their own
    // and a slow or failing bucket cannot hold up the rest of the overview.
    const overviewShown = !loading && stats !== null && tab === 'overview';
    useEffect(() => {
        if (overviewShown) void loadBackups();
    }, [overviewShown, loadBackups]);

    const run = useCallback<AdminTools['run']>(async (action, done, reload) => {
        setError('');
        setSuccess('');
        try {
            const res = await action();
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                setError(messageOf(data.message) || messageOf(data.error) || 'Action failed');
                return;
            }
            setSuccess(typeof done === 'function' ? done(data) : done);
            // Block, delete, restore and verify all move the overview's
            // numbers, whichever tab ran them.
            await Promise.all([reload(), loadOverview().catch(() => undefined)]);
            // The row that held the focus may be gone from the list.
            if (document.activeElement === document.body) panel.current?.focus();
        } catch (err) {
            setError(failureMessage(err, 'Action failed'));
        }
    }, [loadOverview]);

    const tools = useMemo<AdminTools>(() => ({
        params,
        setParams,
        run,
        confirm: setAsking,
        say: (message) => { setError(''); setSuccess(message); },
        fail: setError,
    }), [params, setParams, run]);

    const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
        const at = TABS.indexOf(tab);
        const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        const next = TABS[(to + TABS.length) % TABS.length];
        openTab(next);
        document.getElementById(`admin-tab-${next}`)?.focus();
    };

    const openReports = stats?.open_reports ?? 0;

    return (
        <div className="page-frame py-6 lg:py-10">
            <SEO title="Admin" noIndex />
            <h1 className="text-3xl leading-tight lg:text-[2.75rem]">Admin dashboard</h1>
            <p className="text-muted">Every user, link and organization on this instance.</p>

            <div role="tablist" aria-label="Admin sections" onKeyDown={onTabKey} className="mt-5 flex flex-wrap gap-x-6 border-b border-line2">
                {TABS.map((name) => (
                    <button
                        key={name}
                        type="button"
                        role="tab"
                        id={`admin-tab-${name}`}
                        aria-selected={tab === name}
                        aria-controls="admin-panel"
                        tabIndex={tab === name ? 0 : -1}
                        aria-label={name === 'reports' && openReports > 0 ? `Reports, ${openReports} open` : undefined}
                        onClick={() => openTab(name)}
                        className={`-mb-px inline-flex min-h-11 items-center border-b-[3px] font-semibold ${
                            tab === name ? 'border-primary-600 text-ink' : 'border-transparent text-muted hover:text-ink'
                        }`}
                    >
                        {TAB_NAMES[name]}
                        {name === 'reports' && openReports > 0 && <span className="ml-1.5 tabular-nums text-danger">({openReports})</span>}
                    </button>
                ))}
            </div>

            {/* Under the header, so the answer to an action far down a list is still seen. */}
            <div className="sticky top-20 z-30 mt-4 space-y-2">
                {error && (
                    <div role="alert" className="flex items-center gap-3 rounded-lg border border-danger bg-surface px-4 py-1 font-medium text-danger">
                        <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{error}</span>
                        <button type="button" onClick={() => setError('')} aria-label="Dismiss error" className="inline-flex h-11 w-11 shrink-0 items-center justify-center">
                            <X className="h-5 w-5" aria-hidden="true" />
                        </button>
                    </div>
                )}
                <div aria-live="polite">
                    {success && (
                        <div className="flex items-center gap-3 rounded-lg border border-success bg-surface px-4 py-1 font-medium text-ink">
                            <Check className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
                            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{success}</span>
                            <button type="button" onClick={() => setSuccess('')} aria-label="Dismiss message" className="inline-flex h-11 w-11 shrink-0 items-center justify-center">
                                <X className="h-5 w-5" aria-hidden="true" />
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <div ref={panel} id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`} tabIndex={-1} className="mt-4 focus:outline-none focus-visible:shadow-none">
                {loading && <p className="py-8 text-muted">Loading…</p>}
                {!loading && tab === 'overview' && stats && (
                    <OverviewTab
                        stats={stats}
                        activity={activity}
                        backupState={backupState}
                        onCreateBackup={() => run(
                            () => authFetch(API_ENDPOINTS.adminBackup, { method: 'POST' }),
                            (data) => (messageOf(data.filename) ? `Backup created: ${data.filename}` : 'Backup created'),
                            loadBackups,
                        )}
                    />
                )}
                {!loading && tab === 'reports' && <ReportsTab tools={tools} />}
                {!loading && tab === 'links' && <LinksTab tools={tools} />}
                {!loading && tab === 'users' && <UsersTab tools={tools} />}
                {!loading && tab === 'orgs' && <OrgsTab tools={tools} />}
                {!loading && tab === 'blocked' && <BlockedTab tools={tools} />}
            </div>

            {asking && <ConfirmDialog request={asking} onClose={() => setAsking(null)} />}
        </div>
    );
}
