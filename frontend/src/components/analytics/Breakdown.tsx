import { useId, useState } from 'react';
import { textButton } from '../dashboard/controls';

export interface BreakdownRow {
    label: string;
    count: number;
    /** Share of all clicks, 0 to 100. */
    share: number;
}

const SHORT = 5;

/** Where clicks came from, most first: a table whose rows also draw their share as a bar. */
export default function Breakdown({ title, note, of, rows }: {
    title: string;
    note?: string;
    /** Heading of the first column, for example "Country". */
    of: string;
    rows: BreakdownRow[];
}) {
    const id = useId();
    const [all, setAll] = useState(false);
    if (rows.length === 0) return null;

    return (
        <section aria-labelledby={id} className="min-w-0">
            <h2 id={id} className="text-2xl">{title}</h2>
            {note && <p className="text-[0.95rem] text-muted">{note}</p>}
            <table aria-labelledby={id} className="mt-2 w-full border-t border-ink tabular-nums">
                <thead className="sr-only">
                    <tr>
                        <th scope="col">{of}</th>
                        <th scope="col">Clicks</th>
                        <th scope="col">Share</th>
                    </tr>
                </thead>
                <tbody>
                    {(all ? rows : rows.slice(0, SHORT)).map((row, index) => (
                        <tr key={`${row.label}-${index}`} className="border-b border-line2 align-top">
                            <th scope="row" className="w-full py-2.5 pr-3 text-left font-normal text-ink">
                                <span className="[overflow-wrap:anywhere]">{row.label}</span>
                                <span aria-hidden="true" className="mt-1.5 block h-1.5">
                                    <span className="block h-full bg-primary-600" style={{ width: `${Math.max(0, Math.min(100, row.share))}%` }} />
                                </span>
                            </th>
                            <td className="py-2.5 text-right font-semibold text-ink">{row.count.toLocaleString()}</td>
                            <td className="py-2.5 pl-3 text-right text-muted">{row.share.toFixed(1)}%</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {rows.length > SHORT && (
                <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={textButton}>
                    {all ? 'Show fewer' : `Show all ${rows.length}`}
                    <span className="sr-only">: {title}</span>
                </button>
            )}
        </section>
    );
}
