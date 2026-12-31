import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ChevronRight, Loader2 } from 'lucide-react';
import { API_ENDPOINTS, authFetch, failureMessage, responseError, SessionExpiredError } from '../config/api';
import SEO from '../components/SEO';
import { dangerButton, field, label, mainButton, quietButton, textButton } from '../components/dashboard/controls';
import DialogFrame from '../components/dashboard/DialogFrame';
import Notice from '../components/dashboard/Notice';
import { pluralize } from '../utils/plural';
import { safeLocalStorage } from '../utils/storage';
import logger from '../utils/logger';

// GET /orgs carries the caller's role. Members are loaded for the team that
// is open, which is also where an older server (no `role`) is read from.
// The account is loaded once per visit.
const AUDIT_PAGE = 50;

const ASSIGNABLE_ROLES = ['admin', 'editor', 'viewer'] as const;

interface Profile {
    id: number;
    email: string;
}

interface Org {
    id: number;
    name: string;
    slug: string;
    owner_id: number;
    created_at: string;
    member_count: number;
    link_count: number;
    // Absent on a server that predates the field. Null when this response
    // does not know the caller's role.
    role?: string | null;
}

interface Member {
    id: number;
    user_id: number;
    email: string;
    role: string;
    joined_at: string;
}

interface OrgRow extends Org {
    myRole: string | null;
    members: Member[] | null;
    membersError: string | null;
}

interface AuditEntry {
    id: number;
    user_id: number | null;
    user_email: string | null;
    action: string;
    resource_type: string;
    resource_id: number | null;
    details: unknown;
    // The entry also carries the member's truncated network address. It is
    // not shown: teammates do not need each other's network.
    ip_address: string | null;
    created_at: string;
}

type Dialog =
    | { kind: 'leave' }
    | { kind: 'remove'; member: Member }
    | { kind: 'transfer' }
    | { kind: 'delete' };

function manages(role: string | null): boolean {
    return role === 'owner' || role === 'admin';
}

function roleLabel(role: string | null): string {
    switch (role) {
        case 'owner': return 'Owner';
        case 'admin': return 'Admin';
        case 'editor': return 'Editor';
        case 'viewer': return 'Viewer';
        default: return 'Unknown';
    }
}

function suggestSlug(name: string): string {
    return name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
}

function formatWhen(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function auditSummary(entry: AuditEntry): string {
    const who = entry.user_email ?? 'Someone';
    switch (entry.action) {
        case 'create': return `${who} created the team`;
        case 'update': return `${who} updated the team`;
        case 'invite': return `${who} invited a member`;
        case 'update_role': return `${who} changed a role`;
        case 'remove': return `${who} removed a member`;
        case 'leave': return `${who} left the team`;
        case 'transfer_ownership': return `${who} transferred ownership`;
        default: return `${who} ${entry.action.replaceAll('_', ' ')}`;
    }
}

function auditDetail(details: unknown): string | null {
    if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
    const record = details as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof record.email === 'string') parts.push(record.email);
    if (typeof record.old_role === 'string' && typeof record.new_role === 'string') {
        parts.push(`${record.old_role} → ${record.new_role}`);
    } else if (typeof record.role === 'string') {
        parts.push(record.role);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
}

/** What each role may do with the team and its links (`handlers/link_access.rs`). */
const ROLES: [name: string, can: string][] = [
    ['Owner', 'everything, and is the only one who can hand over or delete the team'],
    ['Admin', 'manages members and all links'],
    ['Editor', 'adds and changes links, deletes only their own'],
    ['Viewer', 'sees links and their clicks'],
];

function ActivityLog({ orgId }: { orgId: number }) {
    const [offset, setOffset] = useState(0);
    const [entries, setEntries] = useState<AuditEntry[] | null>(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [hasMore, setHasMore] = useState(false);
    // `pending` is the page being fetched. `offset` stays on the last page
    // that loaded, so a failed turn keeps those entries instead of the empty copy.
    const [pending, setPending] = useState(0);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError('');
        (async () => {
            try {
                const res = await authFetch(API_ENDPOINTS.orgAudit(orgId, { limit: AUDIT_PAGE, offset: pending }));
                if (cancelled) return;
                if (!res.ok) {
                    setError(await responseError(res, 'Could not load activity'));
                    return;
                }
                const rows = await res.json() as AuditEntry[];
                if (cancelled) return;
                setEntries(rows);
                setOffset(pending);
                setHasMore(rows.length === AUDIT_PAGE);
            } catch (err) {
                if (!cancelled) {
                    logger.error('Failed to load organization audit log', err);
                    setError(failureMessage(err, 'Could not load activity'));
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [orgId, pending, attempt]);

    // A repeat of the page already in flight (Try again, or Older after a
    // refusal) has to bump the attempt: setting the same offset would not.
    function showPage(next: number) {
        setLoading(true);
        if (next === pending) {
            setAttempt((current) => current + 1);
            return;
        }
        setPending(next);
    }

    return (
        <section>
            <h3 className="text-2xl">Activity</h3>
            <p className="text-muted">Changes to this team, newest first</p>
            {error && (
                <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 font-medium text-danger">
                    <span className="min-w-0 break-words">{error}</span>
                    <button type="button" className={quietButton} onClick={() => showPage(pending)}>Try again</button>
                </div>
            )}
            {loading && entries === null ? (
                <Loader2 className="mt-3 h-6 w-6 animate-spin text-primary-600" aria-label="Loading activity" />
            ) : entries && entries.length > 0 ? (
                <ul aria-label="Activity" className="mt-3 divide-y divide-line2 border-y border-line2">
                    {entries.map((entry) => {
                        const detail = auditDetail(entry.details);
                        return (
                            <li key={entry.id} className="py-3">
                                <p className="text-ink [overflow-wrap:anywhere]">{auditSummary(entry)}</p>
                                <p className="text-[0.95rem] text-muted [overflow-wrap:anywhere]">
                                    {formatWhen(entry.created_at)}
                                    {detail ? ` · ${detail}` : ''}
                                </p>
                            </li>
                        );
                    })}
                </ul>
            ) : error ? null : (
                <p className="mt-3 text-ink">{offset > 0 ? 'No older activity.' : 'No activity yet.'}</p>
            )}
            {(offset > 0 || hasMore) && (
                <div className="mt-3 flex flex-wrap gap-2">
                    {offset > 0 && (
                        <button type="button" className={quietButton} disabled={loading} onClick={() => showPage(Math.max(0, offset - AUDIT_PAGE))}>
                            Newer
                        </button>
                    )}
                    {hasMore && (
                        <button type="button" className={quietButton} disabled={loading} onClick={() => showPage(offset + AUDIT_PAGE)}>
                            Older
                        </button>
                    )}
                </div>
            )}
        </section>
    );
}

// A 429's `error` is the generic "Too many requests". `message` says how long
// to wait; `retry_after` is that wait in seconds when `message` is absent.
async function membersFailure(response: Response): Promise<string> {
    const body = await response.json().catch(() => null) as {
        error?: string;
        message?: string;
        retry_after?: number;
    } | null;
    if (response.status === 429) {
        if (body?.message) return body.message;
        if (typeof body?.retry_after === 'number' && Number.isFinite(body.retry_after)) {
            const seconds = Math.max(0, Math.ceil(body.retry_after));
            return `Too many requests. Try again in ${seconds} ${pluralize(seconds, 'second')}.`;
        }
    }
    return body?.error || body?.message || 'Could not load members';
}

const DIALOG_TITLES: Record<Dialog['kind'], string> = {
    leave: 'Leave team',
    remove: 'Remove member',
    transfer: 'Transfer ownership',
    delete: 'Delete team',
};

// Said beside each button and again in its dialog.
const LEAVE_EFFECT = "You will lose access to this team's links. Links you created stay with the team.";
const TRANSFER_EFFECT = 'They become the owner. You stay on the team as an admin.';
const DELETE_EFFECT = 'This permanently deletes the team and every link in it. The short links stop working for everyone.';

function listedRole(org: Org): string | null {
    return typeof org.role === 'string' && org.role.length > 0 ? org.role : null;
}

export default function Organizations() {
    const navigate = useNavigate();
    const [loading, setLoading] = useState(true);
    const [me, setMe] = useState<Profile | null>(null);
    const [orgs, setOrgs] = useState<OrgRow[]>([]);
    const [selectedId, setSelectedId] = useState<number | null>(null);
    const [loadError, setLoadError] = useState('');
    const [notice, setNotice] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
    const [teamName, setTeamName] = useState('');
    const [teamSlug, setTeamSlug] = useState('');
    const [slugEdited, setSlugEdited] = useState(false);
    const [creating, setCreating] = useState(false);
    const [renameName, setRenameName] = useState('');
    const [renameSlug, setRenameSlug] = useState('');
    const [savingRename, setSavingRename] = useState(false);
    const [inviteEmail, setInviteEmail] = useState('');
    const [inviteRole, setInviteRole] = useState<(typeof ASSIGNABLE_ROLES)[number]>('viewer');
    const [inviting, setInviting] = useState(false);
    const [pendingMemberId, setPendingMemberId] = useState<number | null>(null);
    const [dialog, setDialog] = useState<Dialog | null>(null);
    const [confirmName, setConfirmName] = useState('');
    const [transferUserId, setTransferUserId] = useState('');
    const [dialogBusy, setDialogBusy] = useState(false);
    const [dialogError, setDialogError] = useState('');
    const [auditGeneration, setAuditGeneration] = useState(0);

    const orgsRef = useRef<OrgRow[]>([]);
    const loadSeq = useRef(0);
    const pendingSelect = useRef<number | null | undefined>(undefined);
    const meRef = useRef<Profile | null>(null);
    // Latest members request per team, so a slow answer cannot overwrite a newer one.
    const membersSeq = useRef(new Map<number, number>());
    // `disabled` lands on the next paint. A second click in this turn would
    // send the request again, and its refusal would replace the success notice.
    const inFlight = useRef(false);

    const listHeading = useRef<HTMLHeadingElement>(null);
    const teamHeading = useRef<HTMLHeadingElement>(null);
    // On a phone the list and the open team take turns, so focus goes along.
    const moveFocus = useRef(false);
    useEffect(() => {
        if (!moveFocus.current) return;
        moveFocus.current = false;
        (selectedId === null ? listHeading : teamHeading).current?.focus();
    }, [selectedId]);

    const selected = orgs.find((org) => org.id === selectedId) ?? null;

    function patchOrg(orgId: number, update: (org: OrgRow) => OrgRow) {
        setOrgs((prev) => {
            const rows = prev.map((org) => (org.id === orgId ? update(org) : org));
            orgsRef.current = rows;
            return rows;
        });
    }

    function startMembersLoad(orgId: number): number {
        const seq = (membersSeq.current.get(orgId) ?? 0) + 1;
        membersSeq.current.set(orgId, seq);
        return seq;
    }

    async function loadMembers(orgId: number, seq: number) {
        const mine = meRef.current?.id;
        try {
            const res = await authFetch(API_ENDPOINTS.orgMembers(orgId));
            if (membersSeq.current.get(orgId) !== seq) return;
            if (!res.ok) {
                const message = await membersFailure(res);
                if (membersSeq.current.get(orgId) !== seq) return;
                patchOrg(orgId, (org) => ({ ...org, members: null, membersError: message }));
                return;
            }
            const members = await res.json() as Member[];
            if (membersSeq.current.get(orgId) !== seq) return;
            patchOrg(orgId, (org) => ({
                ...org,
                // The list wins only when the org payload did not say.
                myRole: org.role ?? members.find((member) => member.user_id === mine)?.role ?? null,
                members,
                membersError: null,
            }));
        } catch (err) {
            if (membersSeq.current.get(orgId) !== seq) return;
            logger.error('Failed to load organization members', err);
            if (err instanceof SessionExpiredError) {
                setLoadError(failureMessage(err, 'Could not load members'));
            }
            patchOrg(orgId, (org) => ({
                ...org,
                members: null,
                membersError: failureMessage(err, 'Could not load members'),
            }));
        }
    }

    async function refreshMembers(orgId: number) {
        await loadMembers(orgId, startMembersLoad(orgId));
    }

    async function loadTeams(): Promise<boolean> {
        const seq = ++loadSeq.current;
        if (orgsRef.current.length === 0) setLoading(true);
        try {
            let profile = meRef.current;
            if (!profile) {
                const meRes = await authFetch(API_ENDPOINTS.userProfile);
                if (seq !== loadSeq.current) return false;
                if (!meRes.ok) {
                    setLoadError(await responseError(meRes, 'Could not load your account'));
                    return false;
                }
                profile = await meRes.json() as Profile;
                meRef.current = profile;
            }
            const orgsRes = await authFetch(API_ENDPOINTS.orgs);
            if (seq !== loadSeq.current) return false;
            if (!orgsRes.ok) {
                setMe(profile);
                setLoadError(await responseError(orgsRes, 'Could not load teams'));
                return false;
            }
            const list = await orgsRes.json() as Org[];
            if (seq !== loadSeq.current) return false;
            setMe(profile);
            setOrgs((prev) => {
                const rows = list.map((org) => {
                    const prior = prev.find((row) => row.id === org.id);
                    const role = listedRole(org);
                    return {
                        ...org,
                        role,
                        myRole: role ?? prior?.myRole ?? null,
                        members: prior?.members ?? null,
                        membersError: prior?.membersError ?? null,
                    };
                });
                orgsRef.current = rows;
                return rows;
            });
            setLoadError('');
            const wanted = pendingSelect.current;
            pendingSelect.current = undefined;
            setSelectedId((current) => {
                if (wanted !== undefined) return wanted;
                if (current != null && list.some((org) => org.id === current)) return current;
                // Beside the list there is room to open the only team at once.
                return list.length === 1 && window.matchMedia('(min-width: 1024px)').matches ? list[0].id : null;
            });
            return true;
        } catch (err) {
            if (seq !== loadSeq.current) return false;
            logger.error('Failed to load teams', err);
            setLoadError(failureMessage(err, 'Could not load teams'));
            return false;
        } finally {
            if (seq === loadSeq.current) setLoading(false);
        }
    }

    useEffect(() => {
        const token = safeLocalStorage.getItem('token');
        if (!token) {
            navigate('/login');
            return;
        }
        void loadTeams();
        // Initial load only. Later refreshes call loadTeams directly.
    }, [navigate]);

    useEffect(() => {
        if (selectedId == null || me == null) return;
        // Already loaded for this visit. A member change calls refreshMembers.
        if (orgsRef.current.some((org) => org.id === selectedId && org.members)) return;
        const seqs = membersSeq.current;
        const seq = (seqs.get(selectedId) ?? 0) + 1;
        seqs.set(selectedId, seq);
        void loadMembers(selectedId, seq);
        return () => {
            // Drop this attempt if the team changed before it returned. A newer
            // attempt for the same team has already replaced `seq`.
            if (seqs.get(selectedId) === seq) seqs.set(selectedId, seq + 1);
        };
        // Reloads when the open team changes, not when its row is patched.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedId, me]);

    useEffect(() => {
        if (!selected) return;
        setRenameName(selected.name);
        setRenameSlug(selected.slug);
        // Keep the form on the saved name and slug. Membership reloads must not
        // wipe an edit, so this follows those two fields only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selected?.id, selected?.name, selected?.slug]);

    function selectOrg(id: number) {
        moveFocus.current = id !== selectedId;
        setSelectedId(id);
        setDialog(null);
        setDialogError('');
        setNotice(null);
    }

    function startAction(): boolean {
        if (inFlight.current) return false;
        inFlight.current = true;
        return true;
    }

    function endAction() {
        inFlight.current = false;
    }

    function finishDialog() {
        setDialog(null);
        setDialogError('');
        setConfirmName('');
        setTransferUserId('');
    }

    function openDialog(next: Dialog) {
        setDialogError('');
        setDialog(next);
    }

    function bumpAudit() {
        setAuditGeneration((current) => current + 1);
    }

    async function handleCreate(event: FormEvent) {
        event.preventDefault();
        if (!startAction()) return;
        setNotice(null);
        setCreating(true);
        try {
            const res = await authFetch(API_ENDPOINTS.orgs, {
                method: 'POST',
                body: JSON.stringify({ name: teamName.trim(), slug: teamSlug.trim() }),
            });
            if (!res.ok) {
                setNotice({ tone: 'error', text: await responseError(res, 'Could not create the team') });
                return;
            }
            const created = await res.json() as Org;
            pendingSelect.current = created.id;
            const ok = await loadTeams();
            if (ok) {
                setTeamName('');
                setTeamSlug('');
                setSlugEdited(false);
                setNotice({ tone: 'ok', text: 'Team created' });
                bumpAudit();
            }
        } catch (err) {
            setNotice({ tone: 'error', text: failureMessage(err, 'Could not create the team') });
        } finally {
            endAction();
            setCreating(false);
        }
    }

    async function handleRename(event: FormEvent) {
        event.preventDefault();
        if (!selected) return;
        setNotice(null);
        setSavingRename(true);
        try {
            const res = await authFetch(API_ENDPOINTS.org(selected.id), {
                method: 'PUT',
                body: JSON.stringify({ name: renameName.trim(), slug: renameSlug.trim() }),
            });
            if (!res.ok) {
                setNotice({ tone: 'error', text: await responseError(res, 'Could not update the team') });
                return;
            }
            const ok = await loadTeams();
            if (ok) {
                setNotice({ tone: 'ok', text: 'Team updated' });
                bumpAudit();
            }
        } catch (err) {
            setNotice({ tone: 'error', text: failureMessage(err, 'Could not update the team') });
        } finally {
            setSavingRename(false);
        }
    }

    async function handleInvite(event: FormEvent) {
        event.preventDefault();
        if (!selected) return;
        if (!startAction()) return;
        const orgId = selected.id;
        setNotice(null);
        setInviting(true);
        try {
            const res = await authFetch(API_ENDPOINTS.orgMembers(orgId), {
                method: 'POST',
                body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
            });
            if (!res.ok) {
                setNotice({ tone: 'error', text: await responseError(res, 'Could not add member') });
                return;
            }
            setInviteEmail('');
            const ok = await loadTeams();
            if (ok) {
                await refreshMembers(orgId);
                setNotice({ tone: 'ok', text: 'Member added' });
                bumpAudit();
            }
        } catch (err) {
            setNotice({ tone: 'error', text: failureMessage(err, 'Could not add member') });
        } finally {
            endAction();
            setInviting(false);
        }
    }

    async function handleRoleChange(member: Member, role: string) {
        if (!selected || role === member.role) return;
        if (!startAction()) return;
        const orgId = selected.id;
        setNotice(null);
        setPendingMemberId(member.id);
        try {
            const res = await authFetch(API_ENDPOINTS.orgMember(orgId, member.id), {
                method: 'PUT',
                body: JSON.stringify({ role }),
            });
            if (!res.ok) {
                setNotice({ tone: 'error', text: await responseError(res, 'Could not change the role') });
                return;
            }
            const ok = await loadTeams();
            if (ok) {
                await refreshMembers(orgId);
                setNotice({ tone: 'ok', text: 'Role updated' });
                bumpAudit();
            }
        } catch (err) {
            setNotice({ tone: 'error', text: failureMessage(err, 'Could not change the role') });
        } finally {
            endAction();
            setPendingMemberId(null);
        }
    }

    async function handleRemove(member: Member) {
        if (!selected) return;
        if (!startAction()) return;
        const orgId = selected.id;
        setDialogBusy(true);
        setDialogError('');
        setNotice(null);
        try {
            const res = await authFetch(API_ENDPOINTS.orgMember(orgId, member.id), { method: 'DELETE' });
            if (!res.ok) {
                setDialogError(await responseError(res, 'Could not remove member'));
                return;
            }
            finishDialog();
            const ok = await loadTeams();
            if (ok) {
                await refreshMembers(orgId);
                setNotice({ tone: 'ok', text: 'Member removed' });
                bumpAudit();
            }
        } catch (err) {
            setDialogError(failureMessage(err, 'Could not remove member'));
        } finally {
            endAction();
            setDialogBusy(false);
        }
    }

    async function handleLeave() {
        if (!selected) return;
        if (!startAction()) return;
        setDialogBusy(true);
        setDialogError('');
        setNotice(null);
        try {
            const res = await authFetch(API_ENDPOINTS.orgLeave(selected.id), { method: 'POST' });
            if (!res.ok) {
                setDialogError(await responseError(res, 'Could not leave the team'));
                return;
            }
            finishDialog();
            pendingSelect.current = null;
            const ok = await loadTeams();
            if (ok) setNotice({ tone: 'ok', text: 'You left the team' });
        } catch (err) {
            setDialogError(failureMessage(err, 'Could not leave the team'));
        } finally {
            endAction();
            setDialogBusy(false);
        }
    }

    async function handleTransfer() {
        if (!selected) return;
        const orgId = selected.id;
        const newOwnerUserId = Number(transferUserId);
        if (!Number.isInteger(newOwnerUserId)) return;
        if (!startAction()) return;
        setDialogBusy(true);
        setDialogError('');
        setNotice(null);
        try {
            const res = await authFetch(API_ENDPOINTS.orgTransfer(orgId), {
                method: 'POST',
                body: JSON.stringify({ new_owner_user_id: newOwnerUserId }),
            });
            if (!res.ok) {
                setDialogError(await responseError(res, 'Could not transfer ownership'));
                return;
            }
            finishDialog();
            const ok = await loadTeams();
            if (ok) {
                await refreshMembers(orgId);
                setNotice({ tone: 'ok', text: 'Ownership transferred' });
                bumpAudit();
            }
        } catch (err) {
            setDialogError(failureMessage(err, 'Could not transfer ownership'));
        } finally {
            endAction();
            setDialogBusy(false);
        }
    }

    async function handleDelete() {
        if (!selected || confirmName !== selected.name) return;
        if (!startAction()) return;
        setDialogBusy(true);
        setDialogError('');
        setNotice(null);
        try {
            const res = await authFetch(API_ENDPOINTS.org(selected.id), { method: 'DELETE' });
            if (!res.ok) {
                setDialogError(await responseError(res, 'Could not delete the team'));
                return;
            }
            finishDialog();
            pendingSelect.current = null;
            const ok = await loadTeams();
            if (ok) setNotice({ tone: 'ok', text: 'Team deleted' });
        } catch (err) {
            setDialogError(failureMessage(err, 'Could not delete the team'));
        } finally {
            endAction();
            setDialogBusy(false);
        }
    }

    function closeDialog() {
        // The lock is set before the button paints as disabled, so Escape in
        // that gap must not drop the dialog out from under the attempt.
        if (dialogBusy || inFlight.current) return;
        finishDialog();
    }

    const canManage = manages(selected?.myRole ?? null);
    const isOwner = selected?.myRole === 'owner';
    const canLeave = selected?.myRole != null && selected.myRole !== 'owner';
    const otherMembers = selected?.members?.filter((member) => member.user_id !== me?.id) ?? [];

    const counts = (org: OrgRow) => (
        <>
            <span>{roleLabel(org.myRole)}</span>
            {' · '}
            <span>{org.member_count} {pluralize(org.member_count, 'member')}</span>
            {' · '}
            <span>{org.link_count} {pluralize(org.link_count, 'link')}</span>
        </>
    );

    return (
        <div className="page-frame py-6 lg:py-10">
            <SEO title="Teams" description="Create a team and manage its members" noIndex />
            <h1 className="text-3xl leading-tight lg:text-[2.75rem]">Teams</h1>
            <p className="mb-6 mt-2 max-w-prose text-muted">Share links with other people. Your role decides what you can change.</p>

            {loadError && (
                <div role="alert" className="mb-6 flex flex-wrap items-center gap-3 font-semibold text-danger">
                    <span className="min-w-0 break-words">{loadError}</span>
                    <button type="button" onClick={() => { void loadTeams(); }} className={quietButton}>Try again</button>
                </div>
            )}
            {notice && <Notice tone={notice.tone} text={notice.text} onDismiss={() => setNotice(null)} />}

            {loading && orgs.length === 0 ? (
                <div className="flex min-h-[40vh] items-center justify-center">
                    <Loader2 className="h-8 w-8 animate-spin text-primary-600" aria-label="Loading teams" />
                </div>
            ) : me && (
                <div className="grid items-start gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
                    <div className={selected ? 'hidden lg:block' : undefined}>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h2 ref={listHeading} tabIndex={-1} className="text-2xl focus:outline-none focus-visible:shadow-none">Your teams</h2>
                            <p className="text-muted">{orgs.length} {pluralize(orgs.length, 'team')}</p>
                        </div>
                        {orgs.length === 0 ? (
                            <p className="mt-2 text-ink">You are not on a team yet.</p>
                        ) : (
                            <ul className="mt-2 divide-y divide-line2 border-y border-line2 border-t-ink">
                                {orgs.map((org) => (
                                    <li key={org.id}>
                                        <button
                                            type="button"
                                            onClick={() => selectOrg(org.id)}
                                            aria-current={org.id === selectedId ? 'true' : undefined}
                                            className="flex w-full items-center gap-2 py-3 text-left hover:bg-primary-50 aria-[current]:bg-primary-50"
                                        >
                                            <span className="min-w-0 flex-1 px-1">
                                                <span className="block text-lg font-semibold text-ink [overflow-wrap:anywhere]">{org.name}</span>
                                                <span className="block text-[0.95rem] text-muted">{counts(org)}</span>
                                            </span>
                                            <ChevronRight className="h-5 w-5 shrink-0 text-ink" aria-hidden="true" />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}

                        <details open={orgs.length === 0} className="mt-4">
                            <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-ink underline underline-offset-4">New team</summary>
                            <form onSubmit={handleCreate} className="mt-2 space-y-4">
                                <p className="text-muted">You become the owner.</p>
                                <div>
                                    <label htmlFor="new-team-name" className={label}>Team name</label>
                                    <input
                                        id="new-team-name"
                                        value={teamName}
                                        onChange={(event) => {
                                            const next = event.target.value;
                                            setTeamName(next);
                                            if (!slugEdited) setTeamSlug(suggestSlug(next));
                                        }}
                                        maxLength={100}
                                        required
                                        className={field}
                                        placeholder="Acme"
                                    />
                                </div>
                                <div>
                                    <label htmlFor="new-team-slug" className={label}>Team slug</label>
                                    <input
                                        id="new-team-slug"
                                        value={teamSlug}
                                        onChange={(event) => {
                                            setSlugEdited(true);
                                            setTeamSlug(event.target.value.toLowerCase());
                                        }}
                                        maxLength={64}
                                        required
                                        spellCheck={false}
                                        autoCapitalize="none"
                                        autoCorrect="off"
                                        aria-describedby="new-team-slug-hint"
                                        className={field}
                                        placeholder="acme"
                                    />
                                    <p id="new-team-slug-hint" className="mt-1.5 text-[0.95rem] text-muted">A short name no other team has: small letters, numbers and hyphens.</p>
                                </div>
                                <button type="submit" className={selected ? quietButton : mainButton} disabled={creating}>
                                    {creating && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                                    Create team
                                </button>
                            </form>
                        </details>
                    </div>

                    {!selected ? orgs.length > 0 && (
                        <p className="hidden text-muted lg:block">Select a team to see its members.</p>
                    ) : (
                        <div className="min-w-0 space-y-10">
                            <div>
                                <button
                                    type="button"
                                    onClick={() => { moveFocus.current = true; setSelectedId(null); }}
                                    className={`${textButton} lg:hidden`}
                                >
                                    <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                                    All teams
                                </button>
                                <h2 ref={teamHeading} tabIndex={-1} className="text-3xl outline-none [overflow-wrap:anywhere]">{selected.name}</h2>
                                <p className="mt-1 text-muted">{counts(selected)}</p>
                                <Link to={`/dashboard?org=${selected.id}`} className={`${quietButton} mt-4`}>View links</Link>
                            </div>

                            <section>
                                <h3 className="text-2xl">Members</h3>
                                {selected.membersError && (
                                    <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 font-medium text-danger">
                                        <span className="min-w-0 break-words">{selected.membersError}</span>
                                        <button type="button" className={quietButton} onClick={() => { void refreshMembers(selected.id); }}>
                                            Try again
                                        </button>
                                    </div>
                                )}
                                {selected.members == null && !selected.membersError && (
                                    <Loader2 className="mt-3 h-6 w-6 animate-spin text-primary-600" aria-label="Loading members" />
                                )}
                                {selected.members && selected.myRole == null && (
                                    <p className="mt-3 text-muted">You are not listed as a member of this team.</p>
                                )}
                                {selected.members && selected.members.length === 0 && (
                                    <p className="mt-3 text-muted">No members yet.</p>
                                )}
                                {selected.members && selected.members.length > 0 && (
                                    <ul aria-label="Members" className="mt-3 divide-y divide-line2 border-y border-line2 border-t-ink">
                                        {selected.members.map((member) => {
                                            const isMe = member.user_id === me.id;
                                            const canChange = canManage && member.role !== 'owner';
                                            return (
                                                <li key={member.id} className="flex flex-col gap-x-4 gap-y-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                                                    <div className="min-w-0">
                                                        <p className="font-semibold text-ink [overflow-wrap:anywhere]">
                                                            {member.email}{isMe ? ' (you)' : ''}
                                                        </p>
                                                        <p className="text-[0.95rem] text-muted">Joined {formatWhen(member.joined_at)}</p>
                                                    </div>
                                                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                                                        {canChange ? (
                                                            <select
                                                                aria-label={`Role for ${member.email}`}
                                                                value={ASSIGNABLE_ROLES.includes(member.role as typeof ASSIGNABLE_ROLES[number]) ? member.role : 'viewer'}
                                                                disabled={pendingMemberId === member.id}
                                                                onChange={(event) => { void handleRoleChange(member, event.target.value); }}
                                                                className={`${field} !w-auto`}
                                                            >
                                                                {ASSIGNABLE_ROLES.map((role) => (
                                                                    <option key={role} value={role}>{roleLabel(role)}</option>
                                                                ))}
                                                            </select>
                                                        ) : (
                                                            <span className="text-ink">{roleLabel(member.role)}</span>
                                                        )}
                                                        {canChange && !isMe && (
                                                            <button
                                                                type="button"
                                                                className={`${textButton} px-2 !text-danger`}
                                                                aria-label={`Remove ${member.email}`}
                                                                onClick={() => openDialog({ kind: 'remove', member })}
                                                            >
                                                                Remove
                                                            </button>
                                                        )}
                                                    </div>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}

                                <details className="mt-2">
                                    <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-ink underline underline-offset-4">What each role can do</summary>
                                    <dl className="space-y-1.5 text-ink">
                                        {ROLES.map(([name, can]) => (
                                            <div key={name}>
                                                <dt className="inline font-semibold">{name}:</dt> <dd className="inline">{can}.</dd>
                                            </div>
                                        ))}
                                    </dl>
                                </details>

                                {canManage && (
                                    <form onSubmit={handleInvite} className="mt-6 grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-end">
                                        <div className="min-w-0">
                                            <label htmlFor="member-email" className={label}>Member email</label>
                                            <input
                                                id="member-email"
                                                type="email"
                                                value={inviteEmail}
                                                onChange={(event) => setInviteEmail(event.target.value)}
                                                required
                                                autoComplete="off"
                                                className={field}
                                                placeholder="name@example.com"
                                            />
                                        </div>
                                        <div>
                                            <label htmlFor="member-role" className={label}>Member role</label>
                                            <select
                                                id="member-role"
                                                value={inviteRole}
                                                onChange={(event) => setInviteRole(event.target.value as typeof inviteRole)}
                                                className={field}
                                            >
                                                {ASSIGNABLE_ROLES.map((role) => (
                                                    <option key={role} value={role}>{roleLabel(role)}</option>
                                                ))}
                                            </select>
                                        </div>
                                        <button type="submit" className={mainButton} disabled={inviting}>
                                            {inviting && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                                            Add member
                                        </button>
                                    </form>
                                )}
                            </section>

                            {canManage && (
                                <section>
                                    <h3 className="text-2xl">Team name</h3>
                                    <form onSubmit={handleRename} className="mt-3 grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                                        <div>
                                            <label htmlFor="rename-team-name" className={label}>Name</label>
                                            <input
                                                id="rename-team-name"
                                                value={renameName}
                                                onChange={(event) => setRenameName(event.target.value)}
                                                maxLength={100}
                                                required
                                                className={field}
                                            />
                                        </div>
                                        <div>
                                            <label htmlFor="rename-team-slug" className={label}>Slug</label>
                                            <input
                                                id="rename-team-slug"
                                                value={renameSlug}
                                                onChange={(event) => setRenameSlug(event.target.value.toLowerCase())}
                                                maxLength={64}
                                                required
                                                spellCheck={false}
                                                autoCapitalize="none"
                                                className={field}
                                            />
                                        </div>
                                        <button type="submit" className={quietButton} disabled={savingRename}>
                                            {savingRename && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                                            Save
                                        </button>
                                    </form>
                                </section>
                            )}

                            {canManage && (
                                <ActivityLog key={`${selected.id}:${auditGeneration}`} orgId={selected.id} />
                            )}

                            {canLeave && (
                                <section>
                                    <h3 className="text-2xl">Leave</h3>
                                    <p className="mt-1 max-w-prose text-ink">{LEAVE_EFFECT}</p>
                                    <button type="button" className={`${quietButton} mt-3 !text-danger`} onClick={() => openDialog({ kind: 'leave' })}>
                                        Leave team
                                    </button>
                                </section>
                            )}

                            {isOwner && (
                                <section>
                                    <h3 className="text-2xl">Hand over or delete</h3>
                                    <p className="mt-1 max-w-prose text-ink">
                                        Hand the team to another member: {TRANSFER_EFFECT.charAt(0).toLowerCase() + TRANSFER_EFFECT.slice(1)}
                                    </p>
                                    <button
                                        type="button"
                                        className={`${quietButton} mt-3`}
                                        onClick={() => {
                                            setTransferUserId(otherMembers[0] ? String(otherMembers[0].user_id) : '');
                                            openDialog({ kind: 'transfer' });
                                        }}
                                    >
                                        Transfer ownership
                                    </button>
                                    <p className="mt-6 max-w-prose text-ink">{DELETE_EFFECT}</p>
                                    <button
                                        type="button"
                                        className={`${quietButton} mt-3 !text-danger`}
                                        onClick={() => {
                                            setConfirmName('');
                                            openDialog({ kind: 'delete' });
                                        }}
                                    >
                                        Delete team
                                    </button>
                                </section>
                            )}
                        </div>
                    )}
                </div>
            )}

            {dialog && selected && (
                <DialogFrame title={DIALOG_TITLES[dialog.kind]} onClose={closeDialog} busy={dialogBusy}>
                    <form
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (dialog.kind === 'leave') void handleLeave();
                            else if (dialog.kind === 'remove') void handleRemove(dialog.member);
                            else if (dialog.kind === 'transfer') void handleTransfer();
                            else void handleDelete();
                        }}
                        className="space-y-4"
                    >
                        {dialogError && <p role="alert" className="break-words font-medium text-danger">{dialogError}</p>}
                        {dialog.kind === 'leave' && <p className="text-ink">{LEAVE_EFFECT}</p>}
                        {dialog.kind === 'remove' && (
                            <p className="text-ink [overflow-wrap:anywhere]">
                                Remove {dialog.member.email} from {selected.name}? They lose access. Links they created stay with the team.
                            </p>
                        )}
                        {dialog.kind === 'transfer' && (otherMembers.length === 0 ? (
                            <p className="text-ink">Add a member before transferring ownership.</p>
                        ) : (
                            <>
                                <p className="text-ink">{TRANSFER_EFFECT}</p>
                                <div>
                                    <label htmlFor="new-owner" className={label}>New owner</label>
                                    <select
                                        id="new-owner"
                                        value={transferUserId}
                                        onChange={(event) => setTransferUserId(event.target.value)}
                                        className={field}
                                    >
                                        {otherMembers.map((member) => (
                                            <option key={member.user_id} value={member.user_id}>{member.email}</option>
                                        ))}
                                    </select>
                                </div>
                            </>
                        ))}
                        {dialog.kind === 'delete' && (
                            <>
                                <p className="text-ink [overflow-wrap:anywhere]">{DELETE_EFFECT} Type {selected.name} to confirm.</p>
                                <div>
                                    <label htmlFor="confirm-team-name" className={label}>Type the team name</label>
                                    <input
                                        id="confirm-team-name"
                                        value={confirmName}
                                        onChange={(event) => setConfirmName(event.target.value)}
                                        className={field}
                                        autoComplete="off"
                                    />
                                </div>
                            </>
                        )}
                        <div className="flex flex-wrap justify-end gap-2">
                            <button type="button" className={quietButton} onClick={closeDialog}>Cancel</button>
                            {(dialog.kind !== 'transfer' || otherMembers.length > 0) && (
                                <button
                                    type="submit"
                                    className={dangerButton}
                                    disabled={dialogBusy
                                        || (dialog.kind === 'transfer' && transferUserId === '')
                                        || (dialog.kind === 'delete' && confirmName !== selected.name)}
                                >
                                    {DIALOG_TITLES[dialog.kind]}
                                </button>
                            )}
                        </div>
                    </form>
                </DialogFrame>
            )}
        </div>
    );
}
