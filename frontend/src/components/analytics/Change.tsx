import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { pluralize } from '../../utils/plural';

/** More, fewer or as many clicks as in an earlier period, in words with an arrow. */
export default function Change({ recent, previous, period }: {
    recent: number;
    previous: number;
    /** The earlier period, to follow "in": "the 30 days before". */
    period: string;
}) {
    if (recent === 0 && previous === 0) return null;
    const [Icon, words] = recent > previous
        ? [ArrowUpRight, 'More than']
        : recent < previous ? [ArrowDownRight, 'Fewer than'] : [ArrowRight, 'As many as'];
    return (
        <p className="mt-2 flex items-start gap-2 text-lg font-semibold text-ink">
            <Icon className="mt-0.5 h-6 w-6 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            <span>
                {words} in {period}: {previous === 0 ? 'none' : `${previous.toLocaleString()} ${pluralize(previous, 'click')}`}
            </span>
        </p>
    );
}
