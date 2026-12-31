import { CircleAlert, CircleCheck } from 'lucide-react';
import { quietButton } from './controls';
import type { DestinationStatus } from './linkFields';

export function DestinationCheckButton({
    pending,
    disabled,
    onClick,
    className = 'w-full sm:w-auto',
}: {
    pending: boolean;
    disabled: boolean;
    onClick: () => void;
    className?: string;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled || pending}
            aria-busy={pending}
            className={`${quietButton} shrink-0 ${className}`}
        >
            Check destination
        </button>
    );
}

export function DestinationStatus({ status }: { status: DestinationStatus | null }) {
    if (!status) return null;
    const Icon = status.ok ? CircleCheck : CircleAlert;
    return (
        <p role="status" className={`flex items-start gap-2 font-medium ${status.ok ? 'text-success' : 'text-danger'}`}>
            <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            {status.text}
        </p>
    );
}
