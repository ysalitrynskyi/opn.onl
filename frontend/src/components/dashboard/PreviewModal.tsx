import DialogFrame from './DialogFrame';
import LinkPreviewCard from '../LinkPreviewCard';
import DayChart from '../analytics/DayChart';
import type { LinkData } from './types';

interface PreviewModalProps {
    link: LinkData;
    sparkline?: { data: number[]; labels: string[] };
    onClose: () => void;
}

export default function PreviewModal({ link, sparkline, onClose }: PreviewModalProps) {
    return (
        <DialogFrame title="Link preview" onClose={onClose}>
            <h3 className="text-lg">Short URL</h3>
            <p className="mt-1 font-mono text-ink [overflow-wrap:anywhere]">{link.short_url}</p>
            <h3 className="mb-2 mt-5 text-lg">Destination preview</h3>
            <LinkPreviewCard url={link.original_url} />
            {sparkline && (
                <>
                    <h3 className="mb-2 mt-5 text-lg">Clicks (last 7 days)</h3>
                    <DayChart
                        height="h-20"
                        days={sparkline.data.map((count, day) => ({ label: sparkline.labels[day] ?? `Day ${day + 1}`, count }))}
                    />
                </>
            )}
        </DialogFrame>
    );
}
