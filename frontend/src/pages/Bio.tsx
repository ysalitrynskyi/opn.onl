import { useEffect, useRef, useState } from 'react';
import { useParams, Link as RouterLink } from 'react-router-dom';
import { MapPin, ArrowUpRight } from 'lucide-react';
import { API_ENDPOINTS } from '../config/api';
import SEO from '../components/SEO';
import { isSafeHttpUrl } from '../utils';
import { bioThemeId, type BioThemeId } from './bioThemes';

/** Colour classes for one bio theme: the page, its quiet text and its lines. */
const BIO_LOOK: Record<BioThemeId, { page: string; quiet: string; line: string }> = {
    '': { page: 'bg-paper', quiet: 'text-muted', line: 'border-line2' },
    ink: { page: 'on-dark bg-ink text-white', quiet: 'text-white/80', line: 'border-white/40' },
    cobalt: { page: 'on-dark bg-primary-700 text-white', quiet: 'text-white/90', line: 'border-white/40' },
};

interface BioLink {
    code: string;
    short_url: string;
    label: string;
}

interface BioProfile {
    username: string;
    display_name?: string | null;
    bio?: string | null;
    website?: string | null;
    avatar_url?: string | null;
    location?: string | null;
    theme?: string | null;
    links: BioLink[];
}

export default function Bio() {
    const params = useParams<{ username?: string; code?: string }>();
    const raw = params.username ?? params.code ?? '';
    const username = raw.startsWith('@') ? raw.slice(1) : raw;
    const [profile, setProfile] = useState<BioProfile | null>(null);
    const [loading, setLoading] = useState(true);
    // Only a 404 means there is no such page; anything else is worth another try.
    const [error, setError] = useState<'missing' | 'failed' | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [avatarFailed, setAvatarFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(API_ENDPOINTS.bioPublic(username || ''));
                if (cancelled) return;
                if (res.ok) {
                    setProfile(await res.json());
                    setError(null);
                } else {
                    setError(res.status === 404 ? 'missing' : 'failed');
                }
            } catch {
                if (!cancelled) setError('failed');
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [username, attempt]);

    // Safari on a phone paints the strips behind its own bars in the colour of
    // the body, not of the page that fills it.
    const sheet = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!sheet.current) return;
        document.body.style.backgroundColor = getComputedStyle(sheet.current).backgroundColor;
        return () => { document.body.style.backgroundColor = ''; };
    }, [profile]);

    if (loading) {
        return <p role="status" className="page-frame min-h-[60vh] py-12 text-lg text-muted lg:py-24">Loading the page…</p>;
    }

    if (error === 'failed') {
        return (
            <section className="page-frame min-h-[60vh] py-12 lg:py-24">
                <SEO title="Page not loaded" noIndex={true} />
                <h1 className="section-title">This page could not be loaded</h1>
                <p className="mt-4 text-lg lg:text-xl">Please try again in a moment.</p>
                <button type="button" onClick={() => { setLoading(true); setAttempt(attempt + 1); }} className="button-main mt-8">Try again</button>
            </section>
        );
    }

    if (error || !profile) {
        return (
            <section className="page-frame min-h-[60vh] py-12 lg:py-24">
                <SEO title="Profile not found" description="This profile could not be found." noIndex={true} />
                <h1 className="section-title">Profile not found</h1>
                <p className="mt-4 text-lg lg:text-xl">This profile doesn't exist or isn't public.</p>
                <RouterLink to="/" className="button-main mt-8">Go to homepage</RouterLink>
            </section>
        );
    }

    const name = profile.display_name || `@${profile.username}`;
    const initial = name.replace('@', '').charAt(0).toUpperCase() || '?';
    const theme = bioThemeId(profile.theme);
    const look = BIO_LOOK[theme];

    return (
        <div ref={sheet} data-bio-theme={theme || 'light'} className={`min-h-screen ${look.page}`}>
            {/* Bio pages are not indexed by default — they're public only to those
                who have the link. */}
            <SEO
                title={name}
                description={profile.bio || `${name} on opn.onl`}
                url={`/@${profile.username}`}
                noIndex={true}
            />
            <div className="mx-auto w-[min(90%,40rem)] py-10 lg:py-16">
                {isSafeHttpUrl(profile.avatar_url) && !avatarFailed ? (
                    <img
                        src={API_ENDPOINTS.bioAvatar(profile.avatar_url!)}
                        alt={name}
                        className="h-24 w-24 rounded-full object-cover"
                        onError={() => setAvatarFailed(true)}
                    />
                ) : (
                    <div aria-hidden="true" className="flex h-24 w-24 items-center justify-center rounded-full bg-sand font-display text-4xl font-extrabold text-ink">
                        {initial}
                    </div>
                )}
                <h1 className="section-title mt-5 [overflow-wrap:anywhere]">{name}</h1>
                {profile.bio && <p className="mt-3 text-lg leading-snug [overflow-wrap:anywhere] lg:text-xl">{profile.bio}</p>}
                <div className={`mt-2 flex flex-wrap items-center gap-x-6 text-lg ${look.quiet}`}>
                    {profile.location && (
                        <span className="inline-flex min-h-11 items-center gap-1.5">
                            <MapPin className="h-5 w-5 shrink-0" aria-hidden="true" /> {profile.location}
                        </span>
                    )}
                    {isSafeHttpUrl(profile.website) && (
                        <a href={profile.website!} target="_blank" rel="noopener noreferrer" className="text-link">
                            Website
                        </a>
                    )}
                </div>

                {profile.links.length === 0 ? (
                    <p className="mt-8 text-lg">No links yet.</p>
                ) : (
                    <ul className="mt-8 border-t-2 border-current">
                        {profile.links.map((l) => (
                            <li key={l.code} className={`border-b ${look.line}`}>
                                <a
                                    href={l.short_url}
                                    rel="noopener"
                                    className="flex min-h-16 items-center justify-between gap-4 py-3 text-xl font-bold leading-snug underline-offset-4 hover:underline"
                                >
                                    <span className="min-w-0 [overflow-wrap:anywhere]">{l.label}</span>
                                    <ArrowUpRight className="h-6 w-6 shrink-0" aria-hidden="true" />
                                </a>
                            </li>
                        ))}
                    </ul>
                )}

                <p className={`mt-10 flex flex-wrap gap-x-6 ${look.quiet}`}>
                    <RouterLink to="/" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">Powered by opn.onl</RouterLink>
                    <RouterLink to="/privacy" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">Privacy</RouterLink>
                </p>
            </div>
        </div>
    );
}
