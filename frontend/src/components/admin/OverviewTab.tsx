import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
    Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer,
    Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { pluralize } from '../../utils/plural';
import { mainButton, wordLink } from './lib';
import type { ActivityDay, AdminStats, BackupSchedule, BackupState } from './types';

// How many backups are listed before the rest are summed up.
const BACKUPS_SHOWN = 10;
const HOUR = 3_600_000;

function describeSchedule(schedule: BackupSchedule | null) {
    if (!schedule) return 'Automatic backups are off';
    const every = schedule.interval_hours === 1 ? 'hour' : `${schedule.interval_hours} h`;
    return `Automatic: every ${every}, keeping ${schedule.keep}`;
}

/** When a backup was taken, read from its name (UTC). Null for a name in another form. */
function backupTime(name: string): Date | null {
    const m = /(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/.exec(name);
    if (!m) return null;
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    return new Date(Date.UTC(y, mo - 1, d, h, mi, s));
}

function age(hours: number) {
    const whole = Math.max(1, Math.floor(hours));
    return whole >= 48 ? `${Math.floor(whole / 24)} days` : `${whole} ${pluralize(whole, 'hour')}`;
}

/** A sentence when the backups need a look, or null. A backup is late at twice its interval. */
function backupWarning(state: BackupState, now: number): string | null {
    if (state.status === 'unconfigured') return 'This instance takes no backups: no storage is set up for them.';
    if (state.status === 'error') return 'The backups could not be checked.';
    if (state.status !== 'ready') return null;
    if (state.backups.length === 0) return 'No backup has been taken yet.';
    const newest = backupTime(state.backups[0]);
    if (!newest) return null;
    const hours = (now - newest.getTime()) / HOUR;
    if (state.schedule && hours > state.schedule.interval_hours * 2) {
        return `The newest backup is ${age(hours)} old, though one is due every ${state.schedule.interval_hours} h.`;
    }
    if (!state.schedule && hours > 24 * 7) {
        return `The newest backup is ${age(hours)} old and automatic backups are off.`;
    }
    return null;
}

interface OverviewTabProps {
    stats: AdminStats;
    activity: ActivityDay[];
    backupState: BackupState;
    onCreateBackup: () => Promise<void>;
}

export default function OverviewTab({ stats, activity, backupState, onCreateBackup }: OverviewTabProps) {
    const [creating, setCreating] = useState(false);
    // Read once per mount: the age of a backup does not need to tick.
    const [now] = useState(() => Date.now());
    const warning = backupWarning(backupState, now);
    const collisions = stats.email_case_collisions;
    const quiet = stats.open_reports === 0 && stats.suspicious_links_count === 0 && collisions === 0 && !warning;
    const sum = (key: 'clicks' | 'new_links' | 'new_users') => activity.reduce((total, day) => total + day[key], 0);

    const createBackup = async () => {
        setCreating(true);
        await onCreateBackup();
        setCreating(false);
    };

    return (
        <div className="space-y-10">
            <section aria-labelledby="attention-title">
                <h2 id="attention-title" className="text-2xl lg:text-3xl">Needs attention</h2>
                {quiet ? (
                    <p className="mt-2 text-lg text-muted">Nothing at the moment.</p>
                ) : (
                    <ul className="mt-2 divide-y divide-line border-y border-line text-lg">
                        {stats.open_reports > 0 && (
                            <li className="py-2">
                                <Link to="?tab=reports" className={`${wordLink} inline-flex min-h-11 items-center`}>
                                    {stats.open_reports.toLocaleString()} {pluralize(stats.open_reports, 'report waits', 'reports wait')} for a decision
                                </Link>
                                <p className="text-base text-muted">Visitors reported these links as harmful.</p>
                            </li>
                        )}
                        {stats.suspicious_links_count > 0 && (
                            <li className="py-2">
                                <Link to="?tab=links&status=live&suspicious=1" className={`${wordLink} inline-flex min-h-11 items-center`}>
                                    {stats.suspicious_links_count.toLocaleString()} suspicious {pluralize(stats.suspicious_links_count, 'link is', 'links are')} live
                                </Link>
                                <p className="text-base text-muted">They point at program files or bare IP addresses. Look at each and take down what is harmful.</p>
                            </li>
                        )}
                        {collisions > 0 && (
                            <li className="py-2">
                                <p role="status" className="font-semibold text-ink">
                                    {collisions.toLocaleString()} email {pluralize(collisions, 'address is', 'addresses are')} registered to more than one account, in spellings that differ only by letter case or domain encoding
                                </p>
                                <p className="text-base text-muted">
                                    Search <Link to="?tab=users" className={wordLink}>Users</Link> for the address and resolve the duplicates. Until then, sign-in uses the account whose spelling matches exactly, otherwise the oldest.
                                </p>
                            </li>
                        )}
                        {warning && (
                            <li className="py-2">
                                <a href="#backups-title" className={`${wordLink} inline-flex min-h-11 items-center`}>{warning}</a>
                            </li>
                        )}
                    </ul>
                )}
            </section>

            <section aria-labelledby="numbers-title">
                <h2 id="numbers-title" className="text-2xl lg:text-3xl">Numbers</h2>
                <dl className="mt-2 grid grid-cols-2 gap-x-6 border-t border-line md:grid-cols-3 lg:grid-cols-5">
                    <Figure label="Accounts" value={stats.total_users} note={`${stats.users_today.toLocaleString()} new in 24 hours · counts deleted ones`} />
                    <Figure label="Can sign in" value={stats.active_users} note={`${stats.verified_users.toLocaleString()} verified · ${stats.admin_users.toLocaleString()} ${pluralize(stats.admin_users, 'admin')}`} />
                    <Figure label="Disabled accounts" value={stats.disabled_users_count} to="?tab=users&status=disabled" />
                    <Figure label="Organizations" value={stats.total_orgs} to="?tab=orgs" />
                    <Figure label="Clicks" value={stats.total_clicks} note={`${stats.clicks_today.toLocaleString()} in 24 hours`} />
                    <Figure label="Links" value={stats.total_links} note={`${stats.links_today.toLocaleString()} new in 24 hours · counts deleted ones`} />
                    <Figure label="Links not deleted" value={stats.active_links} to="?tab=links&status=live" />
                    <Figure label="Blocked URLs" value={stats.blocked_links_count} to="?tab=blocked" />
                    <Figure label="Blocked domains" value={stats.blocked_domains_count} to="?tab=blocked" />
                    <Figure label="Blocked email domains" value={stats.blocked_email_domains_count} to="?tab=blocked" />
                </dl>
            </section>

            <section aria-labelledby="activity-title">
                <h2 id="activity-title" className="text-2xl lg:text-3xl">Last 30 days</h2>
                {activity.length > 0 ? (
                    <>
                        <p className="mt-1 text-muted">
                            {sum('clicks').toLocaleString()} {pluralize(sum('clicks'), 'click')}, {sum('new_links').toLocaleString()} new {pluralize(sum('new_links'), 'link')}, {sum('new_users').toLocaleString()} new {pluralize(sum('new_users'), 'account')}.
                        </p>
                        <div className="mt-3 h-64" role="img" aria-label="Clicks, new links and new accounts per day">
                            <ResponsiveContainer width="100%" height="100%">
                                <ComposedChart data={activity} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                                    <CartesianGrid vertical={false} stroke="#e3e5ee" />
                                    <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#4f5672' }} tickFormatter={(v: string) => v.slice(5)} minTickGap={24} />
                                    <YAxis yAxisId="clicks" width={44} tick={{ fontSize: 12, fill: '#4f5672' }} allowDecimals={false} />
                                    <YAxis yAxisId="counts" width={32} orientation="right" tick={{ fontSize: 12, fill: '#4f5672' }} allowDecimals={false} />
                                    <ChartTooltip />
                                    <Legend />
                                    <Area yAxisId="clicks" type="linear" dataKey="clicks" name="Clicks (left scale)" stroke="#2f37d8" strokeWidth={2} fill="#2f37d8" fillOpacity={0.1} />
                                    <Line yAxisId="counts" type="linear" dataKey="new_links" name="New links (right scale)" stroke="#161a33" strokeWidth={2} dot={false} />
                                    <Line yAxisId="counts" type="linear" dataKey="new_users" name="New accounts (right scale)" stroke="#161a33" strokeWidth={2} strokeDasharray="4 4" dot={false} />
                                </ComposedChart>
                            </ResponsiveContainer>
                        </div>
                    </>
                ) : (
                    <p className="mt-1 text-muted">No activity yet.</p>
                )}
            </section>

            <section aria-labelledby="backups-title">
                <h2 id="backups-title" className="scroll-mt-24 text-2xl lg:text-3xl">Backups</h2>
                {backupState.status === 'ready' && (
                    <>
                        <p className="mt-1 text-ink">{describeSchedule(backupState.schedule)}</p>
                        {backupState.schedule && (
                            <p className="text-muted">Only automatic backups are deleted to stay within that number; backups you take by hand are kept.</p>
                        )}
                    </>
                )}
                {backupState.status === 'unconfigured' && (
                    <p className="mt-1 text-ink">Backup storage is not configured. Set the BACKUP_S3_* variables to enable backups.</p>
                )}
                {backupState.status === 'error' && <p className="mt-1 font-medium text-danger">Could not load the backup list.</p>}
                <button type="button" onClick={createBackup} disabled={backupState.status === 'unconfigured' || creating} className={`${mainButton} mt-3`}>
                    {creating ? 'Creating the backup…' : 'Create backup now'}
                </button>
                {backupState.status === 'ready' && (backupState.backups.length > 0 ? (
                    <>
                        <ul className="mt-4 divide-y divide-line border-y border-line">
                            {backupState.backups.slice(0, BACKUPS_SHOWN).map((name) => {
                                const taken = backupTime(name);
                                return (
                                    <li key={name} className="flex flex-wrap items-baseline gap-x-4 py-2">
                                        {taken && <span className="font-semibold text-ink">{taken.toLocaleString()}</span>}
                                        <span className="font-mono text-sm text-muted [overflow-wrap:anywhere]">{name}</span>
                                        {backupState.automatic.includes(name) && <span className="text-muted">automatic</span>}
                                    </li>
                                );
                            })}
                        </ul>
                        {backupState.backups.length > BACKUPS_SHOWN && (
                            <p className="mt-2 text-muted">and {backupState.backups.length - BACKUPS_SHOWN} older</p>
                        )}
                    </>
                ) : (
                    <p className="mt-3 text-muted">No backups yet.</p>
                ))}
            </section>
        </div>
    );
}

/** One number with its name. The name leads to the list behind it where there is one. */
function Figure({ label, value, note, to }: { label: string; value: number; note?: ReactNode; to?: string }) {
    return (
        <div className="flex flex-col-reverse justify-end border-b border-line py-3">
            <dt className="text-ink">
                {to ? <Link to={to} className="inline-flex min-h-11 items-center underline underline-offset-4 decoration-1 hover:decoration-2">{label}</Link> : label}
                {note && <span className="block text-sm text-muted">{note}</span>}
            </dt>
            <dd className="font-display text-3xl font-extrabold tabular-nums text-ink [font-stretch:88%]">{value.toLocaleString()}</dd>
        </div>
    );
}
