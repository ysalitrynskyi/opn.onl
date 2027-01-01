import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Fingerprint } from 'lucide-react';
import { ADMIN_VERIFIES_SELF, API_ENDPOINTS, authFetch, responseError, verificationSettings } from '../config/api';
import SEO from '../components/SEO';
import logger from '../utils/logger';
import { passkeysSupported } from '../utils/passkeys';
import { SIGN_IN_NEEDS_STORAGE, safeLocalStorage } from '../utils/storage';

const label = 'mb-1.5 block text-lg font-semibold';
const field = 'block min-h-[3.25rem] w-full rounded-lg border border-faint px-4 text-lg';
const quietButton = 'text-link text-primary-600 disabled:opacity-60';

/** The form is gone once this heading appears, so focus moves to it. */
const focusOnShow = (heading: HTMLHeadingElement | null) => heading?.focus();

export default function Login() {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [passkeyLoading, setPasskeyLoading] = useState(false);
    const [error, setError] = useState('');
    const [needsVerification, setNeedsVerification] = useState(false);
    const [canSendEmail, setCanSendEmail] = useState(true);
    const [isAdmin, setIsAdmin] = useState(false);
    const [resendLoading, setResendLoading] = useState(false);
    const [resendAnswer, setResendAnswer] = useState('');
    const [resendError, setResendError] = useState('');
    // Shown until the server says the instance has passkeys turned off. The
    // page is prerendered with no server to ask, and an instance that has them
    // (the default) should not see the button jump in once /auth/settings answers.
    const [passkeysEnabled, setPasskeysEnabled] = useState(true);
    const navigate = useNavigate();

    // Redirect to dashboard if already logged in
    useEffect(() => {
        const token = safeLocalStorage.getItem('token');
        if (token) {
            navigate('/dashboard', { replace: true });
        }
    }, [navigate]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(API_ENDPOINTS.appSettings);
                if (!res.ok) return;
                const settings = await res.json();
                if (!cancelled && settings.passkeys_enabled === false) setPasskeysEnabled(false);
            } catch {
                // Offline or an unreadable answer: keep the default. Signing in
                // with a password does not depend on it.
            }
        })();
        return () => { cancelled = true; };
    }, []);

    /** True when this instance wants the address verified, and the screen about it is up. */
    const askToVerify = async (admin: boolean) => {
        const { required, canSendEmail } = await verificationSettings();
        setCanSendEmail(canSendEmail);
        setIsAdmin(admin);
        setNeedsVerification(required);
        return required;
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        setNeedsVerification(false);

        try {
            const res = await fetch(API_ENDPOINTS.login, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }),
            });

            if (!res.ok) throw new Error(await responseError(res, 'Login failed'));
            const data = await res.json();

            if (!safeLocalStorage.setItem('token', data.token)) throw new Error(SIGN_IN_NEEDS_STORAGE);
            safeLocalStorage.setItem('is_admin', data.is_admin ? 'true' : 'false');

            // The account is unverified. Ask them to verify only when this
            // instance requires it; a settings read that fails still does.
            if (data.email_verified === false && await askToVerify(data.is_admin === true)) return;

            navigate('/dashboard');
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Login failed');
        } finally {
            setLoading(false);
        }
    };

    const handleResendVerification = async () => {
        setResendLoading(true);
        setResendAnswer('');
        setResendError('');

        try {
            // Signed in by now: with the token the server says what really
            // happened (sent, cooling down, no mail on this instance) instead
            // of the anonymous "if the account exists" answer.
            const res = await authFetch(API_ENDPOINTS.resendVerification, {
                method: 'POST',
                body: JSON.stringify({ email }),
            });

            if (res.ok) {
                // Also a 200 when nothing was sent, because the address is verified by now.
                const body = await res.json().catch(() => null) as { message?: string } | null;
                setResendAnswer(body?.message || 'Verification email sent');
            } else {
                setResendError(await responseError(res, 'Could not resend the verification email'));
            }
        } catch {
            setResendError('Could not resend the verification email');
        } finally {
            setResendLoading(false);
        }
    };

    const handlePasskeyLogin = async () => {
        if (!email) {
            setError('Please enter your email address first');
            return;
        }

        setPasskeyLoading(true);
        setError('');

        try {
            // Step 1: Start authentication
            const startRes = await fetch(API_ENDPOINTS.passkeyLoginStart, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: email }),
            });

            if (!startRes.ok) {
                throw new Error(await responseError(startRes, 'No passkey found for this account'));
            }

            // `login_id` names this attempt; the server answers `finish` only
            // for the id it handed out here.
            const { options, login_id: loginId } = await startRes.json();

            // Step 2: Get credential from browser
            const credential = await navigator.credentials.get({
                publicKey: {
                    ...options.publicKey,
                    challenge: base64ToBuffer(options.publicKey.challenge),
                    allowCredentials: options.publicKey.allowCredentials?.map((c: { id: string; type: string }) => ({
                        ...c,
                        id: base64ToBuffer(c.id),
                    })),
                },
            }) as PublicKeyCredential;

            if (!credential) {
                throw new Error('Authentication cancelled');
            }

            const response = credential.response as AuthenticatorAssertionResponse;

            // Step 3: Finish authentication
            const finishRes = await fetch(API_ENDPOINTS.passkeyLoginFinish, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    login_id: loginId,
                    credential: {
                        id: credential.id,
                        rawId: bufferToBase64(credential.rawId),
                        response: {
                            authenticatorData: bufferToBase64(response.authenticatorData),
                            clientDataJSON: bufferToBase64(response.clientDataJSON),
                            signature: bufferToBase64(response.signature),
                            userHandle: response.userHandle ? bufferToBase64(response.userHandle) : null,
                        },
                        type: credential.type,
                    },
                }),
            });

            if (!finishRes.ok) {
                throw new Error(await responseError(finishRes, 'Authentication failed'));
            }
            const data = await finishRes.json();

            if (!safeLocalStorage.setItem('token', data.token)) throw new Error(SIGN_IN_NEEDS_STORAGE);
            safeLocalStorage.setItem('is_admin', data.is_admin ? 'true' : 'false');

            if (data.email_verified === false && await askToVerify(data.is_admin === true)) return;

            navigate('/dashboard');
        } catch (err: unknown) {
            logger.error('Passkey login error:', err);
            setError(err instanceof Error ? err.message : 'Passkey authentication failed');
        } finally {
            setPasskeyLoading(false);
        }
    };

    const seo = (
        <SEO
            title="Log in"
            description="Log in to opn.onl to manage your short links, branded QR codes and click analytics."
            url="/login"
        />
    );

    if (needsVerification) {
        return (
            <section className="page-frame min-h-[60vh] py-12 lg:py-24">
                {seo}
                <h1 ref={focusOnShow} tabIndex={-1} className="section-title focus:outline-none focus-visible:shadow-none">{canSendEmail ? 'Verify your email' : 'Your email is not verified yet'}</h1>
                <p className="mt-4 max-w-[34em] text-lg lg:text-xl">
                    {canSendEmail
                        ? 'Open the link we sent to your inbox. Some features stay limited until you do.'
                        : isAdmin ? ADMIN_VERIFIES_SELF : 'This site cannot send email, so an administrator has to verify your account. Some features stay limited until then.'}
                </p>
                <button type="button" onClick={() => navigate('/dashboard')} className="button-main mt-8">
                    Continue to dashboard
                </button>
                {canSendEmail && (
                    <div className="mt-3">
                        <button type="button" onClick={handleResendVerification} disabled={resendLoading} className={quietButton}>
                            {resendLoading ? 'Sending…' : 'Resend verification email'}
                        </button>
                        <p role="status" className={resendAnswer ? 'mt-2 text-lg font-semibold' : undefined}>{resendAnswer}</p>
                        {resendError && <p role="alert" className="mt-2 text-lg font-semibold text-danger">{resendError}</p>}
                    </div>
                )}
            </section>
        );
    }

    return (
        <section className="page-frame grid gap-x-[7%] gap-y-8 py-10 lg:grid-cols-2 lg:py-24">
            {seo}
            <div>
                <h1 className="section-title">Sign in to opn.onl</h1>
                <p className="mt-3 text-lg">
                    New here?{' '}
                    <Link to="/register" className="text-link underline text-primary-600">Create an account</Link>
                </p>
            </div>

            <form method="post" onSubmit={handleSubmit} className="max-w-xl space-y-6">
                <div>
                    <label htmlFor="email" className={label}>Email address</label>
                    <input
                        id="email" name="email" type="email" required autoComplete="email"
                        className={field}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                    />
                </div>
                <div>
                    <label htmlFor="password" className={label}>Password</label>
                    <input
                        id="password" name="password" type="password" required autoComplete="current-password"
                        className={field}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                    />
                    <Link to="/forgot-password" className="text-link mt-1 text-primary-600">Forgot?</Link>
                </div>

                {error && (
                    <p role="alert" className="flex items-start gap-2 text-lg font-semibold text-danger">
                        <AlertCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                    </p>
                )}

                <button type="submit" disabled={loading} className="button-main w-full disabled:opacity-70">
                    {loading ? 'Signing in…' : 'Sign in'}
                </button>

                {passkeysSupported() && passkeysEnabled && (
                    <div className="border-t border-line2 pt-6">
                        <button
                            type="button"
                            onClick={handlePasskeyLogin}
                            disabled={passkeyLoading || !email}
                            aria-describedby="passkey-note"
                            className="inline-flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-lg border-2 border-ink px-5 text-lg font-bold hover:bg-primary-50 disabled:border-line2 disabled:text-muted disabled:hover:bg-transparent"
                        >
                            <Fingerprint className="h-6 w-6" aria-hidden="true" />
                            {passkeyLoading ? 'Waiting for your passkey…' : 'Sign in with passkey'}
                        </button>
                        <p id="passkey-note" className="mt-2 text-muted">Enter your email first, then use your passkey.</p>
                    </div>
                )}
            </form>
        </section>
    );
}

// Helper functions for WebAuthn
function base64ToBuffer(base64: string): ArrayBuffer {
    const base64Standard = base64.replace(/-/g, '+').replace(/_/g, '/');
    const padding = '='.repeat((4 - base64Standard.length % 4) % 4);
    const binary = atob(base64Standard + padding);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}

function bufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
