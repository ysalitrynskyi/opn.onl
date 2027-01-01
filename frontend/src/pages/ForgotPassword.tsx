import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { API_ENDPOINTS, responseError } from '../config/api';

/** The form is gone once this heading appears, so focus moves to it. */
const focusOnShow = (heading: HTMLHeadingElement | null) => heading?.focus();

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('loading');

    try {
      const response = await fetch(API_ENDPOINTS.forgotPassword, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });

      if (!response.ok) {
        // The generic answer is only for a request that was accepted. A 429
        // means no email was requested at all, and saying "check your email"
        // would send the person to wait for one that is not coming.
        setStatus('error');
        setMessage(
          response.status === 429
            ? 'Too many attempts. Please wait a few minutes and try again.'
            : await responseError(response, 'We could not process your request. Please try again later.')
        );
        return;
      }

      const data = await response.json();
      setStatus('success');
      setMessage(data.message || 'If an account exists, a password reset email has been sent.');
    } catch {
      setStatus('error');
      setMessage('An error occurred. Please try again later.');
    }
  };

  return (
    <section className="page-frame grid min-h-[60vh] content-start gap-x-[7%] gap-y-8 py-10 lg:grid-cols-2 lg:py-24">
      <Helmet>
        <title>Forgot Password - opn.onl</title>
        <meta name="description" content="Reset your opn.onl password" />
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>

      {status === 'success' ? (
        <div>
          <h1 ref={focusOnShow} tabIndex={-1} className="section-title focus:outline-none focus-visible:shadow-none">Check your email</h1>
          <p className="mt-4 text-lg lg:text-xl">{message}</p>
          <Link to="/login" className="button-main mt-8">Return to login</Link>
        </div>
      ) : (
        <>
          <div>
            <h1 className="section-title">Forgot your password?</h1>
            <p className="mt-4 max-w-[28em] text-lg">Enter your email address and we'll send you a link to reset your password.</p>
            <Link to="/login" className="text-link mt-2 text-primary-600">Back to login</Link>
          </div>

          <form method="post" onSubmit={handleSubmit} className="max-w-xl space-y-6">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-lg font-semibold">Email address</label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="block min-h-[3.25rem] w-full rounded-lg border border-faint px-4 text-lg"
              />
            </div>

            {status === 'error' && (
              <p role="alert" className="flex items-start gap-2 text-lg font-semibold text-danger">
                <AlertCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{message}</span>
              </p>
            )}

            <button type="submit" disabled={status === 'loading'} className="button-main w-full disabled:opacity-60">
              {status === 'loading' ? 'Sending…' : 'Send reset link'}
            </button>
          </form>
        </>
      )}
    </section>
  );
}
