import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Check, Circle } from 'lucide-react';
import { ADMIN_VERIFIES_SELF, API_ENDPOINTS, authFetch, responseError, verificationSettings } from '../config/api';
import SEO from '../components/SEO';
import { peekPendingUrl } from '../utils/pendingUrl';
import { SIGN_IN_NEEDS_STORAGE, safeLocalStorage } from '../utils/storage';

const label = 'mb-1.5 block text-lg font-semibold';
const field = 'block min-h-[3.25rem] w-full rounded-lg border border-faint px-4 text-lg';
const quietButton = 'text-link text-primary-600 disabled:opacity-60';

/** The form is gone once this heading appears, so focus moves to it. */
const focusOnShow = (heading: HTMLHeadingElement | null) => heading?.focus();

export default function Register() {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [registrationComplete, setRegistrationComplete] = useState(false);
    const [canSendEmail, setCanSendEmail] = useState(true);
    const [isAdmin, setIsAdmin] = useState(false);
    const [resendLoading, setResendLoading] = useState(false);
    const [resendAnswer, setResendAnswer] = useState('');
    const [resendError, setResendError] = useState('');
    const navigate = useNavigate();
    const [waiting] = useState(peekPendingUrl);

    // Redirect to dashboard if already logged in
    useEffect(() => {
        const token = safeLocalStorage.getItem('token');
        if (token) {
            navigate('/dashboard', { replace: true });
        }
    }, [navigate]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');

        try {
            const res = await fetch(API_ENDPOINTS.register, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }),
            });

            if (!res.ok) throw new Error(await responseError(res, 'Registration failed'));
            const data = await res.json();

            // Store token but show verification message
            if (!safeLocalStorage.setItem('token', data.token)) throw new Error(SIGN_IN_NEEDS_STORAGE);
            safeLocalStorage.setItem('is_admin', data.is_admin ? 'true' : 'false');

            // Unverified accounts see the check-your-email screen only when this
            // instance requires verification. A settings read that fails still shows it.
            const verification = data.email_verified === false ? await verificationSettings() : null;
            if (verification?.required) {
                setCanSendEmail(verification.canSendEmail);
                setIsAdmin(data.is_admin === true);
                setRegistrationComplete(true);
            } else {
                navigate('/dashboard');
            }
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Registration failed');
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

    const longEnough = password.length >= 8;
    const seo = (
        <SEO
            title="Sign up"
            description="Create a free opn.onl account: short links with custom aliases, branded QR codes, smart routing and first-party analytics."
            url="/register"
        />
    );

    if (registrationComplete) {
        return (
            <section className="page-frame min-h-[60vh] py-12 lg:py-24">
                {seo}
                <h1 ref={focusOnShow} tabIndex={-1} className="section-title focus:outline-none focus-visible:shadow-none">{canSendEmail ? 'Check your email' : 'Your account is created'}</h1>
                <p className="mt-4 max-w-[34em] text-lg lg:text-xl">
                    {canSendEmail ? (
                        <>
                            We sent a verification link to{' '}
                            <strong className="[overflow-wrap:anywhere]">{email}</strong>.{' '}
                            Open it to confirm that the address is yours. No email? Look in the spam folder.
                        </>
                    ) : isAdmin ? (
                        ADMIN_VERIFIES_SELF
                    ) : (
                        'This site cannot send email, so an administrator has to verify your account. Some features stay limited until then.'
                    )}
                </p>
                <button type="button" onClick={() => navigate('/dashboard')} className="button-main mt-8">
                    Continue to dashboard
                </button>
                {canSendEmail && (
                    <div className="mt-3">
                        <button type="button" onClick={handleResendVerification} disabled={resendLoading} className={quietButton}>
                            {resendLoading ? 'Sending…' : 'Resend email'}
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
                <h1 className="section-title">Create your account</h1>
                {waiting && (
                    <p className="mt-4 max-w-[30em] border-l-4 border-sand pl-4 text-lg">
                        <strong className="block truncate font-mono">{waiting.replace(/^https?:\/\//, '')}</strong>
                        waits in this browser. You can shorten it as soon as you are in.
                    </p>
                )}
                <p className="mt-4 text-lg">Free forever, with every feature.</p>
                <p className="text-lg">
                    Already have one?{' '}
                    <Link to="/login" className="text-link underline text-primary-600">Log in</Link>
                </p>
            </div>

            <form method="post" onSubmit={handleSubmit} className="max-w-xl space-y-6">
                <div>
                    <label htmlFor="email" className={label}>Email address</label>
                    <input
                        id="email" name="email" type="email" required autoComplete="email"
                        className={field}
                        value={email} onChange={(e) => setEmail(e.target.value)}
                    />
                </div>
                <div>
                    <label htmlFor="password" className={label}>Password</label>
                    <input
                        id="password" name="password" type="password" required autoComplete="new-password" minLength={8}
                        aria-describedby={password ? 'length-rule' : undefined}
                        className={field}
                        value={password} onChange={(e) => setPassword(e.target.value)}
                    />
                    {password && (
                        <p id="length-rule" className={`mt-2 flex items-center gap-2 text-base font-medium ${longEnough ? 'text-success' : 'text-faint'}`}>
                            {longEnough ? <Check className="h-5 w-5" aria-hidden="true" /> : <Circle className="h-5 w-5" aria-hidden="true" />}
                            At least 8 characters
                        </p>
                    )}
                </div>

                {error && (
                    <p role="alert" className="flex items-start gap-2 text-lg font-semibold text-danger">
                        <AlertCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                    </p>
                )}

                <div>
                    <button type="submit" disabled={loading} className="button-main w-full disabled:opacity-60">
                        {loading ? 'Creating account…' : 'Create account'}
                    </button>
                    <p className="mt-3 text-muted">
                        By creating an account you agree to our{' '}
                        <Link to="/terms" className="underline underline-offset-2 hover:text-ink">Terms</Link>{' '}and{' '}
                        <Link to="/privacy" className="underline underline-offset-2 hover:text-ink">Privacy Policy</Link>.
                    </p>
                </div>
            </form>
        </section>
    );
}
