import type { ReactNode } from 'react';

/** Names on the left, their values on the right, a line between them. */
export default function Facts({ rows }: { rows: [name: string, value: ReactNode, note?: string][] }) {
    return (
        <dl className="border-t border-ink">
            {rows.map(([name, value, note]) => (
                <div key={name} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 border-b border-line2 py-3">
                    <dt className="text-muted">{name}</dt>
                    <dd className="font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">
                        {typeof value === 'number' ? value.toLocaleString() : value}
                        {note && <span className="block text-[0.95rem] font-normal text-muted">{note}</span>}
                    </dd>
                </div>
            ))}
        </dl>
    );
}
