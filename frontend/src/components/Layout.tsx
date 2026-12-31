import { useState } from 'react';
import { Link, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import Logo from './Logo';
import { safeLocalStorage } from '../utils/storage';

const GITHUB = 'https://github.com/ysalitrynskyi/opn.onl';

const footerLink = 'inline-flex min-h-11 items-center underline-offset-4 hover:underline';
const footerLinks = [
    ['Features', '/features'],
    ['Pricing', '/pricing'],
    ['Developers', '/developers'],
    ['Docs', '/docs'],
    ['FAQ', '/faq'],
    ['About', '/about'],
    ['Contact', '/contact'],
    ['Privacy', '/privacy'],
    ['Terms', '/terms'],
];

export default function Layout() {
    const navigate = useNavigate();
    const location = useLocation();
    // Read during render on every page, public ones included: this must not
    // throw when the browser blocks site storage (the visitor is then signed out).
    const token = safeLocalStorage.getItem('token');
    const isAdmin = safeLocalStorage.getItem('is_admin') === 'true';
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    // A profile page belongs to the person on it: no menu, no sign-up, no footer.
    const bare = location.pathname.startsWith('/@');


    const handleLogout = () => {
        safeLocalStorage.removeItem('token');
        safeLocalStorage.removeItem('is_admin');
        setMobileMenuOpen(false);
        navigate('/login');
    };

    const handleLayoutClick = (e: React.MouseEvent<HTMLDivElement>) => {
        if ((e.target as HTMLElement).closest('a')) {
            setMobileMenuOpen(false);
        }
    };

    // Choosing the page that is already open loads it afresh.
    const reloadIfOpen = (href: string) => (e: React.MouseEvent) => {
        if (location.pathname === href) {
            e.preventDefault();
            window.location.reload();
        }
    };

    const siteLinks = [
        { href: '/features', label: 'Features' },
        { href: '/pricing', label: 'Pricing' },
        { href: '/developers', label: 'Developers' },
        { href: '/docs', label: 'Docs' },
        { href: '/faq', label: 'FAQ' },
    ];
    const appLinks = [
        { href: '/dashboard', label: 'Links' },
        { href: '/overview', label: 'Overview' },
        { href: '/organizations', label: 'Teams' },
        { href: '/settings', label: 'Settings' },
        ...(isAdmin ? [{ href: '/admin', label: 'Admin panel' }] : []),
    ];
    const navLinks = token ? appLinks : siteLinks;

    const navLink = ({ href, label }: { href: string; label: string }, className: string) => (
        <Link
            key={href}
            to={href}
            onClick={href === '/dashboard' || href === '/overview' ? reloadIfOpen(href) : undefined}
            aria-current={location.pathname === href ? 'page' : undefined}
            className={`${className} underline-offset-8 decoration-2 hover:underline aria-[current=page]:underline aria-[current=page]:decoration-sand`}
        >
            {label}
        </Link>
    );

    return (
        <div className="min-h-screen flex flex-col bg-paper" onClick={handleLayoutClick}>
            {/* First stop for keyboard users: past the header and its nav. */}
            <a
                href="#main-content"
                className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink focus:shadow-lift"
            >
                Skip to content
            </a>
            {!bare && <header className="on-dark sticky top-0 z-50 bg-primary-600 text-white">
                <div className="page-frame flex h-16 items-center gap-2 lg:h-20">
                    <Link to="/" className="mr-auto flex min-h-11 items-center">
                        <Logo inverted />
                    </Link>

                    <nav aria-label="Main" className="hidden lg:flex items-center gap-2">
                        {navLinks.map(link => navLink(link, 'inline-flex min-h-11 items-center px-3 font-semibold'))}
                    </nav>

                    {token ? (
                        <button
                            onClick={handleLogout}
                            className="hidden lg:inline-flex min-h-11 items-center px-3 font-semibold underline-offset-8 hover:underline"
                        >
                            Log out
                        </button>
                    ) : (
                        <>
                            <Link to="/login" className="hidden lg:inline-flex min-h-11 items-center px-3 font-semibold underline-offset-8 hover:underline">
                                Log in
                            </Link>
                            <Link to="/register" className="ml-1 inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-sand px-4 font-bold text-ink hover:bg-sand-light lg:px-5">
                                Sign up
                            </Link>
                        </>
                    )}

                    <button
                        onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                        aria-label="Toggle menu"
                        aria-expanded={mobileMenuOpen}
                        aria-controls="mobile-menu"
                        className="-mr-2.5 inline-flex h-11 w-11 items-center justify-center lg:hidden"
                    >
                        {mobileMenuOpen ? <X className="h-7 w-7" aria-hidden="true" /> : <Menu className="h-7 w-7" aria-hidden="true" />}
                    </button>
                </div>

                {mobileMenuOpen && (
                    <nav id="mobile-menu" aria-label="Menu" className="page-frame max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-white/30 pb-5 pt-2 lg:hidden">
                        {navLinks.map(link => navLink(link, 'flex min-h-12 items-center text-lg font-semibold'))}
                        {token ? (
                            <button onClick={handleLogout} className="flex min-h-12 w-full items-center text-lg font-semibold">
                                Log out
                            </button>
                        ) : (
                            <Link to="/login" className="flex min-h-12 items-center text-lg font-semibold">Log in</Link>
                        )}
                        <a href={GITHUB} target="_blank" rel="noreferrer" className="flex min-h-12 items-center text-lg font-semibold">
                            View on GitHub
                        </a>
                    </nav>
                )}
            </header>}

            {/* tabIndex -1 so the skip link moves focus here, not just the scroll
                position; no focus ring on the whole page region. */}
            <main id="main-content" tabIndex={-1} className="flex-grow focus:outline-none focus-visible:shadow-none">
                <Outlet />
            </main>

            {!bare && <footer className="on-dark bg-ink text-white">
                <div className="page-frame flex flex-col gap-x-12 gap-y-6 py-10 lg:flex-row lg:items-start">
                    <div className="lg:mr-auto">
                        <Logo inverted />
                        <p className="mt-3 text-white/80">© {new Date().getFullYear()} opn.onl, AGPL-3.0</p>
                    </div>
                    <nav aria-label="Footer" className="flex flex-wrap gap-x-7 lg:justify-end xl:gap-x-6">
                        {footerLinks.map(([label, href]) => (
                            <Link key={href} to={href} className={footerLink}>{label}</Link>
                        ))}
                        <a href={GITHUB} target="_blank" rel="noreferrer" className={footerLink}>GitHub</a>
                        <a href="https://github.com/sponsors/ysalitrynskyi" target="_blank" rel="noreferrer" className={footerLink}>Sponsor</a>
                    </nav>
                </div>
            </footer>}
        </div>
    );
}
