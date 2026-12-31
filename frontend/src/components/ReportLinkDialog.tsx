import { useEffect, useRef, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { API_ENDPOINTS } from '../config/api';
import { useFocusTrap } from '../hooks/useFocusTrap';

const REASONS = [
    ['phishing', 'Phishing'],
    ['malware', 'Malware'],
    ['spam', 'Spam'],
    ['illegal', 'Illegal'],
    ['other', 'Other'],
] as const;

const MAX_DETAILS = 2000;

interface ReportLinkDialogProps {
    code: string;
    onClose: () => void;
}

/**
 * Public "report this link" form. Sends no Authorization header: a stale
 * session must not turn a report into a logout, and the report stores no
 * account id.
 */
export default function ReportLinkDialog({ code, onClose }: ReportLinkDialogProps) {
    const dialogRef = useRef<HTMLDivElement>(null);
    useFocusTrap(dialogRef);
    // Selecting text and letting go outside the dialog is not a click on the backdrop.
    const pressedInside = useRef(false);

    const [reason, setReason] = useState('');
    const [details, setDetails] = useState('');
    const [email, setEmail] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState(false);
    const doneRef = useRef<HTMLParagraphElement>(null);

    useEffect(() => {
        if (done) doneRef.current?.focus();
    }, [done]);

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!reason || sending) return;
        setSending(true);
        setError('');
        const body: { code: string; reason: string; details?: string; email?: string } = {
            code,
            reason,
        };
        const note = details.trim();
        const address = email.trim();
        if (note) body.details = note;
        if (address) body.email = address;
        try {
            const res = await fetch(API_ENDPOINTS.report, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            if (res.ok) {
                setDone(true);
                return;
            }
            const payload = (await res.json().catch(() => null)) as {
                error?: string;
                message?: string;
                retry_after?: number;
            } | null;
            if (res.status === 404) {
                setError('This link could not be found.');
            } else if (res.status === 429) {
                setError(
                    typeof payload?.retry_after === 'number'
                        ? `Too many reports. Please try again in ${payload.retry_after} seconds.`
                        : payload?.message || payload?.error || 'Too many reports. Please try again later.',
                );
            } else if (res.status === 400) {
                setError(payload?.error || 'Could not send the report. Please try again.');
            } else {
                setError(payload?.error || payload?.message || 'Could not send the report. Please try again.');
            }
        } catch {
            setError('Could not send the report. Please try again.');
        } finally {
            setSending(false);
        }
    };

    return (
        <div
            className="fixed inset-0 z-50 flex overflow-y-auto bg-ink/60 p-4"
            onPointerDown={(event) => { pressedInside.current = event.target !== event.currentTarget; }}
            onClick={(event) => {
                if (event.target === event.currentTarget && !pressedInside.current) onClose();
            }}
        >
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="report-link-title"
                className="m-auto w-full max-w-lg rounded-2xl bg-white p-5 shadow-lift sm:p-7"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') onClose();
                }}
            >
                <div className="mb-4 flex items-start justify-between gap-3">
                    <h2 id="report-link-title" className="pt-1.5 text-3xl leading-none">Report this link</h2>
                    <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-primary-50">
                        <X className="h-6 w-6" aria-hidden="true" />
                    </button>
                </div>

                {done ? (
                    <p ref={doneRef} role="status" tabIndex={0} className="text-lg">
                        Thanks, an administrator will review this link
                    </p>
                ) : (
                    <form onSubmit={submit} className="space-y-5">
                        <fieldset>
                            <legend className="text-lg font-semibold">Reason</legend>
                            <div className="mt-1 flex flex-wrap gap-x-6">
                                {REASONS.map(([value, label]) => (
                                    <label key={value} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-lg">
                                        <input
                                            type="radio"
                                            name="reason"
                                            value={value}
                                            checked={reason === value}
                                            onChange={() => setReason(value)}
                                            required
                                            className="h-5 w-5 accent-primary-600"
                                        />
                                        {label}
                                    </label>
                                ))}
                            </div>
                        </fieldset>

                        <div>
                            <label htmlFor="report-details" className="mb-1.5 block text-lg font-semibold">Details</label>
                            <textarea
                                id="report-details"
                                value={details}
                                onChange={(event) => setDetails(event.target.value)}
                                maxLength={MAX_DETAILS}
                                rows={3}
                                aria-describedby="report-details-count"
                                className="block w-full rounded-lg border border-faint px-4 py-3 text-lg"
                            />
                            <p id="report-details-count" className="mt-1 text-right text-muted">
                                {details.length}/{MAX_DETAILS}
                            </p>
                        </div>

                        <div>
                            <label htmlFor="report-email" className="mb-1.5 block text-lg font-semibold">Email (optional)</label>
                            <input
                                id="report-email"
                                type="email"
                                value={email}
                                onChange={(event) => setEmail(event.target.value)}
                                maxLength={254}
                                autoComplete="email"
                                className="block min-h-[3.25rem] w-full rounded-lg border border-faint px-4 text-lg"
                            />
                        </div>

                        {error && (
                            <p role="alert" className="flex items-start gap-2 text-lg font-semibold text-danger">
                                <AlertCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
                                <span>{error}</span>
                            </p>
                        )}

                        <button type="submit" disabled={sending || !reason} className="button-main w-full disabled:opacity-60">
                            {sending ? 'Sending…' : 'Submit report'}
                        </button>
                    </form>
                )}
            </div>
        </div>
    );
}
