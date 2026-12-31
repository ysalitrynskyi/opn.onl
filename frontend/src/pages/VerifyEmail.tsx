import { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { API_ENDPOINTS } from '../config/api';
import { stripQueryFromAddressBar } from '../utils/addressBar';
import { safeLocalStorage } from '../utils/storage';

export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('');
  // Read once: the query is cleared from the address bar below, and nothing
  // may read it again (StrictMode runs the effects twice in development).
  const [token] = useState(() => searchParams.get('token'));
  // The link usually opens in the browser that signed up, still signed in.
  const [signedIn] = useState(() => safeLocalStorage.getItem('token') !== null);
  const viewStatus = token ? status : 'error';
  const viewMessage = token ? message : 'Invalid verification link. No token provided.';

  // The token is a credential: keep it out of the address bar, history,
  // bookmarks and anything that copies the URL. The path stays.
  useEffect(() => {
    if (token) stripQueryFromAddressBar();
  }, [token]);

  useEffect(() => {
    if (!token) {
      return;
    }

    const verifyEmail = async () => {
      try {
        const response = await fetch(API_ENDPOINTS.verifyEmail, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });

        if (response.ok) {
          setStatus('success');
          setMessage('Your email has been verified successfully!');
        } else {
          const data = await response.json();
          setStatus('error');
          setMessage(data.error || 'Failed to verify email. The link may have expired.');
        }
      } catch {
        setStatus('error');
        setMessage('An error occurred. Please try again later.');
      }
    };

    verifyEmail();
  }, [token]);

  return (
    <section className="page-frame min-h-[60vh] py-12 lg:py-24">
      <Helmet>
        <title>Verify Email - opn.onl</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>

      {/* One live region around the changing text, so the outcome is read out. */}
      <div role="status">
        <h1 className="section-title">
          {viewStatus === 'loading' ? 'Verifying your email…' : viewStatus === 'success' ? 'Email verified' : 'Verification failed'}
        </h1>
        <p className="mt-4 max-w-[34em] text-lg lg:text-xl">
          {viewStatus === 'loading' ? 'Please wait while we verify your email address.' : viewMessage}
        </p>
      </div>
      {viewStatus === 'success' && (
        <Link to={signedIn ? '/dashboard' : '/login'} className="button-main mt-8">
          {signedIn ? 'Go to your links' : 'Continue to login'}
        </Link>
      )}
      {viewStatus === 'error' && (
        <>
          <Link to="/login" className="button-main mt-8">Go to login</Link>
          <p className="mt-3"><Link to="/" className="text-link text-primary-600">Go to homepage</Link></p>
        </>
      )}
    </section>
  );
}
