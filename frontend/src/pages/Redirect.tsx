import { useEffect, useState } from 'react';
import { useParams, useNavigate, useSearchParams, Link as RouterLink } from 'react-router-dom';
import { ShieldAlert, ShieldQuestion } from 'lucide-react';
import { API_ENDPOINTS, shortLinkHost } from '../config/api';
import SEO from '../components/SEO';
import ReportLinkDialog from '../components/ReportLinkDialog';

interface Interstitial {
    domain: string;
    original_url: string;
    verdict: string;
    source: string;
    /** The API withheld the destination, so there is nothing to show or vouch for. */
    hidden: boolean;
    oneTime: boolean;
}

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
const LOAD_FAILED = 'Failed to load link';

/**
 * Redirect component - handles short link redirects by checking if a code exists
 * and either redirecting to the target URL or showing 404. When a link opts into
 * the safe-link interstitial (and the instance has it enabled), a "you're leaving
 * to X" confirmation is shown before proceeding to the backend redirect.
 */
export default function Redirect() {
    const { code } = useParams<{ code: string }>();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const unlock = searchParams.get('unlock');
    const [checking, setChecking] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [interstitial, setInterstitial] = useState<Interstitial | null>(null);
    const [reporting, setReporting] = useState(false);

    useEffect(() => {
        if (!code) {
            navigate('/404', { replace: true });
            return;
        }

        const checkAndRedirect = async () => {
            try {
                const previewUrl = new URL(API_ENDPOINTS.preview(code));
                if (unlock) previewUrl.searchParams.set('unlock', unlock);
                const previewRes = await fetch(previewUrl.toString());

                if (previewRes.ok) {
                    const data = await previewRes.json();

                    if (data.has_password && !unlock) {
                        navigate(`/password/${code}`, { replace: true });
                        return;
                    }

                    if (data.is_expired) {
                        setError('This link has expired');
                        setChecking(false);
                        return;
                    }

                    // Opted-in + instance-enabled → show the safety interstitial
                    // instead of redirecting straight away. A link that is no
                    // longer live skips it: the backend answers with the reason.
                    if (data.is_active !== false && data.interstitial_enabled && data.safe_link_interstitial) {
                        setInterstitial({
                            domain: data.domain,
                            original_url: data.original_url,
                            verdict: data.reputation?.verdict ?? 'unknown',
                            source: data.reputation?.source ?? 'internal_blocklist',
                            hidden: !data.original_url,
                            oneTime: Boolean(data.burn_after_reading),
                        });
                        setChecking(false);
                        return;
                    }

                    // Redirect via the backend (records the click, then 302s).
                    const redirectUrl = new URL(`${API_URL}/${encodeURIComponent(code)}`);
                    if (unlock) redirectUrl.searchParams.set('unlock', unlock);
                    window.location.assign(redirectUrl.toString());
                } else if (previewRes.status === 404) {
                    navigate('/404', { replace: true });
                } else {
                    setError(LOAD_FAILED);
                    setChecking(false);
                }
            } catch (err) {
                console.error('Redirect error:', err);
                // On network error, still try to redirect via API (might work)
                const redirectUrl = new URL(`${API_URL}/${encodeURIComponent(code)}`);
                if (unlock) redirectUrl.searchParams.set('unlock', unlock);
                window.location.assign(redirectUrl.toString());
            }
        };

        checkAndRedirect();
    }, [code, navigate, unlock]);

    if (error) {
        return (
            <section className="page-frame min-h-[60vh] py-12 lg:py-24">
                <SEO title="Link unavailable" noIndex />
                <h1 className="section-title">{error}</h1>
                <p className="mt-4 max-w-[34em] text-lg lg:text-xl">
                    {error === LOAD_FAILED ? 'Please try again in a moment.' : 'Ask the person who gave it to you for a new one.'}
                </p>
                {error === LOAD_FAILED ? (
                    <button type="button" onClick={() => window.location.reload()} className="button-main mt-8">Try again</button>
                ) : (
                    <RouterLink to="/" className="button-main mt-8">Go to homepage</RouterLink>
                )}
            </section>
        );
    }

    if (interstitial) {
        const continueUrl = new URL(`${API_URL}/${encodeURIComponent(code || '')}`);
        continueUrl.searchParams.set('confirm', '1');
        if (unlock) continueUrl.searchParams.set('unlock', unlock);
        const { verdict, hidden } = interstitial;
        const flagged = !hidden && (verdict === 'malicious' || verdict === 'suspicious');
        const VerdictIcon = flagged ? ShieldAlert : ShieldQuestion;
        const note = hidden
            ? interstitial.oneTime
                ? "This is a one-time link. Its destination isn't shown in advance, and once you continue it can't be opened again."
                : "This link's destination can't be shown or checked in advance."
            : verdict === 'safe'
                ? "Not on this site's blocklist. That is not a safety check, so read the address before you continue."
                : flagged
                    ? 'Caution: this destination is flagged on our blocklist.'
                    : "We couldn't verify this destination. Proceed only if you trust it.";
        // The filled button is what the page suggests: not onward, when the
        // destination is on the blocklist.
        const onward = <a href={continueUrl.toString()} className={flagged ? 'text-link text-danger' : 'button-main'}>Continue</a>;
        const cancel = <RouterLink to="/" className={flagged ? 'button-main' : 'text-link text-primary-600'}>Cancel</RouterLink>;

        return (
            <section className="page-frame min-h-[60vh] py-12 lg:py-24">
                <SEO title="Before you continue" noIndex />
                <h1 className="section-title [overflow-wrap:anywhere]">You're leaving {shortLinkHost()}</h1>
                {/* No favicon: fetching one from a third party leaked the
                    destination domain and the visitor's IP address. */}
                {!hidden && (
                    <div className="mt-6 max-w-4xl border-y border-line2 py-5">
                        <p className="text-2xl font-bold [overflow-wrap:anywhere]">{interstitial.domain}</p>
                        <p className="mt-1 max-h-48 overflow-y-auto font-mono text-base text-muted [overflow-wrap:anywhere]">{interstitial.original_url}</p>
                    </div>
                )}
                <p className={`mt-5 flex max-w-[36em] items-start gap-2 text-lg lg:text-xl ${flagged ? 'font-bold text-danger' : ''}`}>
                    <VerdictIcon className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                    <span>{note}</span>
                </p>
                <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-3">
                    {flagged ? <>{cancel}{onward}</> : <>{onward}{cancel}</>}
                </div>
                {code && (
                    <button type="button" onClick={() => setReporting(true)} className="text-link mt-3 text-primary-600">
                        Report this link
                    </button>
                )}
                {reporting && code && (
                    <ReportLinkDialog code={code} onClose={() => setReporting(false)} />
                )}
            </section>
        );
    }

    if (checking) {
        return (
            <>
                <SEO title="Redirecting" noIndex />
                <p role="status" className="page-frame min-h-[60vh] py-12 text-lg text-muted lg:py-24">Redirecting…</p>
            </>
        );
    }

    return null;
}
