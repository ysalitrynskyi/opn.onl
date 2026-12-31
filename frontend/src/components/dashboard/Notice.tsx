import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { iconButton } from './controls';

/** What just happened. Stays under the header while the page scrolls, so it is seen next to any button. */
export default function Notice({ tone, text, onDismiss }: { tone: 'error' | 'ok'; text: string; onDismiss: () => void }) {
    const failed = tone === 'error';
    const Icon = failed ? CircleAlert : CircleCheck;
    return (
        <div
            role={failed ? 'alert' : 'status'}
            className={`sticky top-16 z-20 mb-4 flex items-start gap-3 border-b-2 bg-surface py-1 font-semibold lg:top-20 ${failed ? 'border-danger text-danger' : 'border-success text-success'}`}
        >
            <Icon className="mt-2.5 h-6 w-6 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 py-2.5 [overflow-wrap:anywhere]">{text}</span>
            <button type="button" onClick={onDismiss} aria-label={failed ? 'Dismiss error' : 'Dismiss'} className={iconButton}>
                <X className="h-5 w-5" aria-hidden="true" />
            </button>
        </div>
    );
}
