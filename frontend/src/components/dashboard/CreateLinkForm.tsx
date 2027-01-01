import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, Copy, Lock, Calendar, Flame, ShieldCheck, MousePointer } from 'lucide-react';
import { API_ENDPOINTS, SessionExpiredError, authFetch, responseError, shortLinkBase, shortLinkHost, type CheckCodeResponse } from '../../config/api';
import logger from '../../utils/logger';
import { savePendingUrl } from '../../utils/pendingUrl';
import { addressProblem, withScheme } from '../../utils/withScheme';
import { localIsoDate } from '../../utils/localIsoDate';
import type { AppSettings } from './types';
import { swatchColor, type CatalogItem } from './linkScope';
import CharCount from './CharCount';
import UtmBuilder from './UtmBuilder';
import { DestinationCheckButton, DestinationStatus } from './DestinationCheck';
import { useDestinationCheck } from './useDestinationCheck';
import {
    CLICK_LIMIT_ERROR,
    CLICK_LIMIT_HINT,
    MAX_NOTES_CHARS,
    START_BEFORE_EXPIRY,
    aliasHintFrom,
    burnCapHint,
    datetimeLocalToUtc,
    parseClickLimit,
    type AliasHint,
} from './linkFields';

interface CreateLinkFormProps {
    appSettings: AppSettings;
    /** Homepage URL taken before this form mounts. Ignored after the first render. */
    initialUrl: string;
    onCreated: () => void;
    onError: (message: string) => void;
    /** Folders in the current context. Omitted fields stay off the create body. */
    folders?: CatalogItem[];
    tags?: CatalogItem[];
    /** Set while a team's links are open. The new link is created in that team. */
    orgId?: number | null;
    orgName?: string | null;
}

function isAbort(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'name' in error && (error as { name: unknown }).name === 'AbortError';
}

const fieldClass = 'min-h-11 w-full rounded-lg border border-faint bg-surface px-3 text-ink';
const labelText = 'font-semibold text-ink mb-1.5';
const labelClass = `block ${labelText}`;
const iconLabelClass = `flex items-center gap-1.5 ${labelText}`;

export default function CreateLinkForm({
    appSettings,
    initialUrl,
    onCreated,
    onError,
    folders = [],
    tags = [],
    orgId = null,
    orgName = null,
}: CreateLinkFormProps) {
    const [newUrl, setNewUrl] = useState(initialUrl);
    // The address as it is now, for an answer that comes after a later render.
    const urlNow = useRef(newUrl);
    urlNow.current = newUrl;
    const [alias, setAlias] = useState('');
    const [aliasHint, setAliasHint] = useState<AliasHint | null>(null);
    const [title, setTitle] = useState('');
    const [notes, setNotes] = useState('');
    const [password, setPassword] = useState('');
    const [expiresAt, setExpiresAt] = useState('');
    const [expiresTime, setExpiresTime] = useState('23:59');
    const [startsAt, setStartsAt] = useState('');
    const [maxClicks, setMaxClicks] = useState('');
    const [creating, setCreating] = useState(false);
    // The link just made, ready to copy, until the next one is started.
    const [created, setCreated] = useState('');
    const [createdCopied, setCreatedCopied] = useState(false);
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [burnAfterReading, setBurnAfterReading] = useState(false);
    const [safeLinkInterstitial, setSafeLinkInterstitial] = useState(false);
    const [folderId, setFolderId] = useState('');
    const [tagIds, setTagIds] = useState<number[]>([]);
    const destination = useDestinationCheck(withScheme(newUrl));

    // A UTM answer can land after a create cleared the form, while the panel it
    // came from animates away with the old destination still in its props.
    // Only the destination it was built from may be replaced.
    const applyUtm = (next: string, builtFrom: string) => {
        setNewUrl(current => (withScheme(current) === builtFrom ? next : current));
    };

    // A folder or tag from the previous context cannot be filed on a link in this one.
    useEffect(() => {
        setFolderId('');
        setTagIds([]);
    }, [orgId]);

    // Below the configured minimum the server only repeats the length rule,
    // so the form waits until the alias could actually be free or taken.
    useEffect(() => {
        if (!appSettings.custom_aliases_enabled) return;
        const code = alias;
        if (code.length < appSettings.min_alias_length) {
            setAliasHint(null);
            return;
        }
        // Drop the previous answer immediately so a slow response cannot sit
        // under an alias it was not about.
        setAliasHint(null);
        const controller = new AbortController();
        let ignore = false;
        const timer = window.setTimeout(async () => {
            try {
                const res = await authFetch(`${API_ENDPOINTS.checkCode}?${new URLSearchParams({ code })}`, {
                    signal: controller.signal,
                });
                if (ignore) return;
                if (!res.ok) {
                    // A 429 here says how long to wait; anything else that
                    // failed is still worth a word rather than a silent blank.
                    const text = await responseError(res, 'Could not check this alias');
                    if (!ignore) setAliasHint({ text, ok: false });
                    return;
                }
                const data = await res.json() as CheckCodeResponse;
                if (ignore || data.code !== code) return;
                setAliasHint(aliasHintFrom(data));
            } catch (error) {
                if (ignore || isAbort(error)) return;
                setAliasHint(null);
            }
        }, 300);
        return () => {
            ignore = true;
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [alias, appSettings.custom_aliases_enabled, appSettings.min_alias_length]);

    // Clipboard is read only from this click. A mount or focus listener prompts
    // (or, in some browsers, reads) without the user asking.
    const pasteClipboardUrl = async () => {
        try {
            const text = (await navigator.clipboard.readText()).trim();
            const address = withScheme(text);
            if (/^https?:/i.test(address) && !addressProblem(address)) {
                setNewUrl(text);
                onError('');
            } else {
                onError('The clipboard does not hold a web address');
            }
        } catch {
            onError('Clipboard access was denied. Paste the URL into the field instead.');
        }
    };

    const copyCreated = async () => {
        try {
            await navigator.clipboard.writeText(created);
            setCreatedCopied(true);
        } catch {
            onError('Clipboard access was denied. Select the link and copy it instead.');
        }
    };

    const handleCreate = async (e: FormEvent) => {
        e.preventDefault();
        setCreating(true);
        setCreated('');
        setCreatedCopied(false);
        onError('');
        const address = withScheme(newUrl);
        const problem = addressProblem(address);
        if (problem) {
            onError(problem);
            setCreating(false);
            return;
        }

        // Validate alias length if provided
        if (alias) {
            if (alias.length < appSettings.min_alias_length) {
                onError(`Alias must be at least ${appSettings.min_alias_length} characters`);
                setCreating(false);
                return;
            }
            if (alias.length > appSettings.max_alias_length) {
                onError(`Alias must be at most ${appSettings.max_alias_length} characters`);
                setCreating(false);
                return;
            }
            // Check for valid characters
            if (!/^[a-zA-Z0-9_-]+$/.test(alias)) {
                onError('Alias can only contain letters, numbers, hyphens, and underscores');
                setCreating(false);
                return;
            }
            // Check for leading/trailing special chars
            if (/^[-_]|[-_]$/.test(alias)) {
                onError('Alias cannot start or end with hyphen or underscore');
                setCreating(false);
                return;
            }
        }

        // Burn is stored as a one-click cap when no cap is sent. A number here
        // would replace that, so the field is disabled and left out of the body.
        let clickLimit: number | null = null;
        if (!burnAfterReading && maxClicks.trim()) {
            const parsed = parseClickLimit(maxClicks);
            if (!parsed.ok) {
                onError(CLICK_LIMIT_ERROR);
                setCreating(false);
                return;
            }
            clickLimit = parsed.value;
        }

        let expirationDate: string | undefined;
        if (expiresAt) {
            const parsed = new Date(`${expiresAt}T${expiresTime || '23:59'}:00`);
            if (Number.isNaN(parsed.getTime())) {
                onError('Enter a valid expiration');
                setCreating(false);
                return;
            }
            expirationDate = parsed.toISOString();
        }

        let startDate: string | undefined;
        if (startsAt) {
            const parsed = datetimeLocalToUtc(startsAt);
            if (!parsed) {
                onError('Enter a valid start date');
                setCreating(false);
                return;
            }
            startDate = parsed;
        }
        if (startDate && expirationDate && new Date(startDate).getTime() >= new Date(expirationDate).getTime()) {
            onError(START_BEFORE_EXPIRY);
            setCreating(false);
            return;
        }

        const body: Record<string, unknown> = { original_url: address };
        if (alias) body.custom_alias = alias;
        if (title) body.title = title;
        if (notes) body.notes = notes;
        if (password) body.password = password;
        if (expirationDate) body.expires_at = expirationDate;
        if (startDate) body.starts_at = startDate;
        if (clickLimit != null) body.max_clicks = clickLimit;
        if (burnAfterReading) body.burn_after_reading = true;
        if (safeLinkInterstitial) body.safe_link_interstitial = true;
        if (orgId != null) body.org_id = orgId;
        // One that was deleted since it was picked is no longer on the form, and
        // the server would refuse the whole link for it.
        if (folders.some(folder => String(folder.id) === folderId)) body.folder_id = Number(folderId);
        const liveTagIds = tagIds.filter(id => tags.some(tag => tag.id === id));
        if (liveTagIds.length > 0) body.tag_ids = liveTagIds.sort((a, b) => a - b);

        try {
            const res = await authFetch(API_ENDPOINTS.links, {
                method: 'POST',
                body: JSON.stringify(body),
            });

            if (res.ok) {
                const link: { code?: string } | null = await res.json().catch(() => null);
                if (link?.code) setCreated(`${shortLinkBase()}/${link.code}`);
                // The next address may have been typed while this one was on its
                // way. It stays, with whatever was set for it since; what was
                // sent with this link does not pass to the next.
                const typedNext = urlNow.current !== newUrl;
                const reset = <T,>(set: (next: (now: T) => T) => void, sent: T, empty: T) => {
                    set(now => (typedNext && now !== sent ? now : empty));
                };
                reset(setNewUrl, newUrl, '');
                reset(setAlias, alias, '');
                reset(setTitle, title, '');
                reset(setNotes, notes, '');
                reset(setPassword, password, '');
                reset(setExpiresAt, expiresAt, '');
                reset(setExpiresTime, expiresTime, '23:59');
                reset(setStartsAt, startsAt, '');
                reset(setMaxClicks, maxClicks, '');
                reset(setBurnAfterReading, burnAfterReading, false);
                reset(setSafeLinkInterstitial, safeLinkInterstitial, false);
                reset(setFolderId, folderId, '');
                reset(setTagIds, tagIds, []);
                if (!typedNext) setShowAdvanced(false);
                onCreated();
            } else {
                const message = await responseError(res, 'Failed to create link');
                // The verification email opens a new tab; the address is
                // waiting in the form there.
                if (res.status === 403 && /verify your email/i.test(message)) savePendingUrl(address);
                onError(message);
            }
        } catch (error) {
            logger.error('Failed to create link', error);
            if (error instanceof SessionExpiredError) {
                // The session ended while the page was open. authFetch is
                // sending the user to /login; the URL comes back with them.
                savePendingUrl(address);
                onError(error.message);
            } else {
                onError('Network error. Please try again.');
            }
        } finally {
            setCreating(false);
        }
    };

    const limitHint = burnAfterReading ? burnCapHint(1) : CLICK_LIMIT_HINT;

    return (
        <div className={`rounded-2xl p-1.5 ${orgId != null && orgName ? 'pt-3' : ''} bg-primary-600 sm:p-3`}>
            <h2 className="sr-only">Create new link</h2>
            {orgId != null && orgName && (
                <p className="mb-2 px-2 text-white">Creating in {orgName}</p>
            )}
            <form onSubmit={handleCreate}>
                <div className="flex gap-1 rounded-lg bg-white p-1">
                    <label htmlFor="create-url" className="sr-only">Destination URL</label>
                    <input
                        id="create-url"
                        type="text"
                        inputMode="url"
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        required
                        placeholder="Paste a long address"
                        className="min-h-[3.25rem] min-w-0 flex-1 rounded-lg px-3 text-lg"
                        value={newUrl}
                        onChange={(e) => setNewUrl(e.target.value)}
                    />
                    {!newUrl && (
                        <button
                            type="button"
                            onClick={pasteClipboardUrl}
                            className="hidden min-h-[3.25rem] shrink-0 items-center rounded-lg px-4 font-bold text-primary-600 hover:bg-primary-50 sm:inline-flex"
                        >
                            Paste
                        </button>
                    )}
                    <button
                        type="submit"
                        disabled={creating}
                        className="min-h-[3.25rem] shrink-0 rounded-lg bg-ink px-5 text-lg font-bold text-white hover:bg-primary-900 disabled:opacity-80 sm:px-8"
                    >
                        {creating ? 'Shortening…' : 'Shorten'}
                    </button>
                </div>

                {/* The rest waits until there is an address to do it with. */}
                {(newUrl.trim() || alias || showAdvanced) && (
                    <div className="mt-1.5 rounded-lg bg-white p-4 sm:mt-3 sm:p-5">
                        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                            {appSettings.custom_aliases_enabled && (
                                <div className="flex min-w-0 flex-1 items-center gap-1 sm:min-w-[20rem]">
                                    <label htmlFor="create-alias" className="min-w-0 truncate font-semibold">
                                        <span className="sr-only">Custom alias: </span>{shortLinkHost()}/
                                    </label>
                                    <input
                                        id="create-alias"
                                        type="text"
                                        autoComplete="off"
                                        autoCapitalize="off"
                                        spellCheck={false}
                                        placeholder="your own ending"
                                        aria-describedby={aliasHint ? 'create-alias-hint' : undefined}
                                        className="min-h-11 min-w-0 flex-1 rounded-lg border border-faint px-3"
                                        value={alias}
                                        onChange={(e) => setAlias(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                                        minLength={appSettings.min_alias_length}
                                        maxLength={appSettings.max_alias_length}
                                    />
                                </div>
                            )}
                            <div className="flex flex-wrap items-center gap-x-5">
                                <button
                                    type="button"
                                    aria-expanded={showAdvanced}
                                    onClick={() => setShowAdvanced(!showAdvanced)}
                                    className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary-600 underline-offset-4 hover:underline"
                                >
                                    <ChevronDown className={`h-5 w-5 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} aria-hidden="true" />
                                    Password, dates and more
                                </button>
                                <DestinationCheckButton
                                    pending={destination.pending}
                                    disabled={!newUrl.trim()}
                                    onClick={() => void destination.check()}
                                />
                            </div>
                        </div>
                        {aliasHint && (
                            <p
                                id="create-alias-hint"
                                role="status"
                                className={`mt-2 font-medium ${aliasHint.ok ? 'text-success' : 'text-danger'}`}
                            >
                                {aliasHint.text}
                            </p>
                        )}
                        {destination.status && (
                            <div className="mt-2">
                                <DestinationStatus status={destination.status} />
                            </div>
                        )}

                {showAdvanced && (
                    <div className="animate-fade-in">
                        <div className="space-y-4 mt-4 pt-4 border-t border-line">
                            {/* Title - full width */}
                            <div>
                                <label htmlFor="create-title" className={labelClass}>
                                    Title (private unless the link is on your bio page)
                                </label>
                                <input
                                    id="create-title"
                                    type="text"
                                    placeholder="e.g. Marketing campaign Q1"
                                    className={fieldClass}
                                    value={title}
                                    onChange={(e) => setTitle(e.target.value)}
                                    maxLength={100}
                                />
                            </div>

                            <div>
                                <label htmlFor="create-notes" className={labelClass}>Notes</label>
                                <textarea
                                    id="create-notes"
                                    rows={3}
                                    maxLength={MAX_NOTES_CHARS}
                                    placeholder="Private notes about this link"
                                    className={`${fieldClass} py-2.5 resize-y`}
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value.slice(0, MAX_NOTES_CHARS))}
                                />
                                <CharCount length={notes.length} max={MAX_NOTES_CHARS} />
                            </div>

                            <div className="grid sm:grid-cols-2 gap-4">
                                <div>
                                    <label htmlFor="create-folder" className={labelClass}>Folder</label>
                                    <select
                                        id="create-folder"
                                        value={folderId}
                                        onChange={(event) => setFolderId(event.target.value)}
                                        className={fieldClass}
                                    >
                                        <option value="">No folder</option>
                                        {folders.map(folder => (
                                            <option key={folder.id} value={folder.id}>{folder.name}</option>
                                        ))}
                                    </select>
                                </div>
                                <fieldset>
                                    <legend className={labelClass}>Tags</legend>
                                    {tags.length === 0 ? (
                                        <p className="text-sm text-muted">No tags yet</p>
                                    ) : (
                                        <div className="flex flex-wrap gap-2">
                                            {tags.map(tag => {
                                                const color = swatchColor(tag.color);
                                                return (
                                                    <label key={tag.id} className="inline-flex items-center gap-1.5 text-sm text-muted">
                                                        <input
                                                            type="checkbox"
                                                            checked={tagIds.includes(tag.id)}
                                                            onChange={() => {
                                                                setTagIds(current => (
                                                                    current.includes(tag.id)
                                                                        ? current.filter(id => id !== tag.id)
                                                                        : [...current, tag.id]
                                                                ));
                                                            }}
                                                            className="h-4 w-4 rounded border-line2 text-primary-600 focus:ring-primary-500"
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

                            <div className="grid sm:grid-cols-2 gap-4">
                                <div>
                                    <label htmlFor="create-password" className={iconLabelClass}>
                                        <Lock className="h-3.5 w-3.5" />
                                        Password Protection
                                    </label>
                                    <input
                                        id="create-password"
                                        type="password"
                                        placeholder="Leave empty for no password"
                                        className={fieldClass}
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                    />
                                </div>
                                <div>
                                    <label htmlFor="create-expires" className={iconLabelClass}>
                                        <Calendar className="h-3.5 w-3.5" />
                                        Expiration
                                    </label>
                                    <div className="flex gap-2">
                                        <input
                                            id="create-expires"
                                            type="date"
                                            className="flex-1 min-h-11 min-w-0 rounded-lg border border-faint bg-surface px-3 text-ink"
                                            value={expiresAt}
                                            onChange={(e) => setExpiresAt(e.target.value)}
                                            min={localIsoDate()}
                                        />
                                        <input
                                            type="time"
                                            aria-label="Expiration time"
                                            className="min-h-11 w-32 rounded-lg border border-faint bg-surface px-3 text-ink"
                                            value={expiresTime}
                                            onChange={(e) => setExpiresTime(e.target.value)}
                                        />
                                    </div>
                                    <p className="text-sm text-muted mt-1.5">
                                        Your timezone: {Intl.DateTimeFormat().resolvedOptions().timeZone}
                                        {expiresAt && expiresTime && (
                                            <span className="ml-2">
                                                → Expires: {new Date(`${expiresAt}T${expiresTime}`).toLocaleString()}
                                            </span>
                                        )}
                                    </p>
                                </div>
                            </div>

                            <div className="grid sm:grid-cols-2 gap-4">
                                <div>
                                    <label htmlFor="create-starts" className={iconLabelClass}>
                                        <Calendar className="h-3.5 w-3.5" />
                                        Start date
                                    </label>
                                    <input
                                        id="create-starts"
                                        type="datetime-local"
                                        step={60}
                                        className={fieldClass}
                                        value={startsAt}
                                        onChange={(e) => setStartsAt(e.target.value)}
                                    />
                                    <p className="text-sm text-muted mt-1.5">
                                        Your timezone: {Intl.DateTimeFormat().resolvedOptions().timeZone}
                                        {startsAt && !Number.isNaN(new Date(startsAt).getTime()) && (
                                            <span className="ml-2">
                                                → Starts: {new Date(startsAt).toLocaleString()}
                                            </span>
                                        )}
                                    </p>
                                </div>
                                <div>
                                    <label htmlFor="create-max-clicks" className={iconLabelClass}>
                                        <MousePointer className="h-3.5 w-3.5" />
                                        Click limit
                                    </label>
                                    <input
                                        id="create-max-clicks"
                                        type="number"
                                        inputMode="numeric"
                                        disabled={burnAfterReading}
                                        aria-describedby="create-max-clicks-hint"
                                        placeholder="No limit"
                                        className={`${fieldClass} disabled:opacity-70`}
                                        value={burnAfterReading ? '1' : maxClicks}
                                        onChange={(e) => setMaxClicks(e.target.value)}
                                    />
                                    <p id="create-max-clicks-hint" className="text-sm text-muted mt-1.5">
                                        {limitHint}
                                    </p>
                                </div>
                            </div>

                            <UtmBuilder url={withScheme(newUrl)} onApply={applyUtm} />

                            {appSettings.burn_after_reading_enabled && (
                                <label className="flex items-center gap-2.5 text-sm text-muted cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={burnAfterReading}
                                        onChange={(e) => setBurnAfterReading(e.target.checked)}
                                        className="h-4 w-4 rounded border-line2 text-primary-600 focus:ring-primary-500"
                                    />
                                    <span className="inline-flex items-center gap-1.5">
                                        <Flame className="h-3.5 w-3.5 text-primary-600" />
                                        Burn after reading — opens once, then self-destructs
                                    </span>
                                </label>
                            )}

                            {appSettings.safe_link_interstitial_enabled && (
                                <label className="flex items-center gap-2.5 text-sm text-muted cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={safeLinkInterstitial}
                                        onChange={(e) => setSafeLinkInterstitial(e.target.checked)}
                                        className="h-4 w-4 rounded border-line2 text-primary-600 focus:ring-primary-500"
                                    />
                                    <span className="inline-flex items-center gap-1.5">
                                        <ShieldCheck className="h-3.5 w-3.5 text-primary-600" />
                                        Show a safety interstitial before redirecting
                                    </span>
                                </label>
                            )}
                        </div>
                    </div>
                )}
                    </div>
                )}
            </form>

            {created && (
                <div role="status" className="mt-1.5 flex items-center gap-3 rounded-lg bg-sand p-1 pl-4 sm:mt-3">
                    <a href={created} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono font-bold text-ink underline-offset-4 hover:underline">
                        {created.replace(/^https?:\/\//, '')}
                    </a>
                    <button
                        type="button"
                        onClick={copyCreated}
                        className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg bg-ink px-4 font-bold text-white hover:bg-primary-900"
                    >
                        {createdCopied ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
                        {createdCopied ? 'Copied' : <span>Copy<span className="max-sm:sr-only"> the new link</span></span>}
                    </button>
                </div>
            )}
        </div>
    );
}
