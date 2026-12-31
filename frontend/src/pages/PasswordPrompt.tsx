import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { API_ENDPOINTS } from '../config/api';
import SEO from '../components/SEO';
import logger from '../utils/logger';

/**
 * What the verify endpoint's 410 says. The API names the reason (expired, not
 * live yet, one-time link already opened, click limit reached); a plain
 * "expired" is only right for an expired link.
 */
function goneMessage(reason: unknown): string {
    if (typeof reason !== 'string' || !reason || reason === 'Link has expired') {
        return 'This link has expired.';
    }
    return reason.endsWith('.') ? reason : `${reason}.`;
}

export default function PasswordPrompt() {
    const { code } = useParams<{ code: string }>();
    const navigate = useNavigate();
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');

        try {
            const res = await fetch(API_ENDPOINTS.verifyPassword(code!), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password }),
            });

            const data = await res.json();

            if (res.ok && data.redirect_url) {
                // Re-enter the backend redirect endpoint with a short-lived
                // unlock token. The backend still applies blocklists,
                // interstitials, routing rules, click caps, and accounting.
                window.location.assign(data.redirect_url);
            } else if (res.status === 401) {
                setError('Incorrect password. Please try again.');
            } else if (res.status === 429) {
                const retryAfter = res.headers.get('Retry-After');
                setError(`Too many attempts. Please try again in ${retryAfter || '60'} seconds.`);
            } else if (res.status === 410) {
                setError(goneMessage(data.error));
            } else if (res.status === 404) {
                setError('Link not found.');
            } else {
                setError(data.error || 'Something went wrong. Please try again.');
            }
        } catch (error) {
            logger.error('Password verification failed', error);
            setError('Network error. Please check your connection and try again.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <section className="page-frame min-h-[60vh] py-12 lg:py-24">
            <SEO title="Password required" description="This short link is password protected." noIndex />
            <h1 className="section-title">Password protected</h1>
            <p className="mt-4 text-lg lg:text-xl">This link is protected. Enter the password to continue.</p>

            <form method="post" onSubmit={handleSubmit} className="mt-8 max-w-xl">
                <label htmlFor="password" className="mb-1.5 block text-lg font-semibold">Password</label>
                <input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter the link password"
                    className="block min-h-[3.25rem] w-full rounded-lg border border-faint px-4 text-lg"
                    required
                    autoFocus
                />
                {error && (
                    <p role="alert" className="mt-4 flex items-start gap-2 text-lg font-semibold text-danger">
                        <AlertCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                    </p>
                )}
                <button type="submit" disabled={loading || !password} className="button-main mt-5 w-full disabled:opacity-60">
                    {loading ? 'Checking…' : 'Continue'}
                </button>
            </form>

            <p className="mt-6 max-w-[34em] text-lg">
                Don't know the password? Ask the person who gave you the link.
            </p>
            <button type="button" onClick={() => navigate('/')} className="text-link text-primary-600">Go to homepage</button>
        </section>
    );
}
