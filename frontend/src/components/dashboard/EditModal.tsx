import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { API_ENDPOINTS, authFetch, failureMessage, responseError } from '../../config/api';
import { localIsoDate } from '../../utils/localIsoDate';
import type { LinkData, LinkUpdatePayload, RoutingRule } from './types';
import { swatchColor, type CatalogItem } from './linkScope';
import RoutingRulesEditor from './RoutingRulesEditor';
import { rulesPayload, rulesSignature, sortByPriority } from './routingRules';
import CharCount from './CharCount';
import { checkRow, checkbox, field, hint, label, mainButton, quietButton, textButton } from './controls';
import DialogFrame from './DialogFrame';
import { CATALOG_FAILED, useTeamCatalog } from './useTeamCatalog';
import { DestinationCheckButton, DestinationStatus } from './DestinationCheck';
import { useDestinationCheck } from './useDestinationCheck';
import {
    CLICK_LIMIT_HINT,
    MAX_NOTES_CHARS,
    MAX_TITLE_CHARS,
    START_BEFORE_EXPIRY,
    burnCap,
    burnLeftHint,
    burnPromise,
    clickLimitUpdate,
    datetimeLocalToUtc,
    datetimeLocalValue,
    initialClickLimit,
} from './linkFields';

interface EditModalProps {
    link: LinkData;
    onClose: () => void;
    onSave: (id: number, data: LinkUpdatePayload) => Promise<void>;
    /** The tags changed after `onSave` had already reloaded the list. */
    onTagsSaved?: () => void;
    burnEnabled?: boolean;
    interstitialEnabled?: boolean;
    routingEnabled?: boolean;
    bioEnabled?: boolean;
    /** Folders and tags of the open team (or the personal ones). */
    folders?: CatalogItem[];
    tags?: CatalogItem[];
    /** The link's team, or null for a personal link, when that is not the open one. */
    otherTeam?: number | null;
}

/**
 * The expiry's calendar day where the user is, for the date input. The API
 * sends UTC instants; slicing the string took the UTC day, which is already
 * tomorrow for an evening expiry anywhere west of UTC.
 */
function expiryDateInputValue(value: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : localIsoDate(date);
}

export default function EditModal({
    link,
    onClose,
    onSave,
    onTagsSaved,
    burnEnabled = false,
    interstitialEnabled = false,
    routingEnabled = false,
    bioEnabled = false,
    folders: openFolders = [],
    tags: openTags = [],
    otherTeam,
}: EditModalProps) {
    const { folders, tags, state: catalogState } = useTeamCatalog(otherTeam, { folders: openFolders, tags: openTags });
    const [url, setUrl] = useState(link.original_url);
    const [title, setTitle] = useState(link.title ?? '');
    const [notes, setNotes] = useState(link.notes ?? '');
    const [password, setPassword] = useState('');
    const originalExpiryDate = expiryDateInputValue(link.expires_at);
    const [expiresAt, setExpiresAt] = useState(originalExpiryDate);
    const originalStart = datetimeLocalValue(link.starts_at);
    const [startsAt, setStartsAt] = useState(originalStart);
    const [maxClicks, setMaxClicks] = useState(initialClickLimit(link.max_clicks));
    const [limitTouched, setLimitTouched] = useState(false);
    const [removePassword, setRemovePassword] = useState(false);
    const [removeExpiration, setRemoveExpiration] = useState(false);
    const [removeStarts, setRemoveStarts] = useState(false);
    const [removeMaxClicks, setRemoveMaxClicks] = useState(false);
    const [burnAfterReading, setBurnAfterReading] = useState(link.burn_after_reading ?? false);
    const destination = useDestinationCheck(url);
    // Burn rides on the click cap, so the cap is locked while burn is on. With
    // the feature switched off there is no burn checkbox to turn it off with,
    // so a link saved as burn keeps an editable cap (the server ends burn when
    // that cap is removed).
    const capLocked = burnEnabled && burnAfterReading;
    // Turning burn off ends the stored cap with it, so a number in the field is
    // a new limit even when it is the same number.
    const burnEnding = burnEnabled && (link.burn_after_reading ?? false) && !burnAfterReading;
    const keepsLimit = link.max_clicks != null && !burnEnding;
    const opensLeft = Math.max(0, burnCap(link) - link.click_count);
    const [safeLinkInterstitial, setSafeLinkInterstitial] = useState(link.safe_link_interstitial ?? false);
    const [bioVisible, setBioVisible] = useState(link.bio_visible ?? false);
    // Kept as the link's folder id even when that folder is not in the list,
    // so a save does not clear a folder the select cannot draw.
    const [folderValue, setFolderValue] = useState(link.folder_id != null ? String(link.folder_id) : '');
    const [selectedTagIds, setSelectedTagIds] = useState<number[]>(() => (link.tags ?? []).map(tag => tag.id));
    const [routingRules, setRoutingRules] = useState<RoutingRule[]>([]);
    // Saving replaces every stored rule, so rules are only ever sent once the
    // stored ones have been read: an unread list looks the same as "no rules".
    const [rulesLoad, setRulesLoad] = useState<'loading' | 'loaded' | 'failed'>('loading');
    // Set when the rules could not load because the session ended, which a retry cannot fix.
    const [rulesSessionMessage, setRulesSessionMessage] = useState('');
    const [loadedSignature, setLoadedSignature] = useState('');
    const [rulesAttempt, setRulesAttempt] = useState(0);
    const [showRouting, setShowRouting] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');

    useEffect(() => {
        if (!routingEnabled) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(API_ENDPOINTS.linkRules(link.id));
                if (!res.ok) throw new Error(`Routing rules request failed (${res.status})`);
                const data: unknown = await res.json();
                if (!Array.isArray(data)) throw new Error('Unexpected routing rules response');
                if (cancelled) return;
                const loaded = sortByPriority(data as RoutingRule[]);
                setRoutingRules(loaded);
                setLoadedSignature(rulesSignature(loaded));
                setRulesLoad('loaded');
                if (loaded.length) setShowRouting(true);
            } catch (error) {
                if (cancelled) return;
                setRulesSessionMessage(failureMessage(error, ''));
                setRulesLoad('failed');
            }
        })();
        return () => { cancelled = true; };
    }, [routingEnabled, link.id, rulesAttempt]);

    const retryRulesLoad = () => {
        setRulesSessionMessage('');
        setRulesLoad('loading');
        setRulesAttempt(n => n + 1);
    };

    const handleSave = async () => {
        setSaveError('');

        const expirationChanged = expiresAt !== originalExpiryDate;
        const shouldRemoveExpiration = removeExpiration
            || (Boolean(link.expires_at) && expirationChanged && !expiresAt);
        const startChanged = startsAt !== originalStart;
        const shouldRemoveStart = removeStarts
            || (Boolean(link.starts_at) && startChanged && !startsAt);

        let nextExpiresIso: string | undefined;
        if (expirationChanged && expiresAt && !shouldRemoveExpiration) {
            const parsed = new Date(`${expiresAt}T23:59:00`);
            if (Number.isNaN(parsed.getTime())) {
                setSaveError('Enter a valid expiration');
                return;
            }
            // Date-only value: end of that local day, matching the create form.
            nextExpiresIso = parsed.toISOString();
        }

        let nextStartsIso: string | undefined;
        if (startChanged && startsAt && !shouldRemoveStart) {
            const parsed = datetimeLocalToUtc(startsAt);
            if (!parsed) {
                setSaveError('Enter a valid start date');
                return;
            }
            nextStartsIso = parsed;
        }

        const datesTouched = startChanged || expirationChanged || removeStarts || removeExpiration;
        if (datesTouched) {
            const startInstant = shouldRemoveStart ? null : (nextStartsIso ?? (startChanged ? null : link.starts_at));
            const expiryInstant = shouldRemoveExpiration ? null : (nextExpiresIso ?? (expirationChanged ? null : link.expires_at));
            const startMs = startInstant ? new Date(startInstant).getTime() : NaN;
            const expiryMs = expiryInstant ? new Date(expiryInstant).getTime() : NaN;
            if (!Number.isNaN(startMs) && !Number.isNaN(expiryMs) && startMs >= expiryMs) {
                setSaveError(START_BEFORE_EXPIRY);
                return;
            }
        }

        const limit = clickLimitUpdate({
            raw: maxClicks,
            stored: keepsLimit ? link.max_clicks ?? null : null,
            remove: removeMaxClicks,
            burnOn: capLocked,
        });
        if ('error' in limit) {
            setSaveError(limit.error);
            return;
        }

        setSaving(true);
        const payload: LinkUpdatePayload = {
            original_url: url !== link.original_url ? url : undefined,
            password: password || undefined,
            remove_password: removePassword || undefined,
            remove_expiration: shouldRemoveExpiration || undefined,
            burn_after_reading: burnEnabled ? burnAfterReading : undefined,
            safe_link_interstitial: interstitialEnabled ? safeLinkInterstitial : undefined,
            bio_visible: bioEnabled ? bioVisible : undefined,
        };
        if (title !== (link.title ?? '')) payload.title = title;
        if (notes !== (link.notes ?? '')) payload.notes = notes;
        if (nextExpiresIso) payload.expires_at = nextExpiresIso;
        if (shouldRemoveStart) payload.remove_starts_at = true;
        else if (nextStartsIso) payload.starts_at = nextStartsIso;
        if (limit.max_clicks != null) payload.max_clicks = limit.max_clicks;
        if (limit.remove_max_clicks) payload.remove_max_clicks = true;

        const beforeFolder = link.folder_id ?? null;
        const nextFolder = folderValue ? Number(folderValue) : null;
        if (nextFolder !== beforeFolder) {
            if (nextFolder == null) payload.remove_folder = true;
            else payload.folder_id = nextFolder;
        }

        try {
            await onSave(link.id, payload);

            const beforeTags = (link.tags ?? []).map(tag => tag.id);
            const added = selectedTagIds.filter(id => !beforeTags.includes(id));
            const removed = beforeTags.filter(id => !selectedTagIds.includes(id));
            try {
                if (added.length > 0) {
                    const response = await authFetch(API_ENDPOINTS.linkTags(link.id), {
                        method: 'POST',
                        body: JSON.stringify({ tag_ids: added }),
                    });
                    if (!response.ok) throw new Error(await responseError(response, 'Failed to update tags'));
                }
                if (removed.length > 0) {
                    const response = await authFetch(API_ENDPOINTS.linkTags(link.id), {
                        method: 'DELETE',
                        body: JSON.stringify({ tag_ids: removed }),
                    });
                    if (!response.ok) throw new Error(await responseError(response, 'Failed to update tags'));
                }
            } finally {
                // The list was reloaded with the link itself, before its tags changed.
                if (added.length + removed.length > 0) onTagsSaved?.();
            }

            const rules = routingRules.filter(r => r.destination_url.trim());
            if (routingEnabled && rulesLoad === 'loaded' && rulesSignature(rules) !== loadedSignature) {
                const response = await authFetch(API_ENDPOINTS.linkRules(link.id), {
                    method: 'PUT',
                    body: JSON.stringify({ rules: rulesPayload(rules) }),
                });
                if (!response.ok) {
                    throw new Error(await responseError(response, 'Failed to update routing rules'));
                }
            }

            onClose();
            const editId = link.id;
            requestAnimationFrame(() => {
                document.querySelector<HTMLElement>(`[data-edit-link="${editId}"]`)?.focus();
            });
        } catch (error) {
            setSaveError(error instanceof Error ? error.message : 'Failed to update link');
        } finally {
            setSaving(false);
        }
    };

    return (
        <DialogFrame
            title="Edit link"
            wide
            busy={saving}
            onClose={onClose}
            footer={(
                <>
                    {saveError && <p role="alert" className="w-full font-medium text-danger">{saveError}</p>}
                    <button type="button" onClick={onClose} disabled={saving} className={quietButton}>Cancel</button>
                    <button type="button" onClick={handleSave} disabled={saving} className={mainButton}>
                        {saving ? 'Saving…' : 'Save changes'}
                    </button>
                </>
            )}
        >
            <div className="space-y-5">
                <p className="font-display text-xl font-extrabold text-ink [overflow-wrap:anywhere]">/{link.code}</p>
                <div>
                    <label htmlFor="edit-url" className={label}>Destination URL</label>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                        <input
                            id="edit-url"
                            type="url"
                            value={url}
                            onChange={(e) => setUrl(e.target.value)}
                            className={`${field} flex-1 font-mono`}
                        />
                        <DestinationCheckButton
                            pending={destination.pending}
                            disabled={!url.trim()}
                            onClick={() => void destination.check()}
                            className="w-full sm:w-auto"
                        />
                    </div>
                    <div className="mt-1.5">
                        <DestinationStatus status={destination.status} />
                    </div>
                </div>

                <div>
                    <label htmlFor="edit-title" className={label}>
                        Title
                    </label>
                    <input
                        id="edit-title"
                        type="text"
                        value={title}
                        maxLength={MAX_TITLE_CHARS}
                        onChange={(e) => setTitle(e.target.value.slice(0, MAX_TITLE_CHARS))}
                        placeholder="Private unless the link is on your bio page"
                        className={field}
                    />
                </div>

                <div>
                    <label htmlFor="edit-notes" className={label}>Notes</label>
                    <textarea
                        id="edit-notes"
                        rows={3}
                        maxLength={MAX_NOTES_CHARS}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value.slice(0, MAX_NOTES_CHARS))}
                        placeholder="Private notes about this link"
                        className={`${field} resize-y py-2.5`}
                    />
                    <CharCount length={notes.length} max={MAX_NOTES_CHARS} />
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                        <label htmlFor="edit-folder" className={label}>Folder</label>
                        <select
                            id="edit-folder"
                            value={folderValue}
                            onChange={(event) => setFolderValue(event.target.value)}
                            className={field}
                        >
                            <option value="">No folder</option>
                            {folders.map(folder => (
                                <option key={folder.id} value={folder.id}>{folder.name}</option>
                            ))}
                            {link.folder_id != null && !folders.some(folder => folder.id === link.folder_id) && (
                                <option value={link.folder_id}>Current folder</option>
                            )}
                        </select>
                    </div>
                    <fieldset>
                        <legend className={label}>Tags</legend>
                        {catalogState === 'loading' ? (
                            <p className="text-muted">Loading…</p>
                        ) : catalogState === 'failed' ? (
                            <p className="text-muted">{CATALOG_FAILED}</p>
                        ) : tags.length === 0 ? (
                            <p className="text-muted">No tags yet</p>
                        ) : (
                            <div className="flex flex-wrap gap-x-5">
                                {tags.map(tag => {
                                    const color = swatchColor(tag.color);
                                    return (
                                        <label key={tag.id} className={checkRow}>
                                            <input
                                                type="checkbox"
                                                checked={selectedTagIds.includes(tag.id)}
                                                onChange={() => {
                                                    setSelectedTagIds(current => (
                                                        current.includes(tag.id)
                                                            ? current.filter(id => id !== tag.id)
                                                            : [...current, tag.id]
                                                    ));
                                                }}
                                                className={checkbox}
                                            />
                                            {color && (
                                                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                                            )}
                                            {tag.name}
                                        </label>
                                    );
                                })}
                            </div>
                        )}
                    </fieldset>
                </div>

                <section className="border-t border-line2 pt-4">
                    <h3 className="mb-3 text-lg">When and for whom it opens</h3>
                    <div className="grid items-start gap-5 sm:grid-cols-2">
                        <div>
                            <label htmlFor="edit-password" className={label}>
                                {link.has_password ? 'Change password' : 'Add password'}
                            </label>
                            <input
                                id="edit-password"
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder={link.has_password ? 'Leave empty to keep current' : 'Optional'}
                                className={field}
                            />
                            {link.has_password && (
                                <label className={checkRow}>
                                    <input
                                        type="checkbox"
                                        checked={removePassword}
                                        onChange={(e) => setRemovePassword(e.target.checked)}
                                        className={checkbox}
                                    />
                                    Remove password protection
                                </label>
                            )}
                        </div>

                        <div>
                            <label htmlFor="edit-expires" className={label}>Expiration date</label>
                            <input
                                id="edit-expires"
                                type="date"
                                value={expiresAt}
                                onChange={(e) => setExpiresAt(e.target.value)}
                                className={field}
                                min={localIsoDate()}
                            />
                            {link.expires_at && (
                                <label className={checkRow}>
                                    <input
                                        type="checkbox"
                                        checked={removeExpiration}
                                        onChange={(e) => setRemoveExpiration(e.target.checked)}
                                        className={checkbox}
                                    />
                                    Remove expiration date
                                </label>
                            )}
                        </div>

                        <div>
                            <label htmlFor="edit-starts" className={label}>
                                Start date
                            </label>
                            <input
                                id="edit-starts"
                                type="datetime-local"
                                step={60}
                                value={startsAt}
                                onChange={(e) => setStartsAt(e.target.value)}
                                disabled={removeStarts}
                                className={field}
                            />
                            {link.starts_at && (
                                <label className={checkRow}>
                                    <input
                                        type="checkbox"
                                        checked={removeStarts}
                                        onChange={(e) => setRemoveStarts(e.target.checked)}
                                        className={checkbox}
                                    />
                                    Remove start date
                                </label>
                            )}
                        </div>

                        <div>
                            <label htmlFor="edit-max-clicks" className={label}>
                                Click limit
                            </label>
                            <input
                                id="edit-max-clicks"
                                type="number"
                                min={1}
                                step={1}
                                inputMode="numeric"
                                disabled={capLocked || removeMaxClicks}
                                aria-describedby="edit-max-clicks-hint"
                                placeholder={keepsLimit ? 'Leave empty to keep the current limit' : 'No limit'}
                                value={capLocked ? String(burnCap(link)) : maxClicks}
                                onChange={(e) => {
                                    setLimitTouched(true);
                                    setMaxClicks(e.target.value);
                                }}
                                className={field}
                            />
                            <p id="edit-max-clicks-hint" className={hint}>
                                {capLocked ? burnLeftHint(opensLeft) : CLICK_LIMIT_HINT}
                            </p>
                            {link.max_clicks != null && (
                                <label className={checkRow}>
                                    <input
                                        type="checkbox"
                                        checked={capLocked ? false : removeMaxClicks}
                                        disabled={capLocked}
                                        onChange={(e) => setRemoveMaxClicks(e.target.checked)}
                                        className={checkbox}
                                    />
                                    Remove limit
                                </label>
                            )}
                        </div>
                    </div>
                </section>

                {burnEnabled && (
                    <div>
                        <label className={checkRow}>
                            <input
                                type="checkbox"
                                checked={burnAfterReading}
                                onChange={(e) => {
                                    const next = e.target.checked;
                                    setBurnAfterReading(next);
                                    // A remove sent beside burn-on is ignored by the server
                                    // and would look like the cap was cleared.
                                    if (next) setRemoveMaxClicks(false);
                                    if (!next && (link.burn_after_reading ?? false) && !limitTouched) {
                                        setMaxClicks('');
                                    }
                                }}
                                className={checkbox}
                            />
                            <span>
                                Burn after reading{opensLeft > 0 && ` — ${burnPromise(opensLeft, link.click_count)}, then self-destructs`}
                            </span>
                        </label>
                        {link.burned_at && (
                            <p className="font-medium text-danger">This link has already been burned.</p>
                        )}
                    </div>
                )}

                {interstitialEnabled && (
                    <label className={checkRow}>
                        <input
                            type="checkbox"
                            checked={safeLinkInterstitial}
                            onChange={(e) => setSafeLinkInterstitial(e.target.checked)}
                            className={checkbox}
                        />
                        Show a safety interstitial before redirecting
                    </label>
                )}

                {bioEnabled && (
                    <label className={checkRow}>
                        <input
                            type="checkbox"
                            checked={bioVisible}
                            onChange={(e) => setBioVisible(e.target.checked)}
                            className={checkbox}
                        />
                        Show this link on my bio page
                    </label>
                )}

                {routingEnabled && (
                    <div className="border-t border-line pt-4">
                        <button
                            type="button"
                            onClick={() => setShowRouting(v => !v)}
                            disabled={rulesLoad === 'failed'}
                            aria-expanded={showRouting}
                            className={textButton}
                        >
                            <span>
                                Smart routing{routingRules.length > 0 ? ` (${routingRules.length})` : ''}
                            </span>
                            <ChevronDown className={`h-5 w-5 transition-transform ${showRouting ? 'rotate-180' : ''}`} aria-hidden="true" />
                        </button>
                        {rulesLoad === 'failed' && (
                            <div role="alert" className="mt-2 text-danger">
                                {rulesSessionMessage ? (
                                    <p>{rulesSessionMessage}</p>
                                ) : (
                                    <>
                                        <p>
                                            Couldn't load this link's routing rules, so they can't be edited right now.
                                            The rules it has stay as they are and your other changes still save.
                                        </p>
                                        <button type="button" onClick={retryRulesLoad} className={textButton}>
                                            Try again
                                        </button>
                                    </>
                                )}
                            </div>
                        )}
                        {showRouting && rulesLoad !== 'failed' && (
                            <div className="mt-3">
                                {rulesLoad === 'loading' ? (
                                    <p className="text-muted">Loading routing rules…</p>
                                ) : (
                                    <RoutingRulesEditor rules={routingRules} onChange={setRoutingRules} />
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </DialogFrame>
    );
}
