import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, Download, RefreshCw } from 'lucide-react';
import { API_ENDPOINTS, authFetch, failureMessage, shortLinkHost } from '../config/api';
import SEO from '../components/SEO';
import Breakdown, { type BreakdownRow } from '../components/analytics/Breakdown';
import Change from '../components/analytics/Change';
import DayChart from '../components/analytics/DayChart';
import Headline from '../components/analytics/Headline';
import { field, iconButton, quietButton, textButton } from '../components/dashboard/controls';
import Facts from '../components/dashboard/Facts';
import logger from '../utils/logger';
import {
    analyticsCsvFilename,
    BREAKDOWN_ROW_LIMIT,
    buildLinkAnalyticsCsv,
    cityBreakdownLabel,
    destinationRows,
} from '../utils/analyticsCsv';
import { formatDayBucketLabel, sumClicksInUtcWindow } from '../utils/dayBuckets';
import { safeLocalStorage } from '../utils/storage';

interface DayStats {
    date: string;
    count: number;
}

interface CountryStats {
    country: string;
    count: number;
    percentage: number;
}

interface CityStats {
    city: string;
    country: string | null;
    count: number;
    percentage: number;
}

interface DeviceStats {
    device: string;
    count: number;
    percentage: number;
}

interface BrowserStats {
    browser: string;
    count: number;
    percentage: number;
}

interface OsStats {
    os: string;
    count: number;
    percentage: number;
}

interface RefererStats {
    referer: string;
    count: number;
    percentage: number;
}

interface DestinationStats {
    destination: string;
    clicks: number;
}

interface RecentClick {
    id: number;
    timestamp: string;
    country: string | null;
    city: string | null;
    device: string | null;
    browser: string | null;
    os: string | null;
    referer: string | null;
}

interface LinkStats {
    link_id: number;
    code: string;
    original_url: string;
    total_clicks: number;
    /** True when the period held more clicks than the server analyses; everything but `total_clicks` then covers only the most recent ones. */
    truncated: boolean;
    unique_visitors: number;
    clicks_by_day: DayStats[];
    clicks_by_country: CountryStats[];
    clicks_by_city: CityStats[];
    clicks_by_device: DeviceStats[];
    clicks_by_browser: BrowserStats[];
    clicks_by_os: OsStats[];
    clicks_by_referer: RefererStats[];
    /** Clicks per URL they were redirected to. Missing from a backend that predates it. */
    clicks_by_destination?: DestinationStats[];
    recent_clicks: RecentClick[];
}

const RANGES = [
    { days: 7, name: 'Last 7 days' },
    { days: 30, name: 'Last 30 days' },
    { days: 90, name: 'Last 90 days' },
    { days: 365, name: 'Last year' },
];

/** The server looks back at most this many days, so a year has no year before it. */
const MAX_DAYS = 366;

function ranked<T>(data: T[], label: (row: T) => string | null, count: (row: T) => number): BreakdownRow[] {
    const total = data.reduce((sum, row) => sum + count(row), 0);
    return data
        .map(row => ({
            label: label(row) ?? 'Unknown',
            count: count(row),
            share: total > 0 ? (count(row) / total) * 100 : 0,
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, BREAKDOWN_ROW_LIMIT);
}

function BackLink() {
    return (
        <Link to="/dashboard" className={`${textButton} -ml-1`}>
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            Back to Dashboard
        </Link>
    );
}

export default function Analytics() {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [stats, setStats] = useState<LinkStats | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [days, setDays] = useState(30);
    /** Clicks in the same number of days before the period on screen; null while unknown. */
    const [previous, setPrevious] = useState<number | null>(null);
    const requestGen = useRef(0);
    const loadedId = useRef<string | undefined>(undefined);

    const fetchStats = useCallback(async () => {
        const gen = ++requestGen.current;
        if (loadedId.current !== id) {
            loadedId.current = id;
            setStats(null);
        }
        setError('');
        setPrevious(null);
        setLoading(true);

        let total: number | null = null;
        try {
            const res = await authFetch(`${API_ENDPOINTS.linkStats(Number(id))}?days=${days}`);
            if (gen !== requestGen.current) return;

            if (res.ok) {
                const data = await res.json();
                if (gen !== requestGen.current) return;
                setStats(data);
                total = data.total_clicks;
            } else if (res.status === 403) {
                // A link that does not exist is refused like one the user may
                // not read, so ids cannot be probed.
                setError("This link doesn't exist or you don't have access to it.");
            } else if (res.status === 404) {
                setError('Link not found.');
            } else {
                setError('Failed to load analytics.');
            }
        } catch (error) {
            if (gen !== requestGen.current) return;
            logger.error('Failed to fetch stats', error);
            setError(failureMessage(error, 'Network error. Please try again.'));
        } finally {
            if (gen === requestGen.current) {
                setLoading(false);
            }
        }

        // `total_clicks` counts every click of its period, so twice the days
        // less this period is the period before. Only the comparison line
        // waits for it, and it stays away when this fails.
        if (total === null || gen !== requestGen.current || days * 2 > MAX_DAYS) return;
        try {
            const res = await authFetch(`${API_ENDPOINTS.linkStats(Number(id))}?days=${days * 2}`);
            if (!res.ok) return;
            const both = (await res.json()).total_clicks;
            if (gen === requestGen.current) setPrevious(Math.max(0, both - total));
        } catch (error) {
            logger.error('Failed to fetch the earlier period', error);
        }
    }, [id, days]);

    useEffect(() => {
        const token = safeLocalStorage.getItem('token');
        if (!token) {
            navigate('/login');
            return;
        }
        fetchStats();
    }, [navigate, fetchStats]);

    if (loading && !stats) {
        return (
            <div className="page-frame animate-pulse py-6 lg:py-10" role="status" aria-label="Loading analytics">
                <div className="h-9 w-64 max-w-full rounded bg-line2/70" />
                <div className="mt-10 h-16 w-40 rounded bg-line2/70" />
                <div className="mt-10 h-56 border-b border-line2 bg-line/60" />
            </div>
        );
    }

    if (error) {
        return (
            <div className="page-frame py-6 lg:py-10">
                <SEO title="Analytics" noIndex />
                <BackLink />
                <p role="alert" className="mt-4 text-lg font-semibold text-danger">{error}</p>
            </div>
        );
    }

    if (!stats) return null;

    // Calculate today and this week clicks
    const today = new Date().toISOString().split('T')[0];
    const todayClicks = stats.clicks_by_day.find(d => d.date === today)?.count || 0;
    const weekClicks = sumClicksInUtcWindow(stats.clicks_by_day, 7);

    // The day buckets are built from the same clicks as the breakdowns, so
    // together they add up to the size of the sample behind them.
    const sampledClicks = stats.clicks_by_day.reduce((sum, d) => sum + d.count, 0);

    // Shown only when routing rules sent clicks to more than one URL.
    const destinations = destinationRows(stats);

    const downloadCsv = () => {
        const csv = buildLinkAnalyticsCsv(stats);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = analyticsCsvFilename(stats.code, days);
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    };

    const range = RANGES.find(r => r.days === days) ?? RANGES[1];

    return (
        <div className="page-frame py-6 lg:py-10">
            <SEO title={`Analytics — /${stats.code}`} noIndex />
            <BackLink />
            <h1 className="mt-1 text-2xl leading-tight [overflow-wrap:anywhere] sm:text-3xl lg:text-[2.75rem]">
                <span className="text-muted">{shortLinkHost()}/</span><span>{stats.code}</span>
            </h1>
            <p className="mt-1 text-muted [overflow-wrap:anywhere]">{stats.original_url}</p>

            <div className="mt-5 flex flex-wrap items-center gap-2">
                <select
                    value={days}
                    onChange={(e) => {
                        setDays(Number(e.target.value));
                        // The previous stats stay on screen until the new
                        // response. Mark loading in this same update so
                        // Download CSV cannot save them under the new range.
                        setLoading(true);
                    }}
                    aria-label="Time range"
                    className={`${field} !w-auto font-semibold`}
                >
                    {RANGES.map(r => <option key={r.days} value={r.days}>{r.name}</option>)}
                </select>
                <button type="button" onClick={downloadCsv} disabled={loading} className={quietButton}>
                    <Download className="h-5 w-5" aria-hidden="true" />
                    <span><span className="max-sm:sr-only">Download </span>CSV</span>
                </button>
                <button type="button" onClick={fetchStats} className={iconButton} title="Refresh" aria-label="Refresh">
                    <RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
            </div>

            {/* Until the chosen period arrives these are the figures of the one before it. */}
            <div aria-busy={loading} className={loading ? 'opacity-50' : undefined}>
                {stats.total_clicks === 0 ? (
                    <div className="mt-10">
                        <h2 className="text-3xl">No clicks in the {range.name.toLowerCase()}</h2>
                        {previous !== null && <Change recent={0} previous={previous} period={`the ${days} days before`} />}
                        <p className="mt-2 text-muted">Share your link to start seeing analytics.</p>
                    </div>
                ) : (
                    <>
                        <div className="mt-10 grid gap-x-16 gap-y-8 lg:grid-cols-2">
                            <div>
                                <Headline count={stats.total_clicks} period={`the ${range.name.toLowerCase()}`} />
                                {previous !== null && <Change recent={stats.total_clicks} previous={previous} period={`the ${days} days before`} />}
                            </div>
                            <Facts
                                rows={[
                                    ['Unique visitors', stats.unique_visitors, stats.truncated ? `Among the most recent ${sampledClicks.toLocaleString()} clicks` : undefined],
                                    ['Today', todayClicks, 'UTC day'],
                                    ['Last 7 days', weekClicks],
                                ]}
                            />
                        </div>

                        {stats.truncated && (
                            <div role="status" className="mt-8 max-w-prose text-ink">
                                <p className="font-semibold">Based on the most recent {sampledClicks.toLocaleString()} clicks</p>
                                <p className="mt-1">
                                    This period has {stats.total_clicks.toLocaleString()} clicks in all, and the big number counts
                                    every one. Unique visitors, the chart and the lists below use only the most recent.
                                </p>
                            </div>
                        )}

                        {stats.clicks_by_day.length > 0 && (
                            <section className="mt-12">
                                <h2 className="mb-1 text-2xl">Clicks over time</h2>
                                <DayChart days={stats.clicks_by_day.map(d => ({
                                    // A year starts and ends on the same day, so its days carry the year.
                                    label: formatDayBucketLabel(d.date) + (days === 365 ? `, ${d.date.slice(0, 4)}` : ''),
                                    count: d.count,
                                }))} />
                            </section>
                        )}

                        <div className="mt-12 grid items-start gap-x-16 gap-y-10 lg:grid-cols-2">
                            {destinations.length > 0 && (
                                <div className="lg:col-span-2">
                                    <Breakdown title="Destinations" of="Address" rows={ranked(destinations, r => r.destination, r => r.clicks)} />
                                </div>
                            )}
                            <Breakdown title="Top countries" of="Country" rows={ranked(stats.clicks_by_country, r => r.country, r => r.count)} />
                            {/* The same city name can exist in two countries. */}
                            <Breakdown title="Top cities" of="City" rows={ranked(stats.clicks_by_city, r => cityBreakdownLabel(r.city, r.country), r => r.count)} />
                            <Breakdown title="Top referrers" of="Site" rows={ranked(stats.clicks_by_referer, r => r.referer, r => r.count)} />
                            <Breakdown title="Devices" of="Device" rows={ranked(stats.clicks_by_device, r => r.device, r => r.count)} />
                            <Breakdown title="Browsers" of="Browser" rows={ranked(stats.clicks_by_browser, r => r.browser, r => r.count)} />
                            <Breakdown title="Operating systems" of="System" rows={ranked(stats.clicks_by_os, r => r.os, r => r.count)} />
                        </div>

                        {stats.recent_clicks.length > 0 && <RecentClicks clicks={stats.recent_clicks.slice(0, 20)} />}
                    </>
                )}
            </div>
        </div>
    );
}

/** A table that becomes two short lines a click on a phone. The roles are
 *  spelled out because a changed `display` takes them from the elements. */
function RecentClicks({ clicks }: { clicks: RecentClick[] }) {
    const column = 'pb-2 pr-4 text-left font-semibold';
    const cell = 'md:table-cell md:py-3 md:pr-4 md:align-top [overflow-wrap:anywhere]';
    return (
        <section className="mt-12">
            <h2 id="recent-clicks" className="mb-3 text-2xl">Recent clicks</h2>
            <table role="table" aria-labelledby="recent-clicks" className="block w-full border-t border-ink md:table">
                <thead role="rowgroup" className="sr-only md:not-sr-only md:table-header-group">
                    <tr role="row" className="md:border-b md:border-line2">
                        {['Time', 'Location', 'Device', 'Browser', 'Referrer'].map(name => (
                            <th key={name} role="columnheader" scope="col" className={`${column} md:pt-3`}>{name}</th>
                        ))}
                    </tr>
                </thead>
                <tbody role="rowgroup" className="block md:table-row-group">
                    {clicks.map(click => (
                        <tr key={click.id} role="row" className="flex flex-wrap gap-x-3 border-b border-line2 py-3 md:table-row md:py-0">
                            <td role="cell" className={`${cell} w-full text-muted md:w-auto md:whitespace-nowrap`}>
                                {new Date(click.timestamp).toLocaleString()}
                            </td>
                            <td role="cell" className={`${cell} font-semibold text-ink`}>
                                {click.city && click.country ? `${click.city}, ${click.country}` : click.country || 'Unknown'}
                            </td>
                            <td role="cell" className={`${cell} text-ink`}>{click.device || 'Unknown'}</td>
                            <td role="cell" className={`${cell} text-ink`}>
                                {click.browser ? `${click.browser}${click.os ? ` / ${click.os}` : ''}` : 'Unknown'}
                            </td>
                            <td role="cell" className={`${cell} text-muted`}>{click.referer || 'Direct'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </section>
    );
}
