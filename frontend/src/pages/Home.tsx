import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { API_ENDPOINTS, SessionExpiredError, authFetch, shortLinkHost } from '../config/api';
import SEO from '../components/SEO';
import Ruler from '../components/Ruler';
import { savePendingUrl } from '../utils/pendingUrl';
import { addressProblem, withScheme } from '../utils/withScheme';
import { safeLocalStorage } from '../utils/storage';

// https://opn.onl/ as a QR code, 25 x 25, error correction M.
const QR_OPN_ONL = 'M0 0h7v1h-7zM9 0h4v1h-4zM15 0h2v1h-2zM18 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM11 1h2v1h-2zM18 1h1v1h-1zM24 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM8 2h1v1h-1zM10 2h3v1h-3zM14 2h1v1h-1zM16 2h1v1h-1zM18 2h1v1h-1zM20 2h3v1h-3zM24 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM8 3h2v1h-2zM11 3h1v1h-1zM18 3h1v1h-1zM20 3h3v1h-3zM24 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM8 4h1v1h-1zM10 4h6v1h-6zM18 4h1v1h-1zM20 4h3v1h-3zM24 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM8 5h2v1h-2zM11 5h1v1h-1zM13 5h4v1h-4zM18 5h1v1h-1zM24 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h7v1h-7zM8 7h1v1h-1zM11 7h1v1h-1zM13 7h1v1h-1zM16 7h1v1h-1zM0 8h1v1h-1zM2 8h5v1h-5zM11 8h1v1h-1zM14 8h1v1h-1zM18 8h5v1h-5zM1 9h2v1h-2zM4 9h2v1h-2zM8 9h4v1h-4zM17 9h1v1h-1zM19 9h1v1h-1zM23 9h1v1h-1zM0 10h1v1h-1zM3 10h4v1h-4zM10 10h1v1h-1zM15 10h1v1h-1zM18 10h4v1h-4zM23 10h2v1h-2zM0 11h4v1h-4zM5 11h1v1h-1zM9 11h1v1h-1zM11 11h1v1h-1zM14 11h3v1h-3zM18 11h3v1h-3zM24 11h1v1h-1zM1 12h1v1h-1zM3 12h1v1h-1zM5 12h2v1h-2zM8 12h2v1h-2zM17 12h2v1h-2zM20 12h1v1h-1zM22 12h3v1h-3zM0 13h1v1h-1zM2 13h1v1h-1zM7 13h1v1h-1zM12 13h3v1h-3zM16 13h1v1h-1zM19 13h1v1h-1zM21 13h1v1h-1zM23 13h1v1h-1zM0 14h1v1h-1zM3 14h2v1h-2zM6 14h3v1h-3zM10 14h1v1h-1zM13 14h3v1h-3zM17 14h1v1h-1zM19 14h3v1h-3zM23 14h2v1h-2zM0 15h1v1h-1zM2 15h2v1h-2zM9 15h2v1h-2zM12 15h2v1h-2zM16 15h1v1h-1zM19 15h2v1h-2zM24 15h1v1h-1zM0 16h1v1h-1zM3 16h1v1h-1zM5 16h2v1h-2zM9 16h1v1h-1zM12 16h1v1h-1zM14 16h1v1h-1zM16 16h5v1h-5zM22 16h1v1h-1zM8 17h3v1h-3zM15 17h2v1h-2zM20 17h2v1h-2zM0 18h7v1h-7zM9 18h4v1h-4zM16 18h1v1h-1zM18 18h1v1h-1zM20 18h1v1h-1zM22 18h3v1h-3zM0 19h1v1h-1zM6 19h1v1h-1zM8 19h1v1h-1zM10 19h2v1h-2zM14 19h1v1h-1zM16 19h1v1h-1zM20 19h2v1h-2zM24 19h1v1h-1zM0 20h1v1h-1zM2 20h3v1h-3zM6 20h1v1h-1zM8 20h1v1h-1zM10 20h2v1h-2zM15 20h6v1h-6zM22 20h1v1h-1zM24 20h1v1h-1zM0 21h1v1h-1zM2 21h3v1h-3zM6 21h1v1h-1zM8 21h3v1h-3zM12 21h3v1h-3zM16 21h1v1h-1zM18 21h1v1h-1zM20 21h5v1h-5zM0 22h1v1h-1zM2 22h3v1h-3zM6 22h1v1h-1zM8 22h1v1h-1zM10 22h1v1h-1zM13 22h2v1h-2zM16 22h1v1h-1zM21 22h2v1h-2zM24 22h1v1h-1zM0 23h1v1h-1zM6 23h1v1h-1zM10 23h1v1h-1zM12 23h2v1h-2zM15 23h3v1h-3zM19 23h3v1h-3zM24 23h1v1h-1zM0 24h7v1h-7zM8 24h1v1h-1zM12 24h1v1h-1zM14 24h1v1h-1zM19 24h6v1h-6z';

const withoutScheme = (address: string) => address.trim().replace(/^https?:\/\//i, '');

// One example runs through the whole page.
const EXAMPLE = 'https://mayachen.example/workshops/spring-glazing-weekend?utm_source=newsletter&utm_medium=email';

const ABILITIES = [
    ['Its own ending', 'You choose the words after the slash, like /spring-glaze.'],
    ['A password', 'The link asks for it before it opens.'],
    ['A start and an end date', 'It opens on one day and closes on another.'],
    ['A click limit', 'It closes after the number of clicks you set.'],
    ['A QR code', 'Every link has one, as PNG or SVG, in your color.'],
    ['Statistics', 'Clicks by day, country, device and referring site. We never sell them.'],
];

const COMMANDS = `git clone https://github.com/ysalitrynskyi/opn.onl
cd opn.onl
cp .env.example .env
docker compose up -d`;

export default function Home() {
    const [url, setUrl] = useState('');
    const [shortUrl, setShortUrl] = useState('');
    const [loading, setLoading] = useState(false);
    const [copied, setCopied] = useState<'link' | 'commands' | null>(null);
    const [error, setError] = useState('');
    const navigate = useNavigate();
    const signedIn = safeLocalStorage.getItem('token') !== null;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const address = withScheme(url);
        const problem = addressProblem(address);
        setError(problem);
        setShortUrl('');
        if (problem) return;

        const token = safeLocalStorage.getItem('token');
        if (!token) {
            // Nothing asks the server before sign-up, and an address it would
            // refuse is not carried over. Say why here, in the server's words.
            if (!/^https?:/i.test(address)) return setError('URL must use http or https protocol');
            if (address.length > 2048) return setError('URL is too long (max 2048 characters)');
        }
        setLoading(true);
        if (!token) {
            savePendingUrl(address);
            navigate('/register');
            return;
        }

        try {
            const res = await authFetch(API_ENDPOINTS.links, {
                method: 'POST',
                body: JSON.stringify({ original_url: address }),
            });
            const data = await res.json();
            if (res.ok) {
                setShortUrl(data.short_url);
            } else {
                // A 429's `error` is always "Too many requests". The sentence
                // that says which limit ran out is `message`.
                setError(
                    (typeof data.message === 'string' && data.message) || data.error || 'Failed to create link',
                );
            }
        } catch (err) {
            if (err instanceof SessionExpiredError) {
                // The stored token was rejected (expired or revoked). authFetch
                // has cleared it and is sending the visitor to /login; carry
                // the URL over so signing in again does not lose it.
                savePendingUrl(address);
                setError(err.message);
            } else {
                setError('Network error. Please try again.');
            }
        } finally {
            setLoading(false);
        }
    };

    const copy = async (what: 'link' | 'commands', text: string) => {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            // No clipboard here; the text can still be selected.
            return;
        }
        setCopied(what);
        setTimeout(() => setCopied(null), 2000);
    };

    // The ruler prints what is in the field, once there is enough of it.
    const typed = url.trim().length > 3;
    const printed = typed ? url : EXAMPLE;
    const host = shortLinkHost();
    const cover = shortUrl ? shortUrl.replace(/^https?:\/\//, '') : `${host}/${typed ? 'your-ending' : 'spring-glaze'}`;

    const measure = `${withoutScheme(printed).length} characters, folded to ${cover.length}`;

    return (
        <>
            <SEO />

            {/* No entrance animation here: the first screen is the largest paint on
                a phone, and it is prerendered. */}
            <section className="ruler-scene on-dark overflow-clip bg-primary-600 text-white">
                <div className="page-frame relative pb-12 pt-6 sm:pt-10 lg:pb-20 lg:pt-[clamp(1.5rem,5vh,4.5rem)] low:pb-8 low:pt-2">
                    <h1 className="text-[clamp(2.75rem,14.2vw,5rem)] leading-[0.97] lg:whitespace-nowrap lg:text-[min(8vw,8.4rem)] lg:leading-none low:text-[4.5rem]">
                        Make a long <br className="lg:hidden" />address <span className="text-sand">short.</span>
                    </h1>

                    <div className="lg:relative lg:mt-[4.2vw] low:mt-1">
                        <Ruler shape="wide" address={printed} short={cover} measure={measure} className="hidden w-full lg:block" />

                        <div className="mt-5 max-w-xl lg:absolute lg:bottom-[2%] lg:left-0 lg:mt-0 lg:w-[53%] lg:max-w-none">
                            <p className="text-lg leading-snug sm:text-xl lg:max-w-[30em] lg:text-[clamp(1.2rem,1.65vw,1.75rem)]">
                                opn.onl is an open-source link shortener. Use it here with a free account, or run it on your own server.
                            </p>

                            <form method="post" onSubmit={handleSubmit} className="mt-5">
                                <div className="flex gap-1 rounded-2xl bg-white p-1.5">
                                    <label htmlFor="url-input" className="sr-only">URL to shorten</label>
                                    <input
                                        id="url-input"
                                        type="text"
                                        inputMode="url"
                                        autoComplete="off"
                                        autoCapitalize="off"
                                        spellCheck={false}
                                        placeholder="Paste a long address"
                                        aria-describedby="shorten-note"
                                        aria-invalid={error ? true : undefined}
                                        className="min-h-[3.25rem] min-w-0 flex-1 rounded-lg px-3 text-lg max-[359px]:px-2 max-[359px]:text-base"
                                        value={url}
                                        onChange={(e) => setUrl(e.target.value)}
                                        required
                                    />
                                    <button
                                        type="submit"
                                        disabled={loading}
                                        className="min-h-[3.25rem] rounded-lg bg-ink px-5 text-lg font-bold text-white hover:bg-primary-900 disabled:opacity-80 max-[359px]:px-3 max-[359px]:text-base sm:px-8"
                                    >
                                        {loading ? 'Shortening…' : 'Shorten'}
                                    </button>
                                </div>
                            </form>

                            {shortUrl && (
                                <div role="status" className="mt-3 flex items-center gap-3 rounded-2xl bg-sand p-1.5 pl-4 text-ink">
                                    <a href={shortUrl} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono font-bold underline-offset-4 hover:underline">{shortUrl}</a>
                                    <button type="button" onClick={() => copy('link', shortUrl)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-ink px-4 font-bold text-white">
                                        {copied === 'link' ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
                                        {copied === 'link' ? 'Copied' : 'Copy'}
                                    </button>
                                </div>
                            )}
                            {error && (
                                <p role="alert" className="mt-3 rounded-2xl bg-white px-4 py-3 font-semibold text-danger">{error}</p>
                            )}

                            <p id="shorten-note" className="mt-3 text-base leading-snug">
                                {!signedIn && 'The address waits in this browser while you sign up. '}
                                By shortening a link you accept our{' '}
                                <Link to="/terms" className="underline underline-offset-2">Terms</Link>{' '}and{' '}
                                <Link to="/privacy" className="underline underline-offset-2">Privacy Policy</Link>.
                            </p>
                        </div>

                        <Ruler shape="folded" address={printed} short={cover} measure={measure} className="ruler-folded mx-auto mt-4 w-full max-w-[34rem] lg:hidden" />
                    </div>
                </div>
            </section>

            <section className="page-frame grid gap-x-[7%] gap-y-10 py-16 lg:grid-cols-[5fr_7fr] lg:py-28">
                <div>
                    <h2 className="section-title">What one link can do</h2>
                    <p className="mt-5 max-w-[26em] text-lg text-muted lg:text-xl">
                        The short link above can carry all of this. You choose the ending when you make the link; the rest can change later.
                    </p>
                    <div className="mt-9 flex items-center gap-6">
                        <svg viewBox="0 0 25 25" role="img" aria-label="QR code for opn.onl" shapeRendering="crispEdges" className="w-32 shrink-0 text-ink lg:w-40">
                            <path fill="currentColor" d={QR_OPN_ONL} />
                        </svg>
                        <p className="max-w-[12em] text-muted">Point a phone at this one. It opens opn.onl.</p>
                    </div>
                </div>

                <dl className="border-t-2 border-ink">
                    {ABILITIES.map(([name, what]) => (
                        <div key={name} className="grid gap-x-8 items-baseline gap-y-1 border-b border-line2 py-5 sm:grid-cols-[4fr_5fr]">
                            <dt className="font-display text-xl font-extrabold tracking-tight [font-stretch:88%] lg:text-2xl">{name}</dt>
                            <dd className="text-lg leading-snug">{what}</dd>
                        </div>
                    ))}
                </dl>
                <Link to="/features" className="text-link lg:col-start-2 lg:-mt-6">See every feature</Link>
            </section>

            <section className="on-dark bg-ink text-white">
                <div className="page-frame grid gap-x-[7%] gap-y-10 border-b border-white/40 py-16 lg:grid-cols-[5fr_7fr] lg:py-28">
                    <div>
                        <h2 className="section-title">Run it yourself</h2>
                        <p className="mt-5 max-w-[28em] text-lg lg:text-xl">
                            Docker Compose starts everything: the Rust server, the web pages, PostgreSQL and Redis.
                            Put your own passwords, addresses and tunnel token in the .env file first. Your links and your numbers then stay on your machine.
                        </p>
                        <a href="https://github.com/ysalitrynskyi/opn.onl" target="_blank" rel="noreferrer" className="text-link mt-4 text-sand">
                            Read the setup guide
                        </a>
                    </div>
                    <div className="min-w-0">
                        <pre tabIndex={0} aria-label="Setup commands" role="region" className="overflow-x-auto border-t border-white/40 pb-2 pt-5 font-mono text-sm leading-8 lg:text-lg lg:leading-9">{COMMANDS}</pre>
                        <button type="button" onClick={() => copy('commands', COMMANDS)} className="mt-4 inline-flex min-h-11 items-center gap-2 font-bold text-sand underline-offset-4 hover:underline">
                            {copied === 'commands' ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
                            {copied === 'commands' ? 'Copied' : 'Copy the commands'}
                        </button>
                        <div className="mt-8 border-t border-white/40 pt-6">
                            <h3 className="text-xl lg:text-2xl">For your own programs</h3>
                            <p className="mt-2 max-w-[34em] text-lg">
                                Make and change links through the API with a key from your settings. With the MCP server an AI assistant can do it for you.
                            </p>
                            <Link to="/developers" className="text-link mt-2 text-sand">Read the developer pages</Link>
                        </div>
                    </div>
                </div>
            </section>
        </>
    );
}
