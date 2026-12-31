import { Link, useLocation } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import Ruler from '../components/Ruler';

/** Also what a visitor gets for a short link that does not exist. */
export default function NotFound() {
  const { pathname } = useLocation();
  const measured = window.location.host + pathname;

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
      <Ruler shape="wide" address={measured} short="nothing here" className="mt-10 hidden w-full max-w-4xl lg:block" />
      <Ruler shape="folded" address={measured} short="nothing here" className="mx-auto mt-10 w-full max-w-sm lg:hidden" />
    </section>
  );
}
