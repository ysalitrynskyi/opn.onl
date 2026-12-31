import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { pluralize } from '../../utils/plural';
import { trendOf } from '../../utils/trend';

const LOOKS = {
    more: [ArrowUpRight, 'More than'],
    fewer: [ArrowDownRight, 'Fewer than'],
    same: [ArrowRight, 'As many as'],
    level: [ArrowRight, 'About as many as'],
} as const;

/** More, fewer or as many clicks as in an earlier period, in words with an arrow. */
export default function Change({ recent, previous, days }: {
    recent: number;
    previous: number;
    /** Length of both periods. */
    days: number;
}) {
    if (recent === 0 && previous === 0) return null;
    const [Icon, words] = LOOKS[trendOf(recent, previous, days)];
    return (
        <p className="mt-2 flex items-start gap-2 text-lg font-semibold text-ink">
            <Icon className="mt-0.5 h-6 w-6 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            <span>
                {words} in the {days} days before: {previous === 0 ? 'none' : `${previous.toLocaleString()} ${pluralize(previous, 'click')}`}
            </span>
        </p>
    );
}
