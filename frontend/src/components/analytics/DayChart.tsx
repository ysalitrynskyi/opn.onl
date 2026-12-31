import { pluralize } from '../../utils/plural';

export interface DayRow {
    label: string;
    count: number;
}

/** More bars than this are too thin to see on a phone, so they are added up by week. */
const MAX_BARS = 120;

function byWeek(days: DayRow[]): DayRow[] {
    // From the newest day backwards, so only the oldest group can be short.
    const weeks: DayRow[] = [];
    for (let end = days.length; end > 0; end -= 7) {
        const week = days.slice(Math.max(0, end - 7), end);
        weeks.unshift({
            label: `${week[0].label} – ${week[week.length - 1].label}`,
            count: week.reduce((sum, day) => sum + day.count, 0),
        });
    }
    return weeks;
}

/** Counts per day (UTC) as bars, with the same numbers in a table underneath. */
export default function DayChart({ days, noun = 'click', height = 'h-56' }: {
    days: DayRow[];
    /** What is counted, in the singular. */
    noun?: string;
    height?: string;
}) {
    const say = (count: number) => `${count.toLocaleString()} ${pluralize(count, noun)}`;
    const many = pluralize(2, noun);
    const Many = many[0].toUpperCase() + many.slice(1);
    if (days.length === 0) return null;
    const weekly = days.length > MAX_BARS;
    const rows = weekly ? byWeek(days) : days;
    const top = rows.reduce((best, row) => (row.count > best.count ? row : best));
    const scale = Math.max(top.count, 1);
    const unit = weekly ? 'week' : 'day';
    const summary = top.count > 0
        ? `Busiest ${unit}: ${top.label}, ${say(top.count)}.`
        : `No ${many} in this time.`;

    return (
        <figure>
            <p className="text-ink">{summary}{weekly && ' Each bar is a week.'}</p>
            {top.count > 0 && (
                <p aria-hidden="true" className="mt-3 border-b border-line2 text-[0.95rem] tabular-nums text-muted">{top.count.toLocaleString()}</p>
            )}
            <svg
                role="img"
                aria-label={`${Many} per ${unit}. ${summary}`}
                viewBox={`0 0 ${rows.length} 100`}
                preserveAspectRatio="none"
                className={`block w-full border-b border-ink ${height}`}
            >
                {rows.map((row, index) => {
                    const size = (row.count / scale) * 100;
                    return (
                        // The full-height rectangle makes a quiet day as easy to point at as a busy one.
                        <g key={index} className="fill-primary-600 hover:fill-ink">
                            <title>{`${row.label}: ${say(row.count)}`}</title>
                            <rect x={index} y={0} width={1} height={100} fill="transparent" />
                            <rect x={index + 0.12} y={100 - size} width={0.76} height={size} />
                        </g>
                    );
                })}
            </svg>
            <div aria-hidden="true" className="mt-1.5 flex justify-between gap-4 text-[0.95rem] text-muted">
                <span>{days[0].label}</span>
                {days.length > 1 && <span>{days[days.length - 1].label}</span>}
            </div>
            <details className="mt-1">
                <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-ink underline underline-offset-4">
                    Show the numbers
                </summary>
                <div className="max-h-96 overflow-y-auto" tabIndex={0} role="group" aria-label={`${Many} by ${unit}`}>
                    <table className="w-full max-w-md tabular-nums">
                        <caption className="sr-only">{Many} by {unit}</caption>
                        <thead>
                            <tr className="border-b border-ink text-left">
                                <th scope="col" className="py-2 font-semibold">{weekly ? 'Week' : 'Day'} (UTC)</th>
                                <th scope="col" className="py-2 text-right font-semibold">{Many}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row, index) => (
                                <tr key={index} className="border-b border-line2">
                                    <th scope="row" className="py-2 text-left font-normal">{row.label}</th>
                                    <td className="py-2 text-right">{row.count.toLocaleString()}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </figure>
    );
}
