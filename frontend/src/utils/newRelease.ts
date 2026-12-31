import { safeSessionStorage } from './storage';

const RELOADED_KEY = 'opn.reloadedForPage';

/**
 * A page file that is not on the server any more: this tab was opened before a
 * release that replaced it. A reload gets the new release. Once only, until a
 * page has loaded again, so one that is really broken ends on the error screen
 * and not in a circle.
 */
export function reloadForMissingPage(reload: () => void = () => window.location.reload()): void {
    if (!navigator.onLine || safeSessionStorage.getItem(RELOADED_KEY)) return;
    if (safeSessionStorage.setItem(RELOADED_KEY, '1')) reload();
}

/** A page file arrived, so the next one that is missing is a new case. */
export function pageLoaded(): void {
    safeSessionStorage.removeItem(RELOADED_KEY);
}
