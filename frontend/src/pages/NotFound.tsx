import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';

/** Also what a visitor gets for a short link that does not exist. */
export default function NotFound() {
  return (
    <section className="page-frame min-h-[60vh] py-12 lg:py-24">
      <Helmet>
        <title>Page Not Found - opn.onl</title>
        <meta name="description" content="The page you're looking for doesn't exist or has been moved." />
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      <h1 className="section-title">Page not found</h1>
      <p className="mt-4 max-w-[34em] text-lg lg:text-xl">
        There is no page or short link at this address. It may have been deleted, or the address may have a typing mistake.
      </p>
      <Link to="/" className="button-main mt-8">Go to homepage</Link>
      <p className="mt-3">
        <button type="button" onClick={() => window.history.back()} className="text-link text-primary-600" aria-label="Go back to previous page">
          Go back
        </button>
      </p>
    </section>
  );
}
