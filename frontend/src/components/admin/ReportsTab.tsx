import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { Ban, Check, Trash2 } from 'lucide-react';
import { API_ENDPOINTS, authFetch } from '../../config/api';
import { dangerButton, fieldClass, formatDate, listClass, pageOf, PER_PAGE, plainButton, usePagedList, wordLink } from './lib';
import { ListHead, NotLoaded, Pager } from './parts';
import type { AdminReport, AdminTools } from './types';

type ReportFilter = 'open' | 'resolved' | 'dismissed';
const FILTERS: ReportFilter[] = ['open', 'resolved', 'dismissed'];

const outside = { target: '_blank', rel: 'noopener noreferrer nofollow' };

/** Somebody called this address harmful, so it is text to read first and a link second. */
function ReportedAddress({ url }: { url: string }) {
    return (
        <>
            <span className="text-ink">{url}</span>{' '}
            <a href={url} {...outside} aria-label={`Open it: ${url}`} className={wordLink}>Open it</a>
        </>
    );
}

export default function ReportsTab({ tools }: { tools: AdminTools }) {
    const { params, setParams, run, confirm } = tools;
    const status = FILTERS.find((name) => name === params.get('status')) ?? 'open';
    const query = new URLSearchParams({ status, page: String(pageOf(params)), per_page: String(PER_PAGE) });
    const list = usePagedList<AdminReport>(`${API_ENDPOINTS.adminReports}?${query}`, 'reports', 'Failed to load reports', tools);

    // setState cannot disable a button before a second click in the same
    // turn, so one flag guards Resolve, Dismiss and Block together.
    const busy = useRef(false);
    const close = (report: AdminReport, body: { status: 'resolved' | 'dismissed'; block_link?: boolean }) => {
        if (busy.current) return;
        busy.current = true;
        void run(
            () => authFetch(API_ENDPOINTS.adminReportResolve(report.id), { method: 'POST', body: JSON.stringify(body) }),
            // The server says whether the destinations were blocked as well.
            (data) => (typeof data.message === 'string' && data.message) || (body.status === 'dismissed' ? 'Report dismissed' : 'Report resolved'),
            list.load,
        ).finally(() => {
            busy.current = false;
        });
    };

    const blockAndResolve = (report: AdminReport) => {
        if (busy.current) return;
        confirm({
            title: "Block this link's destinations and resolve the report?",
            lines: [
                'The reported URL, the current fallback, and each routing rule are blocked, so the short link stops redirecting.',
                'Other links to the same addresses stop too. The blocks stay until you remove them under Blocked.',
            ],
            action: 'Block and resolve',
            onConfirm: () => close(report, { status: 'resolved', block_link: true }),
        });
    };

    return (
        <div>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
                <ListHead list={list} noun="report" />
                <label className="flex items-center gap-3 font-medium text-ink">
                    Show
                    <select
                        aria-label="Report status"
                        value={status}
                        onChange={(event) => setParams({ status: event.target.value === 'open' ? null : event.target.value, page: null })}
                        className={fieldClass}
                    >
                        <option value="open">Open</option>
                        <option value="resolved">Resolved</option>
                        <option value="dismissed">Dismissed</option>
                    </select>
                </label>
            </div>
            {status === 'open' && (
                <p className="mt-2 max-w-[62ch] text-muted">
                    Dismiss a report that is wrong. Resolve one you have dealt with yourself: neither touches the link. Block and resolve also blocks every address the link leads to, so it stops working.
                </p>
            )}

            {!list.loaded ? (
                <NotLoaded failed={list.failed} retry={list.load} />
            ) : list.rows.length === 0 ? (
                <p className="py-8 text-lg text-muted">No {status} reports</p>
            ) : (
                <ul className={`mt-4 ${listClass}`}>
                    {list.rows.map((report) => {
                        const LinkIcon = report.link_status === 'active' ? Check : report.link_status === 'blocked' ? Ban : Trash2;
                        const moved = report.current_destination_url && report.current_destination_url !== report.destination_url;
                        return (
                            <li key={report.id} className="grid gap-x-8 gap-y-3 py-5 lg:grid-cols-[minmax(0,1fr)_auto]">
                                <div className="min-w-0 space-y-1.5">
                                    <p className="flex flex-wrap items-baseline gap-x-3">
                                        <span className="font-display text-xl font-extrabold text-ink [overflow-wrap:anywhere]">{report.code}</span>
                                        <span className="font-semibold capitalize text-ink">{report.reason}</span>
                                        <span className="text-muted">{formatDate(report.created_at)}</span>
                                    </p>
                                    {report.details && <p className="max-w-[70ch] whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{report.details}</p>}
                                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[0.95rem] [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted">
                                        <dt>Reported</dt>
                                        <dd><ReportedAddress url={report.destination_url} /></dd>
                                        {moved && (
                                            <>
                                                <dt>Now goes to</dt>
                                                <dd><ReportedAddress url={report.current_destination_url!} /></dd>
                                            </>
                                        )}
                                        {report.owner_email && (<><dt>Owner</dt><dd>{report.owner_email}</dd></>)}
                                        {report.reporter_email && (<><dt>Reporter</dt><dd>{report.reporter_email}</dd></>)}
                                        {report.resolved_at && (<><dt>Closed</dt><dd>{formatDate(report.resolved_at)}</dd></>)}
                                    </dl>
                                    <p className={`flex flex-wrap items-center gap-x-2 font-semibold ${report.link_status === 'active' ? 'text-ink' : 'text-danger'}`}>
                                        <LinkIcon className="h-[1.1rem] w-[1.1rem]" aria-hidden="true" />
                                        Link is {report.link_status}
                                        <Link to={`?tab=links&q=${encodeURIComponent(report.code)}`} className={`${wordLink} inline-flex min-h-11 items-center font-medium`}>
                                            Find it in Links
                                        </Link>
                                    </p>
                                </div>
                                {report.status === 'open' && (
                                    <div className="flex flex-wrap content-start gap-2 lg:flex-col">
                                        <button type="button" onClick={() => close(report, { status: 'dismissed' })} aria-label={`Dismiss ${report.code}`} className={plainButton}>
                                            Dismiss
                                        </button>
                                        <button type="button" onClick={() => close(report, { status: 'resolved' })} aria-label={`Resolve ${report.code}`} className={plainButton}>
                                            Resolve
                                        </button>
                                        <button type="button" onClick={() => blockAndResolve(report)} aria-label={`Block and resolve ${report.code}`} className={dangerButton}>
                                            Block and resolve
                                        </button>
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            <Pager page={list.page} pages={list.pages} tools={tools} />
        </div>
    );
}
