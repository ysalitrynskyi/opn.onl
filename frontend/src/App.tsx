import { Routes, Route, useLocation, useParams } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { Suspense, lazy, type ComponentType } from 'react';
import ErrorBoundary from './components/ErrorBoundary';
import Layout from './components/Layout';
import ScrollToTop from './components/ScrollToTop';
import { ToastContainer } from './components/Toast';
import ConsentBanner from './components/ConsentBanner';
import Home from './pages/Home';
import Login from './pages/Login';
import Register from './pages/Register';
import NotFound from './pages/NotFound';
// Marketing pages — eager imports so they prerender to full static HTML (SEO).
// Lazy routes only render the Layout shell during prerender; eager ones don't.
import Features from './pages/Features';
import Pricing from './pages/Pricing';
import About from './pages/About';
import Privacy from './pages/Privacy';
import Terms from './pages/Terms';
import Contact from './pages/Contact';
import Faq from './pages/Faq';
import Docs from './pages/Docs';
import Developers from './pages/Developers';
import { pageLoaded } from './utils/newRelease';

// Lazy-load heavier auth / app / dynamic pages (not prerendered)
const page = (load: () => Promise<{ default: ComponentType }>) =>
  lazy(() => load().then((loaded) => { pageLoaded(); return loaded; }));

const Dashboard = page(() => import('./pages/Dashboard'));
const Overview = page(() => import('./pages/Overview'));
const Analytics = page(() => import('./pages/Analytics'));
const Settings = page(() => import('./pages/Settings'));
const Organizations = page(() => import('./pages/Organizations'));
const PasswordPrompt = page(() => import('./pages/PasswordPrompt'));
const VerifyEmail = page(() => import('./pages/VerifyEmail'));
const Preview = page(() => import('./pages/Preview'));
const ForgotPassword = page(() => import('./pages/ForgotPassword'));
const ResetPassword = page(() => import('./pages/ResetPassword'));
const Admin = page(() => import('./pages/Admin'));
const Redirect = page(() => import('./pages/Redirect'));
const Bio = page(() => import('./pages/Bio'));

// `compilePath` only treats `/:` as a param, so `@:username` matched the
// literal path "/@:username" and /@someone fell through to the short-link
// route. A code cannot contain '@', so this split is unambiguous.
function ShortLinkRoute() {
  const { code } = useParams();
  if (code?.startsWith('@')) return <Bio />;
  return <Redirect />;
}

// Loading fallback component
function PageLoader() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center">
      <p role="status" className="text-lg text-muted">Loading…</p>
    </div>
  );
}

function App() {
  const { pathname } = useLocation();

  return (
    <HelmetProvider>
      <ErrorBoundary resetKey={pathname}>
        <ScrollToTop />
        <ToastContainer />
        <ConsentBanner />
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="login" element={<Login />} />
              <Route path="register" element={<Register />} />
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="overview" element={<Overview />} />
              <Route path="analytics/:id" element={<Analytics />} />
              <Route path="settings" element={<Settings />} />
              <Route path="organizations" element={<Organizations />} />
              <Route path="password/:code" element={<PasswordPrompt />} />
              <Route path="features" element={<Features />} />
              <Route path="pricing" element={<Pricing />} />
              <Route path="about" element={<About />} />
              <Route path="privacy" element={<Privacy />} />
              <Route path="terms" element={<Terms />} />
              <Route path="contact" element={<Contact />} />
              <Route path="faq" element={<Faq />} />
              <Route path="docs" element={<Docs />} />
              <Route path="developers" element={<Developers />} />
              <Route path="verify-email" element={<VerifyEmail />} />
              <Route path="forgot-password" element={<ForgotPassword />} />
              <Route path="reset-password" element={<ResetPassword />} />
              <Route path="admin" element={<Admin />} />
              {/* Safe-link interstitial: the backend 302s opted-in links here so
                  the SPA can show the "you're leaving" screen before continuing. */}
              <Route path="r/:code" element={<Redirect />} />
              <Route path=":code+" element={<Preview />} />
              {/* Explicit /404 so Redirect's navigate('/404') renders NotFound
                  cleanly instead of leaving a fake /404 in the URL bar. */}
              <Route path="404" element={<NotFound />} />
              <Route path=":code" element={<ShortLinkRoute />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </HelmetProvider>
  );
}

export default App;
