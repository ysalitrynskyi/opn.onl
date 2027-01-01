import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { API_ENDPOINTS, authFetch, failureMessage, responseError } from '../config/api';
import SEO from '../components/SEO';
import { quietButton } from '../components/dashboard/controls';
import Notice from '../components/dashboard/Notice';
import AccountPart from '../components/settings/AccountPart';
import ApiKeysPart from '../components/settings/ApiKeysPart';
import DataPart from '../components/settings/DataPart';
import SecurityPart from '../components/settings/SecurityPart';
import type { ApiKeyRow, AppSettings, Passkey, UserProfile } from '../components/settings/types';
import BioSettingsSection from './BioSettingsSection';
import logger from '../utils/logger';
import { safeLocalStorage } from '../utils/storage';

/** One part of the page. Built when it is first opened, then only hidden, so
 *  text typed in it and a new key shown once are still there on the way back. */
function Part({ current, children }: { current: boolean; children: ReactNode }) {
    const [opened, setOpened] = useState(current);
    if (current && !opened) setOpened(true);
    return opened || current ? <div hidden={!current}>{children}</div> : null;
}

export default function Settings() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const [loading, setLoading] = useState(true);
    const [profile, setProfile] = useState<UserProfile | null>(null);
    const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
    const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
    const [apiKeys, setApiKeys] = useState<ApiKeyRow[] | null>(null);
    const [notLoaded, setNotLoaded] = useState<string[]>([]);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');

    // One result at a time: a new one takes the place of the last.
    const showError = (text: string) => { setError(text); if (text) setSuccess(''); };
    const showSuccess = (text: string) => { setSuccess(text); if (text) setError(''); };

    useEffect(() => {
        const token = safeLocalStorage.getItem('token');
        if (!token) {
            navigate('/login');
            return;
        }
        fetchData();
    }, [navigate]);

    // Also after a passkey change. The page stays up meanwhile, and after a
    // failure too: a new API key on it is shown only once.
    const fetchData = async () => {
        try {
            const [profileRes, settingsRes, passkeysRes, apiKeysRes] = await Promise.all([
                authFetch(API_ENDPOINTS.userProfile),
                fetch(API_ENDPOINTS.appSettings),
                authFetch(API_ENDPOINTS.passkeys),
                authFetch(API_ENDPOINTS.apiKeys),
            ]);

            if (!profileRes.ok) {
                showError(await responseError(profileRes, 'Failed to load account settings. Please try again.'));
                return;
            }

            setProfile(await profileRes.json());
            if (settingsRes.ok) {
                setAppSettings(await settingsRes.json());
            }
            setPasskeys(passkeysRes.ok ? (await passkeysRes.json()).passkeys || [] : null);
            setApiKeys(apiKeysRes.ok ? await apiKeysRes.json() : null);
            setNotLoaded([
                ...(passkeysRes.ok ? [] : ['your passkeys']),
                ...(apiKeysRes.ok ? [] : ['your API keys']),
                ...(settingsRes.ok ? [] : ["this site's options"]),
            ]);
        } catch (err) {
            logger.error('Failed to fetch settings data', err);
            showError(failureMessage(err, 'Failed to load account settings. Please try again.'));
        } finally {
            setLoading(false);
        }
    };

    if (loading) {
        return (
            <div className="flex min-h-[60vh] items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-primary-600" aria-label="Loading settings" />
            </div>
        );
    }

    if (!profile) {
        return (
            <div className="page-frame py-6 lg:py-10">
                <SEO title="Settings" description="Manage your account settings" noIndex />
                <h1 className="text-3xl leading-tight lg:text-[2.75rem]">Settings</h1>
                <div role="alert" className="mt-4">
                    <p className="text-lg text-danger">{error || 'Failed to load account settings. Please try again.'}</p>
                    <button
                        type="button"
                        onClick={() => { setError(''); setLoading(true); fetchData(); }}
                        className={`${quietButton} mt-3`}
                    >
                        Try again
                    </button>
                </div>
            </div>
        );
    }

    const shared = { profile, appSettings, onProfile: setProfile, onError: showError, onSuccess: showSuccess };
    const parts: { id: string; name: string; content: ReactNode }[] = [
        { id: 'account', name: 'Account', content: <AccountPart {...shared} /> },
        { id: 'security', name: 'Sign-in', content: <SecurityPart {...shared} passkeys={passkeys} onReload={fetchData} /> },
        ...(appSettings?.api_keys_enabled
            ? [{ id: 'keys', name: 'API keys', content: <ApiKeysPart apiKeys={apiKeys} onKeys={setApiKeys} onError={showError} onSuccess={showSuccess} /> }]
            : []),
        ...(appSettings?.link_in_bio_enabled
            ? [{ id: 'page', name: 'Profile page', content: <BioSettingsSection {...shared} /> }]
            : []),
        { id: 'data', name: 'Your data', content: <DataPart {...shared} /> },
    ];
    // An unknown part, or one this instance has switched off, opens the first.
    const current = parts.find(part => part.id === searchParams.get('part')) ?? parts[0];

    return (
        <div className="page-frame py-6 lg:py-10">
            <SEO title="Settings" description="Manage your account settings" noIndex />
            <h1 className="text-3xl leading-tight lg:text-[2.75rem]">Settings</h1>

            <div className="mt-2 grid gap-x-16 gap-y-6 lg:mt-8 lg:grid-cols-[11rem_minmax(0,42rem)]">
                <nav aria-label="Settings" className="flex flex-wrap gap-x-5 border-b border-line2 pb-1 lg:sticky lg:top-28 lg:flex-col lg:self-start lg:border-b-0">
                    {parts.map(({ id, name }) => (
                        <Link
                            key={id}
                            to={`?part=${id}`}
                            onClick={() => { setError(''); setSuccess(''); }}
                            aria-current={id === current.id ? 'page' : undefined}
                            className="inline-flex min-h-11 items-center font-semibold text-muted decoration-2 underline-offset-8 hover:text-ink hover:underline aria-[current=page]:text-ink aria-[current=page]:underline aria-[current=page]:decoration-primary-600"
                        >
                            {name}
                        </Link>
                    ))}
                </nav>

                <div className="min-w-0">
                    {notLoaded.length > 0 && (
                        <div role="alert" className="mb-6">
                            <p className="text-lg text-danger">
                                Could not load {notLoaded.join(' and ')}. Until that works, parts of this page are missing.
                            </p>
                            <button type="button" onClick={() => { setError(''); fetchData(); }} className={`${quietButton} mt-3`}>Try again</button>
                        </div>
                    )}
                    {error && <Notice tone="error" text={error} onDismiss={() => setError('')} />}
                    {success && <Notice tone="ok" text={success} onDismiss={() => setSuccess('')} />}
                    {parts.map(({ id, content }) => (
                        <Part key={id} current={id === current.id}>{content}</Part>
                    ))}
                </div>
            </div>
        </div>
    );
}
