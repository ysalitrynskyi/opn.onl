import { useEffect } from 'react';
import {
    acceptAnalytics,
    analyticsConfigured,
    currentChoice,
    declineAnalytics,
    optOutMode,
    refusedByBrowser,
    useAnalyticsChoice,
} from '../utils/analyticsConsent';

const choice = 'min-h-11 flex-1 rounded-lg border-2 border-ink px-5 font-bold hover:bg-primary-50 sm:flex-none';

/**
 * Consent banner for Google Analytics, in whichever direction the deployment is
 * configured for. In the default opt-in mode GA does not load until the visitor
 * accepts (GDPR-style). In opt-out mode GA runs from page load and an explicit
 * Decline shuts it down. The banner never appears when GA is not configured, when
 * the visitor already chose, or when the browser signals Global Privacy Control
 * (plus Do-Not-Track in opt-in mode).
 */
export default function ConsentBanner() {
    const optOut = optOutMode();

    const chosen = useAnalyticsChoice();

    useEffect(() => {
        // Side effect only, and only in opt-in mode: if the visitor already
        // consented, load analytics. Opt-out mode has already loaded it from
        // index.html before React mounted — that is the whole point of the mode.
        if (!optOut && analyticsConfigured() && !refusedByBrowser() && currentChoice() === 'granted') {
            window.loadAnalytics?.();
        }
    }, [optOut]);

    if (!analyticsConfigured() || refusedByBrowser() || chosen) return null;

    return (
        <div
            role="dialog"
            aria-label="Analytics consent"
            className="fixed inset-x-0 bottom-0 z-50 border-t-2 border-ink bg-white"
        >
            <div className="page-frame flex flex-col gap-x-8 gap-y-3 py-4 sm:flex-row sm:items-center">
                <p className="max-w-[46em] flex-1 leading-snug">
                    {/*
                      * Opt-out wording stays neutral but must not imply that consent
                      * gates collection — analytics is already running at this point,
                      * and a notice that suggests otherwise is deceptive and costs the
                      * deployment the "notice + opt-out" footing the mode relies on.
                      * The present tense plus a visible decline is the whole notice;
                      * the timing detail lives in the privacy policy.
                      */}
                    We use privacy-friendly analytics to understand how the site is used.{' '}
                    {optOut
                        ? 'You can decline at any time.'
                        : 'Nothing is collected until you agree.'}{' '}
                    See our <a href="/privacy" className="text-primary-600 underline underline-offset-2">privacy policy</a>.
                </p>
                {/* The same weight for both: neither answer is the suggested one. */}
                <div className="flex shrink-0 gap-3">
                    <button
                        type="button"
                        onClick={declineAnalytics}
                        className={choice}
                    >
                        Decline
                    </button>
                    <button
                        type="button"
                        onClick={acceptAnalytics}
                        className={choice}
                    >
                        Accept
                    </button>
                </div>
            </div>
        </div>
    );
}
