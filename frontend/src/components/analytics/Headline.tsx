import { pluralize } from '../../utils/plural';

/** The first answer of the page: how many clicks, in which time. */
export default function Headline({ count, period }: { count: number; period: string }) {
    return (
        <p className="font-display font-extrabold leading-none tracking-tight text-ink">
            <span className="block text-6xl tabular-nums lg:text-7xl">{count.toLocaleString()}</span>
            <span className="mt-2 block text-2xl">{pluralize(count, 'click')} in {period}</span>
        </p>
    );
}
