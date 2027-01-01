import { useRef, useState } from 'react';
import { CircleAlert, Copy, Loader2, Trash2 } from 'lucide-react';
import { API_BASE_URL, API_ENDPOINTS, authFetch, responseError } from '../../config/api';
import { formatDate } from '../../utils';
import { field, label, mainButton, quietButton, textButton } from '../dashboard/controls';
import { errorMessage, type ApiKeyRow, type PartProps } from './types';

type ApiKeyScopeChoice = 'full' | 'read_only';
type ApiKeyExpiryChoice = 'never' | '30' | '90' | '365';

const EXAMPLE_KEY = 'opn_your_api_key';

const CURL_EXAMPLE = `curl -X POST ${API_ENDPOINTS.links} \\
  -H "Authorization: Bearer ${EXAMPLE_KEY}" \\
  -H "Content-Type: application/json" \\
  -d '{"original_url": "https://example.com/a/long/address"}'`;

const MCP_EXAMPLE = JSON.stringify({
    mcpServers: {
        opn: {
            command: 'npx',
            args: ['-y', 'opn-mcp'],
            env: { OPN_API_KEY: EXAMPLE_KEY, OPN_BASE_URL: API_BASE_URL },
        },
    },
}, null, 2);

function selectText(element: HTMLElement | null) {
    if (!element) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

/** A key or an example, with a button that copies it, or selects it when the browser refuses. */
function CopyBlock({ text, name, thing, primary = false, onCopied }: {
    text: string;
    /** Full name of the button. */
    name: string;
    /** What the failure message calls the text: "key", "example". */
    thing: string;
    primary?: boolean;
    onCopied: () => void;
}) {
    const ref = useRef<HTMLElement>(null);
    const [failed, setFailed] = useState(false);
    const copy = async () => {
        try {
            // Throws when there is no clipboard API (a page served over plain
            // HTTP has none) and when the browser refuses the write.
            await navigator.clipboard.writeText(text);
            setFailed(false);
            onCopied();
        } catch {
            // Select it so Ctrl/Cmd+C still works, and say it was not copied.
            selectText(ref.current);
            setFailed(true);
        }
    };
    return (
        <>
            <pre
                // A key is one word and has to be seen whole; a command keeps its lines and scrolls.
                {...(text.includes('\n') ? { tabIndex: 0, role: 'region', 'aria-label': name.replace(/^Copy /, '') } : {})}
                className={`rounded-lg bg-primary-50 p-4 font-mono text-[0.95rem] leading-relaxed text-ink ${text.includes('\n') ? 'overflow-x-auto' : 'whitespace-pre-wrap [overflow-wrap:anywhere]'}`}
            ><code ref={ref} className="select-all">{text}</code></pre>
            <button type="button" onClick={copy} aria-label={name} className={`${primary ? mainButton : quietButton} mt-2`}>
                <Copy className="h-5 w-5" aria-hidden="true" />
                Copy
            </button>
            {failed && (
                <p role="alert" className="mt-2 font-medium text-danger">
                    Could not copy automatically. The {thing} is selected: press Ctrl+C (Cmd+C on a Mac) to copy it.
                </p>
            )}
        </>
    );
}

interface ApiKeysPartProps extends Pick<PartProps, 'onError' | 'onSuccess'> {
    /** Null when the list could not be loaded, which the page says above this part. */
    apiKeys: ApiKeyRow[] | null;
    onKeys: (change: (keys: ApiKeyRow[] | null) => ApiKeyRow[] | null) => void;
}

export default function ApiKeysPart({ apiKeys, onKeys, onError, onSuccess }: ApiKeysPartProps) {
    const [newKeyName, setNewKeyName] = useState('');
    const [keyScope, setKeyScope] = useState<ApiKeyScopeChoice>('full');
    const [keyExpiry, setKeyExpiry] = useState<ApiKeyExpiryChoice>('never');
    const [createdApiKey, setCreatedApiKey] = useState<string | null>(null);
    const [creatingKey, setCreatingKey] = useState(false);

    const handleCreateApiKey = async (e: React.FormEvent) => {
        e.preventDefault();
        setCreatingKey(true);
        onError('');
        onSuccess('');
        try {
            const body: { name?: string; scope: ApiKeyScopeChoice; expires_in_days?: number } = {
                scope: keyScope,
            };
            if (newKeyName) body.name = newKeyName;
            if (keyExpiry !== 'never') body.expires_in_days = Number(keyExpiry);
            const res = await authFetch(API_ENDPOINTS.apiKeys, {
                method: 'POST',
                body: JSON.stringify(body),
            });
            if (!res.ok) {
                throw new Error(await responseError(res, 'Failed to create API key'));
            }
            const data = await res.json();
            setCreatedApiKey(data.key);
            setNewKeyName('');
            setKeyScope('full');
            setKeyExpiry('never');
            onSuccess("API key created — copy it now, it won't be shown again.");
            // No reload here: one that fails can take the page away, and the
            // key with it. The plaintext secret is shown once.
            if (data.id != null) {
                // Not onto a list that did not load: one key would look like all of them.
                onKeys(prev => prev && [{
                    id: data.id,
                    name: data.name || 'API key',
                    key_prefix: data.key_prefix || String(data.key).slice(0, 12),
                    last_used_at: null,
                    created_at: data.created_at || new Date().toISOString(),
                    scope: data.scope === 'read_only' ? 'read_only' : 'full',
                    expires_at: data.expires_at ?? null,
                    expired: Boolean(data.expired),
                }, ...prev]);
            }
        } catch (err) {
            onError(errorMessage(err));
        } finally {
            setCreatingKey(false);
        }
    };

    const handleRevokeApiKey = async (id: number) => {
        if (!confirm('Are you sure you want to revoke this API key? It cannot be recovered.')) return;

        onError('');
        onSuccess('');
        try {
            const res = await authFetch(API_ENDPOINTS.apiKey(id), { method: 'DELETE' });
            if (!res.ok) {
                throw new Error(await responseError(res, 'Failed to revoke API key'));
            }
            onKeys(prev => prev && prev.filter(k => k.id !== id));
            onSuccess('API key revoked');
        } catch (err) {
            onError(errorMessage(err));
        }
    };

    const copied = () => onSuccess('Copied to clipboard');

    return (
        <>
            <h2 className="text-3xl">API keys and MCP</h2>
            <p className="mt-2 max-w-prose text-muted">
                A key lets a program or an AI assistant use your account without your password.
            </p>

            {createdApiKey && (
                <section className="mt-6">
                    <h3 className="mb-2 text-xl">Your new API key — copy it now, it won't be shown again:</h3>
                    <CopyBlock key={createdApiKey} text={createdApiKey} name="Copy" thing="key" primary onCopied={copied} />
                </section>
            )}

            {apiKeys && apiKeys.length > 0 && (
                <ul aria-label="API keys" className="mt-6 divide-y divide-line2 border-y border-line2">
                    {apiKeys.map(k => (
                        <li key={k.id} className="flex items-start justify-between gap-3 py-3">
                            <div className="min-w-0">
                                <p className="font-semibold text-ink [overflow-wrap:anywhere]">{k.name}</p>
                                <p className="text-[0.95rem] text-muted [overflow-wrap:anywhere]">
                                    <span className="font-mono">{k.key_prefix}…</span> · {k.last_used_at ? `last used ${formatDate(k.last_used_at)}` : 'never used'}
                                </p>
                                <p className="text-[0.95rem] text-muted">
                                    {k.scope === 'read_only' ? 'Read-only' : 'Full access'}
                                    {' · '}
                                    {k.expired ? (
                                        <span className="font-semibold text-danger">
                                            <CircleAlert className="mr-1 inline h-4 w-4 align-[-0.15em]" aria-hidden="true" />
                                            Expired
                                        </span>
                                    ) : k.expires_at ? (
                                        `Expires ${formatDate(k.expires_at)}`
                                    ) : (
                                        'Never expires'
                                    )}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => handleRevokeApiKey(k.id)}
                                className={`${textButton} shrink-0 !text-danger`}
                                aria-label={`Revoke ${k.name}`}
                            >
                                <Trash2 className="h-5 w-5" aria-hidden="true" /> Revoke
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            <form onSubmit={handleCreateApiKey} className="mt-8 space-y-5">
                <h3 className="text-xl">New key</h3>
                <div>
                    <label htmlFor="api-key-name" className={label}>Key name</label>
                    <input
                        id="api-key-name"
                        type="text"
                        value={newKeyName}
                        onChange={e => setNewKeyName(e.target.value)}
                        placeholder="For example: MCP on my laptop"
                        maxLength={60}
                        className={field}
                    />
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                    <div>
                        <label htmlFor="api-key-access" className={label}>Access</label>
                        <select
                            id="api-key-access"
                            value={keyScope}
                            onChange={e => setKeyScope(e.target.value as ApiKeyScopeChoice)}
                            className={field}
                        >
                            <option value="full">Full access</option>
                            <option value="read_only">Read-only</option>
                        </select>
                    </div>
                    <div>
                        <label htmlFor="api-key-expires" className={label}>Expires</label>
                        <select
                            id="api-key-expires"
                            value={keyExpiry}
                            onChange={e => setKeyExpiry(e.target.value as ApiKeyExpiryChoice)}
                            className={field}
                        >
                            <option value="never">Never</option>
                            <option value="30">30 days</option>
                            <option value="90">90 days</option>
                            <option value="365">1 year</option>
                        </select>
                    </div>
                </div>
                {/* A key that was just made is the one thing to act on until it is copied. */}
                <button type="submit" disabled={creatingKey} className={createdApiKey ? quietButton : mainButton}>
                    {creatingKey && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                    Create key
                </button>
            </form>

            <section className="mt-10">
                <h3 className="text-xl">Shorten a link from a program</h3>
                <p className="mb-3 mt-1 text-muted">Put your key in place of <code className="font-mono text-ink">{EXAMPLE_KEY}</code>.</p>
                <CopyBlock text={CURL_EXAMPLE} name="Copy the API example" thing="example" onCopied={copied} />
            </section>

            <section className="mt-10">
                <h3 className="text-xl">Connect an AI assistant</h3>
                <p className="mb-3 mt-1 text-muted">
                    Add this to the settings of Claude Desktop, Cursor or another MCP client. It runs the{' '}
                    <a href="https://github.com/ysalitrynskyi/opn-mcp" target="_blank" rel="noreferrer" className="font-semibold text-ink underline underline-offset-4 hover:text-primary-600">opn.onl MCP server</a>.
                </p>
                <CopyBlock text={MCP_EXAMPLE} name="Copy the MCP example" thing="example" onCopied={copied} />
            </section>
        </>
    );
}
