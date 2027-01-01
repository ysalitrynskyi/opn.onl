import { Link } from 'react-router-dom';
import { Ban, Check, Link2, MailCheck, MailWarning, RotateCcw, Shield, ShieldOff, Trash2 } from 'lucide-react';
import { API_ENDPOINTS, authFetch } from '../../config/api';
import RowMenu, { type RowMenuItem } from '../dashboard/RowMenu';
import { pluralize } from '../../utils/plural';
import { fieldClass, formatDate, listClass, pageOf, PER_PAGE, plainButton, rowClass, usePagedList, wordLink } from './lib';
import { ListHead, NotLoaded, Pager, SearchField, States } from './parts';
import type { AdminTools, AdminUser, StateWord } from './types';

const STATUSES = ['all', 'active', 'deleted', 'disabled', 'admins', 'unverified'];

function userStates(user: AdminUser): StateWord[] {
    const states: StateWord[] = [];
    if (user.deleted_at) {
        states.push({ text: 'Deleted', icon: <Trash2 aria-hidden="true" />, bad: true });
    } else if (user.disabled_at) {
        states.push({ text: 'Disabled', icon: <Ban aria-hidden="true" />, bad: true });
    } else if (user.email_verified) {
        states.push({ text: 'Verified', icon: <Check aria-hidden="true" /> });
    } else {
        states.push({ text: 'Unverified', icon: <MailWarning aria-hidden="true" /> });
    }
    if (user.is_admin) states.push({ text: 'Admin', icon: <Shield aria-hidden="true" /> });
    return states;
}

export default function UsersTab({ tools }: { tools: AdminTools }) {
    const { params, setParams, run, confirm } = tools;
    const status = STATUSES.find((name) => name === params.get('status')) ?? 'all';
    const search = (params.get('q') ?? '').trim();
    const query = new URLSearchParams({ page: String(pageOf(params)), per_page: String(PER_PAGE) });
    if (search) query.set('search', search);
    if (status !== 'all') query.set('status', status);
    const list = usePagedList<AdminUser>(`${API_ENDPOINTS.adminUsers}?${query}`, 'users', 'Failed to load users', tools);

    const post = (url: string, done: Parameters<AdminTools['run']>[1]) => run(() => authFetch(url, { method: 'POST' }), done, list.load);

    // An account can come back still disabled; only the server's answer says so.
    const restored = (data: Record<string, unknown>) => (typeof data.message === 'string' && data.message) || 'User restored';

    const remove = (user: AdminUser) => confirm({
        title: `Delete ${user.email}?`,
        lines: [
            'They are signed out and cannot sign in. Their links stop working until restored, and so do the links of organizations where they are the only member.',
            'Their API keys and passkeys are removed for good, and the visitor details kept with the clicks on their own links are erased. Restoring the account does not bring these back.',
            'The account can be restored until it is permanently removed. The row shows that date once it is deleted.',
        ],
        action: 'Delete user',
        onConfirm: () => run(() => authFetch(API_ENDPOINTS.adminUser(user.id), { method: 'DELETE' }), 'User deleted', list.load),
    });

    const makeAdmin = (user: AdminUser) => confirm({
        title: `Make ${user.email} an admin?`,
        lines: [
            'They will see this page and can delete or restore any user and link, block domains, and make or remove admins.',
            'They are signed out once and have to sign in again.',
        ],
        action: 'Make admin',
        onConfirm: () => post(API_ENDPOINTS.adminUserMakeAdmin(user.id), 'User is now admin'),
    });

    const removeAdmin = (user: AdminUser) => confirm({
        title: `Remove admin rights from ${user.email}?`,
        lines: ['They lose this page. Their account, links and organizations stay as they are.'],
        action: 'Remove admin',
        onConfirm: () => post(API_ENDPOINTS.adminUserRemoveAdmin(user.id), 'Admin status removed'),
    });

    const menu = (user: AdminUser): RowMenuItem[] => [
        { text: 'Show links', label: `Show links of ${user.email}`, icon: <Link2 aria-hidden="true" />, onSelect: () => tools.setParams({ tab: 'links', user: String(user.id), q: null, status: null, page: null }) },
        ...(user.email_verified ? [] : [{
            text: 'Mark email as verified',
            label: `Verify email of ${user.email}`,
            icon: <MailCheck aria-hidden="true" />,
            onSelect: () => post(API_ENDPOINTS.adminUserVerifyEmail(user.id), 'Email verified'),
        }]),
        user.is_admin
            ? { text: 'Remove admin', label: `Remove admin ${user.email}`, icon: <ShieldOff aria-hidden="true" />, onSelect: () => removeAdmin(user) }
            : { text: 'Make admin', label: `Make admin ${user.email}`, icon: <Shield aria-hidden="true" />, onSelect: () => makeAdmin(user) },
        { text: 'Delete', label: `Delete user ${user.email}`, icon: <Trash2 aria-hidden="true" />, onSelect: () => remove(user), danger: true },
    ];

    return (
        <div>
            <ListHead list={list} noun="user" />
            <div className="mt-3 flex flex-wrap gap-2 sm:gap-3">
                <SearchField label="Search users" placeholder="Search email, name or bio username" tools={tools} />
                <select
                    aria-label="Filter users"
                    value={status}
                    onChange={(e) => setParams({ status: e.target.value === 'all' ? null : e.target.value, page: null })}
                    className={fieldClass}
                >
                    <option value="all">All users</option>
                    <option value="active">Can sign in</option>
                    <option value="deleted">Deleted</option>
                    <option value="disabled">Disabled</option>
                    <option value="admins">Admins</option>
                    <option value="unverified">Unverified</option>
                </select>
            </div>

            {!list.loaded ? (
                <NotLoaded failed={list.failed} retry={list.load} />
            ) : list.rows.length === 0 ? (
                <p className="py-8 text-lg text-muted">No users match this filter.</p>
            ) : (
                <ul className={`mt-4 ${listClass}`}>
                    {list.rows.map((user) => (
                        <li key={user.id} className={rowClass}>
                            <div className="min-w-0 [grid-area:main]">
                                <p className={`flex min-h-11 items-center text-lg font-bold [overflow-wrap:anywhere] ${user.deleted_at ? 'text-muted line-through' : 'text-ink'}`}>{user.email}</p>
                                <p className="flex flex-wrap gap-x-4 text-[0.95rem] text-muted">
                                    {user.display_name && <span>{user.display_name}</span>}
                                    {user.bio_username && <span>@{user.bio_username}{user.bio_enabled ? '' : ' (bio off)'}</span>}
                                    <span>joined {formatDate(user.created_at)}</span>
                                    <span>id {user.id}</span>
                                </p>
                            </div>
                            <div className="[grid-area:state]">
                                <States states={userStates(user)} />
                                {user.deleted_at && user.purge_at && (
                                    <p className="text-[0.95rem] text-muted">Permanently removed on {formatDate(user.purge_at)}</p>
                                )}
                                {!user.deleted_at && user.disabled_at && user.disabled_reason && (
                                    <p className="text-[0.95rem] text-muted">{user.disabled_reason}</p>
                                )}
                            </div>
                            <ul className="flex flex-wrap gap-x-4 text-[0.95rem] text-muted [grid-area:nums] items-center lg:block">
                                <li>
                                    <Link to={`?tab=links&user=${user.id}`} className={`${wordLink} inline-flex min-h-11 items-center`} aria-label={`${user.links_count} ${pluralize(user.links_count, 'link')} of ${user.email}`}>
                                        {user.links_count.toLocaleString()} {pluralize(user.links_count, 'link')}
                                    </Link>
                                </li>
                                <li><span>{user.total_clicks.toLocaleString()}</span> {pluralize(user.total_clicks, 'click')}</li>
                                <li>{user.api_keys_count} {pluralize(user.api_keys_count, 'API key')} · {user.passkeys_count} {pluralize(user.passkeys_count, 'passkey')}</li>
                                {user.orgs_owned > 0 && <li>owns {user.orgs_owned} {pluralize(user.orgs_owned, 'organization')}</li>}
                            </ul>
                            <div className="flex items-start justify-end gap-1 [grid-area:act]">
                                {user.deleted_at ? (
                                    <button type="button" onClick={() => post(API_ENDPOINTS.adminUserRestore(user.id), restored)} aria-label={`Restore ${user.email}`} className={plainButton}>
                                        <RotateCcw className="h-5 w-5" aria-hidden="true" />
                                        Restore
                                    </button>
                                ) : (
                                    <>
                                        {user.disabled_at && (
                                            <button type="button" onClick={() => post(API_ENDPOINTS.adminUserEnable(user.id), 'User enabled')} aria-label={`Enable ${user.email}`} className={plainButton}>
                                                Enable
                                            </button>
                                        )}
                                        <RowMenu label={`More for ${user.email}`} items={menu(user)} />
                                    </>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            <Pager page={list.page} pages={list.pages} tools={tools} />
        </div>
    );
}
