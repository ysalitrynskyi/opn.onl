import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { TriangleAlert } from 'lucide-react';
import { API_ENDPOINTS, authFetch, failureMessage } from '../config/api';
import type { DashboardStats } from '../config/api';
import SEO from '../components/SEO';
import Breakdown from '../components/analytics/Breakdown';
import Change from '../components/analytics/Change';
import DayChart from '../components/analytics/DayChart';
import Headline from '../components/analytics/Headline';
import { mainButton, quietButton } from '../components/dashboard/controls';
import Facts from '../components/dashboard/Facts';
import logger from '../utils/logger';
import { formatDayBucketLabel, zeroFillUtcDays } from '../utils/dayBuckets';
import { pluralize } from '../utils/plural';
import { safeLocalStorage } from '../utils/storage';

export default function Overview() {
    const navigate = useNavigate();
    const [stats, setStats] = useState<DashboardStats | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const requestGen = useRef(0);

    const fetchStats = useCallback(async () => {
        const gen = ++requestGen.current;
        setError('');
        setLoading(true);

        try {
            const res = await authFetch(API_ENDPOINTS.dashboardStats);
            if (gen !== requestGen.current) return;

            if (res.ok) {
                const data = await res.json();
                if (gen !== requestGen.current) return;
                setStats(data);
            } else {
                setError('Failed to load overview.');
            }
        } catch (err) {
            if (gen !== requestGen.current) return;
            logger.error('Failed to fetch overview', err);
            setError(failureMessage(err, 'Network error. Please try again.'));
        } finally {
            if (gen === requestGen.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        const token = safeLocalStorage.getItem('token');
        if (!token) {
            navigate('/login');
            return;
        }
        fetchStats();
    }, [navigate, fetchStats]);

    // The handler already returns one UTC day per row in its window. Fill
    // only the gaps inside that series; the browser clock must not add or
    // drop days. "Today" on the tiles is the server's UTC day.
    const series = stats ? zeroFillUtcDays(stats.clicks_by_day) : [];
    // `clicks_this_week` is the last 7 × 24 hours, so it reaches into the 8th
    // day from the end. The 7 whole days before that one are the week to
    // compare with; the line names them.
    const weekBefore = series.length >= 15 ? series.slice(-15, -8) : [];
    const closed = stats ? stats.total_links - stats.active_links : 0;

    return (
        <div className="page-frame py-6 lg:py-10">
            <SEO title="Overview" noIndex />
            {loading && !stats ? (
                <div className="animate-pulse" role="status" aria-label="Loading overview">
                    <div className="h-9 w-48 rounded bg-line2/70" />
                    <div className="mt-10 h-16 w-40 rounded bg-line2/70" />
                    <div className="mt-10 h-56 border-b border-line2 bg-line/60" />
                </div>
            ) : error ? (
                <div role="alert">
                    <p className="text-lg font-semibold text-danger">{error}</p>
                    <button type="button" onClick={fetchStats} className={`${quietButton} mt-4`}>Retry</button>
                </div>
            ) : stats ? (
                <>
                    <h1 className="text-3xl leading-tight lg:text-[2.75rem]">Overview</h1>

                    {stats.total_links === 0 && stats.total_clicks === 0 ? (
                        <div className="mt-8">
                            <h2 className="text-2xl">No links yet</h2>
                            <p className="mt-2 text-muted">Create a short link and its clicks will show up here.</p>
                            <Link to="/dashboard" className={`${mainButton} mt-5`}>Go to Dashboard</Link>
                        </div>
                    ) : (
                        <>
                            <div className="mt-8 grid gap-x-16 gap-y-8 lg:grid-cols-2">
                                <div>
                                    <Headline count={stats.clicks_this_week} period="the last 7 days" />
                                    {weekBefore.length > 0 && (
                                        <Change
                                            recent={stats.clicks_this_week}
                                            previous={weekBefore.reduce((sum, day) => sum + day.count, 0)}
                                            period={`the week of ${formatDayBucketLabel(weekBefore[0].date)} to ${formatDayBucketLabel(weekBefore[6].date)}`}
                                        />
                                    )}
                                    {closed > 0 && (
                                        <p className="mt-6 flex max-w-prose items-start gap-2 text-ink">
                                            <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                                            <span>
                                                {closed.toLocaleString()} of your {stats.total_links.toLocaleString()} {pluralize(stats.total_links, 'link')}{' '}
                                                {pluralize(closed, 'does', 'do')} not open right now: expired, used up or not started yet.{' '}
                                                <Link to="/dashboard" className="font-semibold underline underline-offset-4 hover:text-primary-600">See your links</Link>
                                            </span>
                                        </p>
                                    )}
                                </div>
                                <Facts
                                    rows={[
                                        ['Today', stats.clicks_today, 'UTC day'],
                                        ['Clicks in 30 days', stats.clicks_this_month],
                                        ['Total clicks', stats.total_clicks],
                                        ['Total links', stats.total_links],
                                        ['Active links', stats.active_links],
                                    ]}
                                />
                            </div>

                            {series.length > 0 && (
                                <section className="mt-12">
                                    <h2 className="text-2xl">Clicks over time</h2>
                                    <p className="mb-2 text-[0.95rem] text-muted">Last 30 days</p>
                                    <DayChart days={series.map(day => ({ label: formatDayBucketLabel(day.date), count: day.count }))} />
                                </section>
                            )}

                            {stats.top_links.length > 0 && (
                                <section className="mt-12">
                                    <h2 className="text-2xl">Top links</h2>
                                    <p className="text-[0.95rem] text-muted">All-time</p>
                                    <ul className="mt-2 divide-y divide-line2 border-y border-line2 border-t-ink">
                                        {stats.top_links.map(link => (
                                            <li key={link.id}>
                                                <Link
                                                    to={`/analytics/${link.id}`}
                                                    className="flex items-center justify-between gap-4 py-3 hover:bg-primary-50"
                                                >
                                                    <span className="min-w-0">
                                                        <span className="block font-semibold text-ink [overflow-wrap:anywhere]">{link.code}</span>
                                                        <span className="block truncate text-[0.95rem] text-muted">{link.original_url}</span>
                                                    </span>
                                                    <span className="shrink-0 font-semibold tabular-nums text-ink">
                                                        {link.click_count.toLocaleString()} {pluralize(link.click_count, 'click')}
                                                    </span>
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}

                            <div className="mt-12 grid items-start gap-x-16 gap-y-10 lg:grid-cols-2">
                                <Breakdown
                                    title="Top countries"
                                    note="Last 30 days"
                                    of="Country"
                                    rows={stats.top_countries.map(row => ({ label: row.country || 'Unknown', count: row.count, share: row.percentage }))}
                                />
                                <Breakdown
                                    title="Browsers"
                                    note="Last 30 days"
                                    of="Browser"
                                    rows={stats.top_browsers.map(row => ({ label: row.browser || 'Unknown', count: row.count, share: row.percentage }))}
                                />
                            </div>
                        </>
                    )}
                </>
            ) : null}
        </div>
    );
}
