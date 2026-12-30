import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Shield, Eye, Database, Lock, Trash2, Mail } from 'lucide-react';
import SEO from '../components/SEO';
import { API_ENDPOINTS } from '../config/api';

/**
 * What this deployment's operator configured for Google Analytics (GA_ID and
 * GA_CONSENT_MODE, injected into index.html at runtime). The policy text has to
 * match what actually runs: a deployment with no GA_ID genuinely loads no
 * third-party analytics and should keep saying so, and one with GA on has to
 * disclose it.
 *
 * `known` is false while the placeholders are still unsubstituted — during the
 * production prerender and in `npm run dev`. That snapshot is shared by every
 * deployment of this image, so it must not claim analytics is on *or* off; the
 * real answer is filled in on the visitor's own machine.
 */
function analyticsDisclosure(): { known: boolean; enabled: boolean; optOut: boolean } {
    const gaId = window.GA_ID ?? '';
    const known = !gaId.includes('%%');
    const enabled = gaId.startsWith('G-');
    return { known, enabled, optOut: enabled && window.GA_CONSENT_MODE === 'opt-out' };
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

export default function Privacy() {
    const analytics = analyticsDisclosure();
    const { purgeDays, retentionDays } = useRetentionWindows();

    return (
        <div className="pb-24">
            <SEO
                title="Privacy Policy"
                description="How opn.onl handles your data — first-party click analytics, no sale of your data."
                url="/privacy"
            />
            {/* Hero */}
            <section className="bg-gradient-to-b from-slate-50 to-white py-16">
                <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
                    <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="text-center"
                    >
                        <div className="h-16 w-16 bg-emerald-100 rounded-2xl flex items-center justify-center mx-auto mb-6">
                            <Shield className="h-8 w-8 text-emerald-600" />
                        </div>
                        <h1 className="text-4xl font-extrabold text-slate-900 mb-4">Privacy Policy</h1>
                        <p className="text-slate-500">Last updated: October 16, 2026</p>
                    </motion.div>
                </div>
            </section>

            {/* Content */}
            <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.2 }}
                    className="space-y-12"
                >
                    {/* Intro */}
                    <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6">
                        <h2 className="text-lg font-bold text-emerald-900 mb-2">Our Privacy Commitment</h2>
                        <p className="text-emerald-800">
                            At opn.onl, privacy isn't just a feature — it's a core value. We collect only what's 
                            necessary to provide our service, and we never sell your data to third parties.
                        </p>
                    </div>

                    {/* Sections */}
                    <div className="space-y-10">
                        <PolicySection
                            icon={<Database className="h-5 w-5" />}
                            title="Information We Collect"
                        >
                            <h4 className="font-semibold text-slate-900 mb-2">Account Information</h4>
                            <ul className="list-disc pl-5 mb-4 space-y-1">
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

                            <h4 className="font-semibold text-slate-900 mb-2">Link Data</h4>
                            <ul className="list-disc pl-5 mb-4 space-y-1">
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

                            <h4 className="font-semibold text-slate-900 mb-2">Analytics Data (collected when someone opens a short link)</h4>
                            <ul className="list-disc pl-5 space-y-1">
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

                        <PolicySection
                            icon={<Eye className="h-5 w-5" />}
                            title="How We Use Your Information"
                        >
                            <p className="mb-4">We use your information exclusively to:</p>
                            <ul className="list-disc pl-5 space-y-2">
                                <li><strong>Provide the service:</strong> Redirect shortened links, manage your account, and display analytics.</li>
                                <li><strong>Prevent abuse:</strong> Detect spam, malicious links, and terms of service violations.</li>
                                <li><strong>Improve the product:</strong> Understand usage patterns to make opn.onl better (in aggregate, never individual).</li>
                                <li><strong>Communicate with you:</strong> Send account-related notifications (password resets, security alerts).</li>
                            </ul>
                            <div className="mt-4 p-4 bg-slate-100 rounded-lg">
                                <p className="text-sm text-slate-700">
                                    <strong>We do NOT:</strong> Sell your data, show you ads, track you across other websites, 
                                    or share your information with third parties except as required by law.
                                </p>
                            </div>
                        </PolicySection>

                        <PolicySection
                            icon={<Lock className="h-5 w-5" />}
                            title="Data Security"
                        >
                            <p className="mb-4">We take security seriously:</p>
                            <ul className="list-disc pl-5 space-y-2">
                                <li>All data is encrypted in transit (HTTPS/TLS)</li>
                                <li>Passwords are hashed using bcrypt with appropriate cost factors</li>
                                <li>Database access is restricted and monitored</li>
                                <li>We support passkey authentication for passwordless security</li>
                                <li>Regular security audits and updates</li>
                            </ul>
                        </PolicySection>

                        <PolicySection
                            icon={<Trash2 className="h-5 w-5" />}
                            title="Data Retention & Deletion"
                        >
                            <p className="mb-4">
                                We retain your data only as long as necessary to provide the service:
                            </p>
                            <ul className="list-disc pl-5 space-y-2 mb-4">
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
                                    , as for a deleted account. Links you created inside an organization
                                    belong to that organization and stay with it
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
                            <h4 className="font-semibold text-slate-900 mb-2">Your rights</h4>
                            <p className="mb-4">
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

                        <PolicySection
                            icon={<Shield className="h-5 w-5" />}
                            title="Cookies & Local Storage"
                        >
                            <p className="mb-4">
                                We use your browser's local storage to keep you signed in (your session token). If you paste an address on the
                                home page before signing up, it is kept there too, for up to a day, so it is waiting after
                                you sign up.
                                We do not use advertising cookies or cross-site tracking.
                                {analytics.known && !analytics.enabled && ' We do not use third-party analytics or tracking pixels on this site.'}
                            </p>
                            {analytics.enabled && (
                                <p className="mb-4">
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
                                        ? 'It runs unless you decline on the cookie banner, and stops as soon as you do; your choice is remembered on this browser.'
                                        : 'It does not load at all until you choose Accept on the cookie banner; your choice is remembered on this browser.'}{' '}
                                    We honor the Global Privacy Control browser signal
                                    {!analytics.optOut && ', as well as Do-Not-Track,'} and never load analytics
                                    when it is set.
                                </p>
                            )}
                        </PolicySection>

                        <PolicySection
                            icon={<Database className="h-5 w-5" />}
                            title="Service Providers We Rely On"
                        >
                            <p className="mb-4">
                                We don't sell or share your data for marketing. The following infrastructure
                                providers process data on our behalf, strictly to run the service:
                            </p>
                            <ul className="list-disc pl-5 space-y-2">
                                <li><strong>Cloudflare</strong> — network proxy, TLS and DDoS protection in front of our servers (sees connection metadata like your IP, as any network carrier does)</li>
                                <li><strong>MaxMind GeoLite2</strong> — the IP-to-city database used for geographic analytics; lookups run entirely on our own servers, so your IP is never transmitted to MaxMind</li>
                                <li><strong>Email delivery provider</strong> — sends transactional email only (verification, password reset, security notices, and reminders before a link expires, which you can turn off in Settings) to the address you registered</li>
                                <li><strong>Object storage (S3-compatible)</strong> — stores database backups. They are sent over an encrypted (TLS) connection and are encrypted at rest by the storage provider (Cloudflare R2 encrypts everything it stores)</li>
                                {analytics.enabled && (
                                    <li><strong>Google</strong> — Google Analytics measures page traffic on this deployment. IP anonymization is on and advertising features are off. See Cookies above for when the tag loads.</li>
                                )}
                            </ul>
                        </PolicySection>

                        <PolicySection
                            icon={<Mail className="h-5 w-5" />}
                            title="Contact Us"
                        >
                            <p>
                                If you have any questions about this Privacy Policy or how we handle your data, 
                                please contact us at:
                            </p>
                            <a 
                                href="mailto:privacy@opn.onl" 
                                className="inline-block mt-4 text-primary-600 font-medium hover:underline"
                            >
                                privacy@opn.onl
                            </a>
                        </PolicySection>
                    </div>

                    {/* Footer */}
                    <div className="border-t border-slate-200 pt-8">
                        <p className="text-sm text-slate-500 text-center">
                            This privacy policy is effective as of October 16, 2026. We may update this policy
                            from time to time. We will notify you of any significant changes by email or through 
                            a notice on our website.
                        </p>
                    </div>
                </motion.div>
            </section>
        </div>
    );
}

function PolicySection({ 
    icon, 
    title, 
    children 
}: { 
    icon: React.ReactNode; 
    title: string; 
    children: React.ReactNode;
}) {
    return (
        <div>
            <div className="flex items-center gap-3 mb-4">
                <div className="h-10 w-10 bg-slate-100 rounded-lg flex items-center justify-center text-slate-600">
                    {icon}
                </div>
                <h3 className="text-xl font-bold text-slate-900">{title}</h3>
            </div>
            <div className="text-slate-600 leading-relaxed pl-13">
                {children}
            </div>
        </div>
    );
}
