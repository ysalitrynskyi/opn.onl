import { useEffect, useState } from 'react';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { API_ENDPOINTS } from '../config/api';
import { stripQueryFromAddressBar } from '../utils/addressBar';

const label = 'mb-1.5 block text-lg font-semibold';
const field = 'block min-h-[3.25rem] w-full rounded-lg border border-faint px-4 text-lg';

/** The form is gone once this heading appears, so focus moves to it. */
const focusOnShow = (heading: HTMLHeadingElement | null) => heading?.focus();

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  // Read once: the query is cleared from the address bar below, and the
  // submit handler must still have the token (StrictMode runs effects twice).
  const [token] = useState(() => searchParams.get('token'));

  // The token is a credential: keep it out of the address bar, history,
  // bookmarks and anything that copies the URL. The path stays.
  useEffect(() => {
    if (token) stripQueryFromAddressBar();
  }, [token]);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (password !== confirmPassword) {
      setStatus('error');
      setMessage('Passwords do not match');
      return;
    }

    if (password.length < 8) {
      setStatus('error');
      setMessage('Password must be at least 8 characters');
      return;
    }

    setStatus('loading');

    try {
      const response = await fetch(API_ENDPOINTS.resetPassword, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });

      if (response.ok) {
        setStatus('success');
        setMessage('Your password has been reset successfully!');
        setTimeout(() => navigate('/login'), 3000);
      } else {
        const data = await response.json();
        setStatus('error');
        setMessage(data.error || 'Failed to reset password. The link may have expired.');
      }
    } catch {
      setStatus('error');
      setMessage('An error occurred. Please try again later.');
    }
  };

  const head = (
    <Helmet>
      <title>Reset Password - opn.onl</title>
      <meta name="robots" content="noindex, nofollow" />
    </Helmet>
  );

  if (!token || status === 'success') {
    return (
      <section className="page-frame min-h-[60vh] py-12 lg:py-24">
        {head}
        {token ? (
          <>
            <h1 ref={focusOnShow} tabIndex={-1} className="section-title focus:outline-none focus-visible:shadow-none">Password reset!</h1>
            <p className="mt-4 text-lg lg:text-xl">{message} You will be taken to the login page in a moment.</p>
            <Link to="/login" className="button-main mt-8">Go to login</Link>
          </>
        ) : (
          <>
            <h1 className="section-title">Invalid link</h1>
            <p className="mt-4 text-lg lg:text-xl">This password reset link is invalid or has expired.</p>
            <Link to="/forgot-password" className="button-main mt-8">Request new link</Link>
          </>
        )}
      </section>
    );
  }

  return (
    <section className="page-frame grid gap-x-[7%] gap-y-8 py-10 lg:grid-cols-2 lg:py-24">
      {head}
      <div>
        <h1 className="section-title">Reset your password</h1>
        <p className="mt-4 text-lg">Enter your new password below.</p>
      </div>

      <form method="post" onSubmit={handleSubmit} className="max-w-xl space-y-6">
        <div>
          <label htmlFor="password" className={label}>New password</label>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              className={`${field} pr-14`}
              aria-describedby="password-requirements"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 inline-flex w-[3.25rem] items-center justify-center"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-6 w-6" aria-hidden="true" /> : <Eye className="h-6 w-6" aria-hidden="true" />}
            </button>
          </div>
          <p id="password-requirements" className="mt-2 text-muted">Must be at least 8 characters</p>
        </div>

        <div>
          <label htmlFor="confirmPassword" className={label}>Confirm password</label>
          <input
            id="confirmPassword"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            className={field}
          />
        </div>

        {status === 'error' && (
          <p role="alert" className="flex items-start gap-2 text-lg font-semibold text-danger">
            <AlertCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{message}</span>
          </p>
        )}

        <button type="submit" disabled={status === 'loading'} className="button-main w-full disabled:opacity-60">
          {status === 'loading' ? 'Resetting…' : 'Reset password'}
        </button>
      </form>
    </section>
  );
}
