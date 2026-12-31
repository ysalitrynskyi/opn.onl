import { useEffect, useState } from 'react';
import { useParams, Link as RouterLink } from 'react-router-dom';
import { ExternalLink, EyeOff, Lock, ShieldAlert, ShieldQuestion } from 'lucide-react';
import { API_ENDPOINTS, shortLinkHost } from '../config/api';
import SEO from '../components/SEO';
import ReportLinkDialog from '../components/ReportLinkDialog';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

interface LinkPreview {
    code: string;
    short_url: string;
    original_url: string;
    domain: string;
    has_password: boolean;
    is_expired: boolean;
    /** False when the link is not live (used up, expired, not started, blocked). */
    is_active?: boolean;
    /** Why it is not live: not_started, expired, used_up or blocked. Null while live. */
    inactive_reason?: string | null;
    burn_after_reading?: boolean;
    created_at: string;
    click_count: number;
    reputation?: { verdict: string; source: string };
    interstitial_enabled?: boolean;
    safe_link_interstitial?: boolean;
}

/**
 * What to tell a visitor about a link that is not live. A scheduled link is
 * not "no longer" anything, so each reason gets its own sentence; an API that
 * sends no reason falls back to the expired flag and then to the generic line.
 */
function inactiveNotice(preview: LinkPreview): string {
    switch (preview.inactive_reason ?? (preview.is_expired ? 'expired' : null)) {
        case 'not_started':
            return 'This link is not active yet';
        case 'expired':
            return 'This link has expired';
        case 'used_up':
            return preview.burn_after_reading
                ? 'This one-time link has already been opened'
                : 'This link has reached its click limit';
        case 'blocked':
            return 'This link has been disabled';
        default:
            return 'This link is no longer active';
    }
}

export default function Preview() {
    const { code } = useParams<{ code: string }>();
    const [preview, setPreview] = useState<LinkPreview | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [reporting, setReporting] = useState(false);

    useEffect(() => {
        const fetchPreview = async () => {
            try {
                const cleanCode = code?.replace(/\+$/, '');
                const res = await fetch(`${API_ENDPOINTS.base}/${cleanCode}/preview`);
                if (res.ok) {
                    const data = await res.json();
                    setPreview(data);
                } else {
                    setError('Link not found');
                }
            } catch {
                setError('Failed to load preview');
            } finally {
                setLoading(false);
            }
        };

        if (code) {
            fetchPreview();
        }
    }, [code]);

    if (loading) {
        return <p role="status" className="page-frame min-h-[60vh] py-12 text-lg text-muted lg:py-24">Loading the preview…</p>;
    }

    if (error || !preview) {
        return (
            <section className="page-frame min-h-[60vh] py-12 lg:py-24">
                <SEO
                    title="Link Not Found"
                    description="The requested link preview could not be found."
                    noIndex={true}
                />
                <h1 className="section-title">Link not found</h1>
                <p className="mt-4 max-w-[34em] text-lg lg:text-xl">This link doesn't exist or has been deleted.</p>
                <RouterLink to="/" className="button-main mt-8">Go to homepage</RouterLink>
            </section>
        );
    }

    // The API withholds the destination of a link that is not live, and of
    // password-protected, one-time and randomly split links, so an empty
    // original_url means there is nothing to show or open.
    const inactive = preview.is_active === false || preview.is_expired;
    const destinationShown = !inactive && Boolean(preview.original_url);
    const hiddenReason = preview.burn_after_reading
        ? 'One-time link: the destination stays hidden until it is opened, and it can be opened only once.'
        : "This link's destination is not shown in advance.";

    const verdict = destinationShown ? preview.reputation?.verdict : undefined;
    const flagged = verdict === 'malicious' || verdict === 'suspicious';
    const VerdictIcon = flagged ? ShieldAlert : ShieldQuestion;

    const formattedDate = new Date(preview.created_at).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    });

    return (
        <section className="page-frame min-h-[60vh] py-12 lg:py-24">
            <SEO
                title={`Preview: ${preview.code}`}
                description={
                    preview.domain
                        ? `Link preview for ${preview.short_url} → ${preview.domain}`
                        : `Link preview for ${preview.short_url}`
                }
                noIndex={true}
            />
            <h1 className="section-title">{inactive ? inactiveNotice(preview) : 'Link preview'}</h1>
            <p className="mt-4 font-mono text-lg [overflow-wrap:anywhere]">
                {shortLinkHost()}/{preview.code}
            </p>

            <dl className="facts mt-8 max-w-4xl">
                {!inactive && (
                    <div>
                        <dt>Destination</dt>
                        {destinationShown ? (
                            // No favicon: fetching one from a third party leaked the
                            // destination domain and the visitor's IP address.
                            <dd className="min-w-0">
                                <a
                                    href={preview.original_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    aria-label={`Open ${preview.domain} in a new tab`}
                                    className="inline-flex min-h-11 max-w-full items-center gap-2 font-bold underline underline-offset-4"
                                >
                                    <span className="min-w-0 [overflow-wrap:anywhere]">{preview.domain}</span>
                                    <ExternalLink className="h-5 w-5 shrink-0" aria-hidden="true" />
                                </a>
                                <p className="max-h-48 overflow-y-auto font-mono text-base text-muted [overflow-wrap:anywhere]">{preview.original_url}</p>
                            </dd>
                        ) : (
                            <dd>
                                <p className="flex items-center gap-2 font-bold"><EyeOff className="h-5 w-5 shrink-0" aria-hidden="true" />Destination hidden</p>
                                <p className="mt-1">{hiddenReason}</p>
                            </dd>
                        )}
                    </div>
                )}
                {verdict && (
                    <div>
                        <dt>Blocklist</dt>
                        <dd className={`flex items-start gap-2 ${flagged ? 'font-bold text-danger' : ''}`}>
                            <VerdictIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                                {verdict === 'safe'
                                    ? `You're heading to ${preview.domain}. It is not on this site's blocklist, which is not a safety check.`
                                    : flagged
                                        ? `${preview.domain} is flagged on our blocklist`
                                        : `We couldn't verify ${preview.domain}. Proceed only if you trust it.`}
                            </span>
                        </dd>
                    </div>
                )}
                {preview.has_password && (
                    <div>
                        <dt>Password</dt>
                        <dd className="flex items-start gap-2">
                            <Lock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                            This link is password protected
                        </dd>
                    </div>
                )}
                <div><dt>Clicks</dt><dd>{preview.click_count.toLocaleString()}</dd></div>
                <div><dt>Created</dt><dd>{formattedDate}</dd></div>
            </dl>

            {inactive ? (
                <RouterLink to="/" className="button-main mt-8">Go to homepage</RouterLink>
            ) : (
                // A flagged destination is still the visitor's choice, but not the page's suggestion.
                <a href={`${API_URL}/${preview.code}`} className={flagged ? 'text-link mt-8 text-danger' : 'button-main mt-8'}>
                    Visit link
                </a>
            )}
            <div className="mt-3">
                <button type="button" onClick={() => setReporting(true)} className="text-link text-primary-600">
                    Report this link
                </button>
            </div>

            <p className="mt-10 max-w-[34em] text-muted">
                Add <code className="font-mono font-bold text-ink">+</code> to the end of any {shortLinkHost()} link to see this preview.{' '}
                Want to create your own short links?{' '}
                <RouterLink to="/register" className="underline underline-offset-4 hover:text-ink">Get started for free</RouterLink>
            </p>
            {reporting && (
                <ReportLinkDialog code={preview.code} onClose={() => setReporting(false)} />
            )}
        </section>
    );
}
