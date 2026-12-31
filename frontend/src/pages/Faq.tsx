import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import PageHead from '../components/PageHead';
import SEO from '../components/SEO';
import { API_ENDPOINTS } from '../config/api';
import { pluralize } from '../utils/plural';

// Same default as Privacy.tsx. The page is prerendered once for every
// deployment, so the static HTML quotes 30 days and the instance's own
// window replaces it once /auth/settings answers. null means the sweep is off.
const DEFAULT_PURGE_DAYS = 30;
const DELETE_DATA_QUESTION = 'Can I delete my data?';

function configuredPurgeDays(value: unknown): number | null | undefined {
    if (typeof value === 'number') return value;
    return value === null ? null : undefined;
}

function linkDeletionSentence(purgeDays: number | null): string {
    const kept = purgeDays === null
        ? 'its record is kept until an administrator permanently removes it'
        : `its record is permanently removed ${purgeDays} ${pluralize(purgeDays, 'day')} later`;
    return `A link you delete stops redirecting at once, and ${kept}.`;
}

function accountDeletionSentence(deletionEnabled: boolean, purgeDays: number | null): string {
    if (!deletionEnabled) {
        // ENABLE_ACCOUNT_DELETION is off by default, and that is what the
        // prerendered page assumes until /auth/settings answers.
        return 'Deleting a whole account yourself is not offered on this instance; ask its operator through the contact page to remove it.';
    }
    const removed = purgeDays === null
        ? 'kept until an administrator permanently removes it'
        : `permanently removed ${purgeDays} ${pluralize(purgeDays, 'day')} later`;
    return `You can also delete your whole account in Settings: it stops working at once and is ${removed}.`;
}

function deleteDataAnswer(purgeDays: number | null, deletionEnabled: boolean): string {
    return `Yes! You can delete individual links at any time from your dashboard. ${linkDeletionSentence(purgeDays)} ${accountDeletionSentence(deletionEnabled, purgeDays)}`;
}

const faqs = [
    {
        category: "Getting started",
        questions: [
            {
                q: "Is opn.onl free to use?",
                a: "Yes! opn.onl is completely free to use for personal and commercial purposes. There are no paid plans. To stop abuse, one address can create up to 100 links an hour. We're an open source project committed to keeping URL shortening accessible to everyone."
            },
            {
                q: "Do I need an account to shorten links?",
                a: "On the website, yes: the home page asks you to sign up or log in before it creates a link. An account is also what gives you analytics tracking, custom aliases, password protection, link expiration, and the ability to manage all your links in one place. The API needs an account too: a sign-in token or an API key. An instance's operator can allow links without one, but nobody owns such a link, so it can't be listed, edited or deleted later."
            },
            {
                q: "How do I create a shortened link?",
                a: "Simply paste your long URL into the input field on our homepage or dashboard and click 'Shorten'. You can optionally add a custom alias, set an expiration date, or add password protection before creating the link."
            }
        ]
    },
    {
        category: "Features",
        questions: [
            {
                q: "Can I customize my short URL?",
                a: "Yes! Registered users can create custom aliases for their links (e.g., opn.onl/my-brand). By default a custom alias is 5 to 25 characters of letters, numbers, hyphens and underscores, and it can't start or end with a hyphen or underscore. Whoever runs an instance can change the length limits."
            },
            {
                q: "Do links expire?",
                a: "By default, links do not expire and will work indefinitely. However, you can optionally set an expiration date when creating or editing a link. Expired links will show an error message when accessed."
            },
            {
                q: "Can I password-protect my links?",
                a: "Absolutely! When creating or editing a link, you can add password protection. Anyone who clicks the link will be prompted to enter the password before being redirected to the destination."
            },
            {
                q: "What analytics are available?",
                a: "We provide detailed analytics including total clicks, click trends over time, geographic data, device types (mobile/desktop), browser information, and referrer sources. All data is displayed in easy-to-understand charts."
            },
            {
                q: "Can I generate QR codes for my links?",
                a: "Yes! Every link automatically gets a QR code you can download for print, packaging, presentations, or anywhere else. Export as PNG or crisp SVG, in your brand colour, with or without the opn.onl logo in the middle."
            },
            {
                q: "Do you support one-time or self-destructing links?",
                a: "Yes. With burn-after-reading you can mark a link to open once (or a set number of times) and then permanently disable itself. It's opt-in — flip it on per link from the create form or the edit dialog."
            },
            {
                q: "Will visitors see a warning before leaving opn.onl?",
                a: "Optionally. The safe-link interstitial shows where the link goes and whether that address is on the instance's blocklist. It does not scan the page behind the link. You enable it per link, so your normal links still redirect instantly."
            },
            {
                q: "Can one short link go to different destinations?",
                a: "Yes — with smart conditional routing you can send visitors to different URLs based on their device, OS, country or language, with an optional weighted A/B split. It reuses the same geolocation and device detection that powers your analytics, and falls back to the link's own URL when no rule matches."
            },
            {
                q: "Is my link-in-bio page public?",
                a: "Only if you opt in. No page exists until you claim a username, enable it, and choose which links appear — so your profile stays private until you turn it on. Pages aren't indexed by search engines by default."
            },
            {
                q: "Can I work with a team?",
                a: "Yes. Open Teams in the menu to create a team, invite people by email and choose a role: admin, editor or viewer. The owner can transfer the team or delete it. The same actions are available through the API."
            }
        ]
    },
    {
        category: "Security and privacy",
        questions: [
            {
                q: "How secure is opn.onl?",
                a: "We take security seriously. All connections use HTTPS encryption, passwords are hashed using bcrypt, and we support modern passkey authentication for passwordless login. Our code is open source, so security researchers can verify our practices."
            },
            {
                q: "Do you track users who click my links?",
                a: "We collect basic analytics data (clicks, devices, referrers, city-level location) to provide you with insights. Visitor IP addresses are truncated before storage and anonymized entirely after 13 months by default (the operator can change that window). We do not follow visitors across other websites or sell data to advertisers. If the operator enables Google Analytics, the privacy page says so and says when the tag runs: depending on the deployment, either only after you accept on the cookie banner, or from your first visit until you decline there. A Global Privacy Control signal keeps it off in both cases."
            },
            {
                q: "What is passkey authentication?",
                a: "Passkeys are a modern, passwordless authentication method using your device's biometrics (fingerprint, face) or security key. They're more secure than passwords because they can't be phished or stolen. You can add a passkey in Settings."
            },
            {
                q: DELETE_DATA_QUESTION,
                // Replaced once /auth/settings answers. This is the prerender default.
                a: deleteDataAnswer(DEFAULT_PURGE_DAYS, false),
            }
        ]
    },
    {
        category: "Technical",
        questions: [
            {
                q: "Do you offer an API?",
                a: "Yes! You can create links, change and delete them, and read their analytics through our REST API. Account security and admin actions need you to be signed in on the website. Check the API documentation for details."
            },
            {
                q: "Can I self-host opn.onl?",
                a: "Absolutely! Our entire codebase is open source under the AGPL-3.0 license. You can clone the repository from GitHub and deploy your own instance with your own domain. The backend is built with Rust and the frontend with React."
            },
            {
                q: "What technology does opn.onl use?",
                a: "Our backend is built with Rust and the Axum web framework for performance. We use PostgreSQL for data storage with optional Redis caching for faster redirects. The frontend uses React with TypeScript and Tailwind CSS. We support WebAuthn for passkey authentication."
            },
            {
                q: "How fast are the redirects?",
                a: "We've optimized for speed using Rust and optional Redis caching. With Redis enabled, cached links redirect very quickly. Database lookups are efficient thanks to PostgreSQL indexing."
            }
        ]
    }
];

export default function Faq() {
    const [searchQuery, setSearchQuery] = useState('');
    const [openItems, setOpenItems] = useState<Set<string>>(new Set());
    const [purgeDays, setPurgeDays] = useState<number | null>(DEFAULT_PURGE_DAYS);
    const [deletionEnabled, setDeletionEnabled] = useState(false);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(API_ENDPOINTS.appSettings);
                if (!res?.ok) return;
                const data = await res.json();
                if (cancelled) return;
                const next = configuredPurgeDays(data.account_purge_days);
                if (next !== undefined) setPurgeDays(next);
                setDeletionEnabled(data.account_deletion_enabled === true);
            } catch {
                // Offline, or no API behind this page: the default stands.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    const faqsForInstance = faqs.map((category) => ({
        ...category,
        questions: category.questions.map((item) =>
            item.q === DELETE_DATA_QUESTION ? { ...item, a: deleteDataAnswer(purgeDays, deletionEnabled) } : item,
        ),
    }));

    const toggleItem = (id: string) => {
        setOpenItems(prev => {
            const next = new Set(prev);
            if (next.has(id)) {
                next.delete(id);
            } else {
                next.add(id);
            }
            return next;
        });
    };

    const filteredFaqs = searchQuery
        ? faqsForInstance.map(category => ({
            ...category,
            questions: category.questions.filter(
                q => q.q.toLowerCase().includes(searchQuery.toLowerCase()) ||
                     q.a.toLowerCase().includes(searchQuery.toLowerCase())
            )
        })).filter(category => category.questions.length > 0)
        : faqsForInstance;

    const faqItems = faqsForInstance.flatMap(c => c.questions).map(q => ({ question: q.q, answer: q.a }));

    return (
        <>
            <SEO
                title="FAQ"
                description="Answers to common questions about opn.onl — features, privacy, branded QR codes, smart routing, link-in-bio and self-hosting."
                url="/faq"
                card="faq"
                schemaType="FAQPage"
                faqItems={faqItems}
            />
            <PageHead
                title="Frequently asked questions"
                action={
                    <div className="w-full max-w-xl">
                        <label htmlFor="faq-search" className="mb-1.5 block text-lg font-semibold">Search the questions</label>
                        <input
                            id="faq-search"
                            type="search"
                            placeholder="Search questions..."
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                            className="block min-h-[3.25rem] w-full rounded-lg px-4 text-lg"
                        />
                    </div>
                }
            />

            {filteredFaqs.length === 0 && (
                <div role="status" className="page-frame pt-14 text-lg lg:pt-24">
                    <p className="[overflow-wrap:anywhere]">No questions found matching "{searchQuery}"</p>
                    <button type="button" onClick={() => setSearchQuery('')} className="text-link text-primary-600">Clear search</button>
                </div>
            )}
            {filteredFaqs.map((category) => (
                <section key={category.category} className="page-frame grid gap-x-[7%] gap-y-6 pt-14 lg:grid-cols-[4fr_8fr] lg:pt-24">
                    <h2 className="section-title self-start lg:sticky lg:top-28">{category.category}</h2>
                    <div className="border-t-2 border-ink">
                        {category.questions.map((item) => {
                            const isOpen = openItems.has(item.q);
                            return (
                                <div key={item.q} className="border-b border-line2">
                                    <h3 className="tracking-tight">
                                        <button
                                            type="button"
                                            aria-expanded={isOpen}
                                            onClick={() => toggleItem(item.q)}
                                            className="flex min-h-16 w-full items-center justify-between gap-4 py-4 text-left text-xl leading-snug hover:text-primary-600 lg:text-2xl"
                                        >
                                            {item.q}
                                            <ChevronDown className={`h-6 w-6 shrink-0 ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                                        </button>
                                    </h3>
                                    {isOpen && <p className="max-w-[42em] pb-6 text-lg leading-relaxed">{item.a}</p>}
                                </div>
                            );
                        })}
                    </div>
                </section>
            ))}

            <section className="page-frame grid gap-x-[7%] gap-y-4 pb-20 pt-14 lg:grid-cols-[4fr_8fr] lg:pb-32 lg:pt-24">
                <h2 className="section-title">Something else?</h2>
                <div>
                    <p className="text-lg">Write to us, or read the <Link to="/docs" className="underline underline-offset-4">documentation</Link>.</p>
                    <Link to="/contact" className="button-main mt-6">Contact support</Link>
                </div>
            </section>
        </>
    );
}
