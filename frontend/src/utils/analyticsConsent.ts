import { useSyncExternalStore } from 'react';
import { safeLocalStorage } from './storage';

// GA_ID and GA_CONSENT_MODE are injected into index.html at runtime; loadAnalytics
// and disableAnalytics are defined there and do the actual gtag work. This file
// decides whether to call them, for the banner and for the privacy page.
declare global {
    interface Window {
        GA_ID?: string;
        GA_CONSENT_MODE?: string;
        loadAnalytics?: () => void;
        disableAnalytics?: () => void;
    }
}

const CONSENT_KEY = 'analytics_consent';

type Choice = 'granted' | 'denied';

/** Analytics is only relevant when an operator has configured a GA measurement id. */
export function analyticsConfigured(): boolean {
    return (window.GA_ID || '').startsWith('G-');
}

/**
 * Opt-out deployments (GA_CONSENT_MODE=opt-out) collect from the first second
 * and stop only on an explicit Decline. Anything else is the opt-in default,
 * where nothing loads before an explicit Accept.
 */
export function optOutMode(): boolean {
    return window.GA_CONSENT_MODE === 'opt-out';
}

/** Global Privacy Control — a legally recognized opt-out; honored in both modes. */
function globalPrivacyControl(): boolean {
    const nav = navigator as unknown as { globalPrivacyControl?: boolean };
    return nav.globalPrivacyControl === true;
}

/** Do-Not-Track — honored in opt-in mode only (deprecated, and not an explicit choice). */
function doNotTrack(): boolean {
    const nav = navigator as unknown as { doNotTrack?: string; msDoNotTrack?: string };
    const win = window as unknown as { doNotTrack?: string };
    return nav.doNotTrack === '1' || win.doNotTrack === '1' || nav.msDoNotTrack === '1';
}

/** The browser has already said no, so analytics stays off whatever is chosen here. */
export function refusedByBrowser(): boolean {
    return globalPrivacyControl() || (!optOutMode() && doNotTrack());
}

// Only when storage is blocked: the choice then holds for this visit.
let unstored: Choice | null = null;
const listeners = new Set<() => void>();

export function currentChoice(): string | null {
    return unstored ?? safeLocalStorage.getItem(CONSENT_KEY);
}

function choose(choice: Choice): void {
    unstored = safeLocalStorage.setItem(CONSENT_KEY, choice) ? null : choice;
    listeners.forEach((listener) => listener());
}

export function acceptAnalytics(): void {
    choose('granted');
    window.loadAnalytics?.();
}

export function declineAnalytics(): void {
    choose('denied');
    // Only a tag that runs already is stopped by this; otherwise it does nothing.
    window.disableAnalytics?.();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The visitor's choice, kept up to date wherever on the page it is made. */
export function useAnalyticsChoice(): string | null {
    return useSyncExternalStore(subscribe, currentChoice);
}
