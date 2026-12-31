import { useEffect, useState, type ReactNode } from 'react';
import PageHead from '../components/PageHead';
import SEO from '../components/SEO';
import { quietButton } from '../components/dashboard/controls';
import { API_ENDPOINTS } from '../config/api';
import { acceptAnalytics, analyticsConfigured, declineAnalytics, optOutMode, refusedByBrowser, useAnalyticsChoice } from '../utils/analyticsConsent';

/**
 * What this deployment's operator configured for Google Analytics (GA_ID and
 * GA_CONSENT_MODE, injected into index.html at runtime). The policy text has to
 * match what actually runs: a deployment with no GA_ID loads no third-party
 * analytics of its own and should keep saying so, and one with GA on has to
 * disclose it. What Cloudflare adds to the pages at its edge cannot be seen from
 * here, so the text names it for every site served through Cloudflare.
 *
 * `known` is false while the placeholders are still unsubstituted — during the
 * production prerender and in `npm run dev`. That snapshot is shared by every
 * deployment of this image, so it must not claim analytics is on *or* off; the
 * real answer is filled in on the visitor's own machine.
 */
function analyticsDisclosure(): { known: boolean; enabled: boolean; optOut: boolean } {
    const gaId = window.GA_ID ?? '';
    const known = !gaId.includes('%%');
    const enabled = analyticsConfigured();
    return { known, enabled, optOut: enabled && optOutMode() };
}

// The defaults of ACCOUNT_PURGE_DAYS and ANALYTICS_PII_RETENTION_DAYS. The page
// is prerendered once for every deployment, so the static HTML quotes these and
// the instance's own numbers replace them once /auth/settings answers.
const DEFAULT_PURGE_DAYS = 30;
const DEFAULT_RETENTION_DAYS = 396;

interface RetentionWindows {
    /** Days until a deleted account is removed for good; null when that sweep is off. */
    purgeDays: number | null;
    /** Days until click identifiers are anonymized; null when that sweep is off. */
    retentionDays: number | null;
}

// A number is the operator's window, null means the sweep is switched off, and
// an absent field (an older server) leaves the default in place.
function configuredWindow(value: unknown, fallback: number | null): number | null {
    if (typeof value === 'number') return value;
    return value === null ? null : fallback;
}

function useRetentionWindows(): RetentionWindows {
    const [windows, setWindows] = useState<RetentionWindows>({
        purgeDays: DEFAULT_PURGE_DAYS,
        retentionDays: DEFAULT_RETENTION_DAYS,
    });

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(API_ENDPOINTS.appSettings);
                if (!res.ok) return;
                const data = await res.json();
                if (cancelled) return;
                setWindows((current) => ({
                    purgeDays: configuredWindow(data.account_purge_days, current.purgeDays),
                    retentionDays: configuredWindow(data.analytics_pii_retention_days, current.retentionDays),
                }));
            } catch {
                // Offline, or no API behind this page: the defaults stand.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    return windows;
}

function formatDays(days: number): string {
    return `${days} ${days === 1 ? 'day' : 'days'}`;
}

// Whole months when the window is one (396 days, the default, is 13), exact days otherwise.
function formatRetention(days: number): string {
    const averageMonth = 30.4375;
    const months = Math.round(days / averageMonth);
    if (days >= 60 && Math.abs(days - months * averageMonth) < 2) return `${months} months`;
    return formatDays(days);
}

const SECTIONS = [
    'Information We Collect',
    'How We Use Your Information',
    'Data Security',
    'Data Retention & Deletion',
    'Cookies & Local Storage',
    'Service Providers We Rely On',
    'Contact Us',
];

const anchor = (title: string) => title.toLowerCase().replace(/[^a-z]+/g, '-');

export default function Privacy() {
    const analytics = analyticsDisclosure();
    const { purgeDays, retentionDays } = useRetentionWindows();

    return (
        <>
            <SEO
                title="Privacy Policy"
                description="How opn.onl handles your data — first-party click analytics, no sale of your data."
                url="/privacy"
            />
            <PageHead title="Privacy Policy">Last updated: December 31, 2026</PageHead>

            <div className="page-frame grid gap-x-[7%] gap-y-10 py-12 lg:grid-cols-[4fr_8fr] lg:py-24">
                <nav aria-label="Contents" className="self-start lg:sticky lg:top-28 low:static">
                    <h2 className="font-display text-2xl font-extrabold tracking-tight [font-stretch:88%]">Contents</h2>
                    <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5 leading-snug lg:block lg:leading-normal">
                        {SECTIONS.map((title) => (
                            <li key={title}>
                                <a href={`#${anchor(title)}`} className="inline-flex min-h-11 items-center text-lg text-primary-600 underline underline-offset-4">{title}</a>
                            </li>
                        ))}
                    </ul>
                </nav>

                <div className="min-w-0 max-w-[44rem] space-y-12 text-lg leading-relaxed">
                    <div>
                        <h2 className="text-3xl leading-tight lg:text-4xl">Our Privacy Commitment</h2>
                        <p className="mt-4">
                            At opn.onl, privacy isn't just a feature — it's a core value. We collect only what's
                            necessary to provide our service, and we never sell your data to third parties.
                        </p>
                    </div>

                    <PolicySection title="Information We Collect">
                        <h4>Account Information</h4>
                        <ul>
                            <li>Email address (for authentication and account recovery)</li>
                            <li>Password hash (we never store passwords in plain text)</li>
                            <li>Passkey credentials (if you enable passwordless login)</li>
                            <li>
                                Organization activity logs (if you use teams) record who changed a
                                membership or setting, with a truncated IP address that{' '}
                                {retentionDays === null
                                    ? 'this deployment does not remove automatically'
                                    : `is removed after ${formatRetention(retentionDays)}`}
                            </li>
                        </ul>

                        <h4>Link Data</h4>
                        <ul>
                            <li>Original URLs you shorten</li>
                            <li>Custom aliases you create</li>
                            <li>Creation timestamps</li>
                            <li>Expiration dates (if set)</li>
                            <li>
                                Abuse reports of a short link: the code, the URL it pointed to when reported, the
                                reason, an optional note of up to 2,000 characters, and an optional email address.
                                The reporter's IP address and user agent are not stored.
                            </li>
                        </ul>

                        <h4>Messages to Us</h4>
                        <ul>
                            <li>
                                <strong>Contact messages:</strong> the name, email address, subject and message
                                you send with the contact form. They reach us by email and are not stored in our database.
                            </li>
                        </ul>

                        <h4>Analytics Data (collected when someone opens a short link)</h4>
                        <ul>
                            <li>Click counts and timestamps</li>
                            <li>
                                A <strong>truncated</strong> IP address — we remove the last part of the
                                address before storing it (IPv4: last octet zeroed; IPv6: reduced to /48).
                                The full address is used only in memory to derive an approximate location
                                and for rate limiting, then discarded.
                            </li>
                            <li>
                                Approximate, city-level location (country, region, city and city-level
                                coordinates) derived from the IP via a local geolocation database — your
                                IP is never sent to a third party for this
                            </li>
                            <li>Browser, device type and operating system (parsed from the user agent, which is also stored temporarily — see retention below)</li>
                            <li>Referring website (domain only)</li>
                        </ul>
                    </PolicySection>

                    <PolicySection title="How We Use Your Information">
                        <p>We use your information exclusively to:</p>
                        <ul>
                            <li><strong>Provide the service:</strong> Redirect shortened links, manage your account, and display analytics.</li>
                            <li><strong>Prevent abuse:</strong> Detect spam, malicious links, and terms of service violations.</li>
                            <li><strong>Improve the product:</strong> Understand usage patterns to make opn.onl better (in aggregate, never individual).</li>
                            <li><strong>Communicate with you:</strong> Send account-related notifications (password resets, security alerts).</li>
                        </ul>
                        <p className="border-y border-line2 py-4">
                                <strong>We do NOT:</strong> Sell your data, show you ads, track you across other websites,
                                or share your information with third parties except as required by law.
                            </p>
                    </PolicySection>

                    <PolicySection title="Data Security">
                        <p>We take security seriously:</p>
                        <ul>
                            <li>All data is encrypted in transit (HTTPS/TLS)</li>
                            <li>Passwords are hashed using bcrypt with appropriate cost factors</li>
                            <li>Database access is restricted and monitored</li>
                            <li>We support passkey authentication for passwordless security</li>
                            <li>Regular security audits and updates</li>
                        </ul>
                    </PolicySection>

                    <PolicySection title="Data Retention & Deletion">
                        <p>
                            We retain your data only as long as necessary to provide the service:
                        </p>
                        <ul>
                            <li>
                                <strong>Account data:</strong> Kept while your account is open. When you
                                delete your account it closes immediately, and your email address, password
                                hash, profile, links (destinations, titles and notes), click history,
                                passkeys and API keys {purgeDays === null ? 'are kept until an administrator permanently removes them' : `are permanently removed ${formatDays(purgeDays)} later`}. Until then an
                                administrator can restore the account; after that nobody can
                            </li>
                            <li>
                                <strong>Link data:</strong> A link you delete stops redirecting at once, and
                                its record (destination, title and notes){' '}
                                {purgeDays === null
                                    ? 'is kept until an administrator permanently removes it'
                                    : `is permanently removed ${formatDays(purgeDays)} later`}
                                , as for a deleted account. Links you created inside
                                an organization with other members belong to that organization and stay with it. Links
                                of an organization where you are the only member stop with your account
                            </li>
                            <li>
                                <strong>Abuse reports:</strong> A report, with the reporter's email address if
                                one was given, is kept with no automatic removal
                            </li>
                            <li>
                                <strong>Per-visitor analytics identifiers:</strong> The truncated IP address
                                and raw user-agent string of a click are{' '}
                                {retentionDays === null
                                    ? 'not automatically anonymized on this deployment'
                                    : `automatically anonymized after ${formatRetention(retentionDays)} by a scheduled job`}
                            </li>
                            <li>
                                <strong>Aggregate analytics:</strong> Non-identifying dimensions (click counts,
                                country, city, device type, browser, referrer) are retained for the lifetime
                                of the link so your statistics keep working
                            </li>
                            <li><strong>Backups:</strong> Database backups are taken automatically on a schedule (daily by default) and only a fixed number of the most recent automatic copies is kept (14 by default); deleted data ages out of those as old copies are removed. A backup an administrator takes by hand is kept until an administrator deletes it</li>
                        </ul>
                        <h4>Your rights</h4>
                        <p>
                            Depending on where you live (e.g. under the GDPR or similar laws), you have the
                            right to access, correct, export, object to the processing of, and delete your
                            personal data. Where self-service deletion is enabled you can delete your account
                            from Settings: it closes immediately and{' '}
                            {purgeDays === null
                                ? 'the data is kept until an administrator permanently removes it'
                                : `the data is permanently removed after the ${formatDays(purgeDays)} described above`}
                            . Otherwise email us and we will process verified deletion
                            requests within 30 days.
                        </p>
                        <p>
                            Legal bases we rely on: performance of a contract (providing the service you sign
                            up for), and legitimate interest (abuse prevention, security, and aggregate,
                            non-identifying analytics).
                        </p>
                    </PolicySection>

                    <PolicySection title="Cookies & Local Storage">
                        <p>
                            We use your browser's local storage to keep you signed in (your session token). If you paste an address on the
                            home page before signing up, it is kept there too, so it is waiting after you sign up. After a
                            day we no longer use it, and it is deleted on your next visit.
                            We do not use advertising cookies or cross-site tracking.
                        </p>
                        <p>
                            When this site is served through Cloudflare, Cloudflare may add its <strong>Web
                            Analytics</strong> script to the pages. It measures page views and how fast pages load,
                            and sets no cookies.
                            {analytics.known && !analytics.enabled && ' Apart from that, we do not use third-party analytics or tracking pixels on this site.'}
                        </p>
                        {analytics.enabled && (
                            <p>
                                This site also uses <strong>Google Analytics</strong> to measure page traffic. IP
                                anonymization is on and the advertising features of Google Analytics
                                (ad personalization, ad storage, ad user data) are switched off.{' '}
                                {/*
                                  * The policy is where the timing has to be stated plainly — the
                                  * banner keeps a neutral register, so if this page also went vague
                                  * the disclosure would exist nowhere. Softening the wording is fine;
                                  * dropping the fact that it runs unless declined is not.
                                  */}
                                {analytics.optOut
                                    ? 'It runs unless you decline on the cookie banner or here, and stops as soon as you do; your choice is remembered on this browser.'
                                    : 'It does not load at all until you choose Accept on the cookie banner or here; your choice is remembered on this browser.'}{' '}
                                We honor the Global Privacy Control browser signal
                                {!analytics.optOut && ', as well as Do-Not-Track,'} and never load Google
                                Analytics when it is set.
                            </p>
                        )}
                        {analytics.enabled && <AnalyticsChoice optOut={analytics.optOut} />}
                    </PolicySection>

                    <PolicySection title="Service Providers We Rely On">
                        <p>
                            We don't sell or share your data for marketing. The following infrastructure
                            providers process data on our behalf, strictly to run the service:
                        </p>
                        <ul>
                            <li><strong>Cloudflare</strong> — network proxy, TLS and DDoS protection in front of our servers (sees connection metadata like your IP, as any network carrier does). When this site is served through it, it may also measure page traffic with Cloudflare Web Analytics; see Cookies above</li>
                            <li><strong>MaxMind GeoLite2</strong> — the IP-to-city database used for geographic analytics; lookups run entirely on our own servers, so your IP is never transmitted to MaxMind</li>
                            <li><strong>Email delivery provider</strong> — sends account email (verification, password reset, security notices, and reminders before a link expires, which you can turn off in Settings) to the address you registered, and carries contact form messages, with the sender's name and email address, to us</li>
                            <li><strong>Object storage (S3-compatible)</strong> — stores database backups. They are sent over an encrypted (TLS) connection and are encrypted at rest by the storage provider (Cloudflare R2 encrypts everything it stores)</li>
                            {analytics.enabled && (
                                <li><strong>Google</strong> — Google Analytics measures page traffic on this deployment. IP anonymization is on and advertising features are off. See Cookies above for when the tag loads.</li>
                            )}
                        </ul>
                    </PolicySection>

                    <PolicySection title="Contact Us">
                        <p>
                            If you have any questions about this Privacy Policy or how we handle your data,
                            please contact us at:
                        </p>
                        <p><a href="mailto:privacy@opn.onl">privacy@opn.onl</a></p>
                    </PolicySection>

                    <p className="border-t border-line2 pt-6 text-base text-muted">
                        This privacy policy is effective as of December 31, 2026. We may update this policy
                        from time to time. We will notify you of any significant changes by email or through
                        a notice on our website.
                    </p>
                </div>
            </div>
        </>
    );
}

/** The way back from an answer given on the cookie banner, which does not return. */
function AnalyticsChoice({ optOut }: { optOut: boolean }) {
    const chosen = useAnalyticsChoice();
    if (refusedByBrowser()) {
        return <p>Your browser asks not to be tracked, so Google Analytics stays off.</p>;
    }
    return (
        <div role="group" aria-label="Google Analytics">
            <p role="status">
                {chosen === 'denied'
                    ? 'You have declined Google Analytics on this browser.'
                    : chosen === 'granted'
                        ? 'You have accepted Google Analytics on this browser.'
                        : optOut
                            ? 'You have not chosen yet, so Google Analytics is running.'
                            : 'You have not chosen yet, so Google Analytics is not loaded.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
                <button type="button" onClick={declineAnalytics} className={quietButton}>Decline</button>
                <button type="button" onClick={acceptAnalytics} className={quietButton}>Accept</button>
            </div>
        </div>
    );
}

function PolicySection({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section id={anchor(title)} className="scroll-mt-28 space-y-4 [&_a]:underline [&_a]:underline-offset-4 [&_h4]:pt-2 [&_h4]:text-xl [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6">
            <h3 className="text-3xl leading-tight lg:text-4xl">{title}</h3>
            {children}
        </section>
    );
}
