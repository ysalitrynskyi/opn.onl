import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Loader2, Trash2 } from 'lucide-react';
import { API_ENDPOINTS, authFetch, responseError } from '../../config/api';
import { safeLocalStorage } from '../../utils/storage';
import { dangerButton, field, label, quietButton } from '../dashboard/controls';
import { errorMessage, type PartProps } from './types';

// What happens to an account's data after it is deleted, as the server reports it.
function retentionNotice(purgeDays: number | null | undefined): string {
    if (typeof purgeDays !== 'number') {
        return 'Your data stays on the server until an administrator removes it.';
    }
    return `Your email address, profile and links are permanently removed ${purgeDays} ${purgeDays === 1 ? 'day' : 'days'} after you delete the account. Until then only an administrator can restore it; after that nothing can.`;
}

export default function DataPart({ profile, appSettings, onError }: PartProps) {
    const navigate = useNavigate();
    const [showDeleteAccount, setShowDeleteAccount] = useState(false);
    const [deletePassword, setDeletePassword] = useState('');
    const [deletingAccount, setDeletingAccount] = useState(false);

    const handleExportData = async () => {
        try {
            const response = await authFetch(API_ENDPOINTS.exportLinks);

            if (!response.ok) throw new Error(await responseError(response, 'Failed to export data'));

            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'opn_onl_links.csv';
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            onError(errorMessage(err));
        }
    };

    const handleDeleteAccount = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!confirm(`Delete your account? You are signed out and your links stop working right away, and so do the links of any organization where you are the only member. ${retentionNotice(appSettings?.account_purge_days)}`)) return;

        setDeletingAccount(true);
        onError('');

        try {
            const res = await authFetch(API_ENDPOINTS.deleteAccount, {
                method: 'POST',
                body: JSON.stringify({
                    email: profile.email,
                    password: deletePassword,
                }),
            });

            if (!res.ok) {
                throw new Error(await responseError(res, 'Failed to delete account'));
            }

            safeLocalStorage.removeItem('token');
            navigate('/');
        } catch (err) {
            onError(errorMessage(err));
        } finally {
            setDeletingAccount(false);
        }
    };

    return (
        <>
            <h2 className="text-3xl">Your data</h2>

            <section className="mt-6">
                <h3 className="text-xl">Export</h3>
                <p className="mt-1 max-w-prose text-muted">A file with every link you have. It opens in any spreadsheet.</p>
                <button type="button" onClick={handleExportData} className={`${quietButton} mt-3`}>
                    <Download className="h-5 w-5" aria-hidden="true" />
                    Export all links (CSV)
                </button>
            </section>

            {appSettings?.account_deletion_enabled && (
                <section className="mt-10">
                    <h3 className="text-xl">Delete account</h3>
                    <div className="mt-1 max-w-prose space-y-2 text-ink">
                        <p className="font-semibold">Your account closes as soon as you confirm.</p>
                        <p>
                            You are signed out and your short links stop working right away. Links you
                            created inside an organization with other members belong to it and keep working.
                            Links of an organization where you are the only member stop with your account.
                        </p>
                        <p>{retentionNotice(appSettings.account_purge_days)}</p>
                    </div>
                    {!showDeleteAccount ? (
                        <button type="button" onClick={() => setShowDeleteAccount(true)} className={`${quietButton} mt-4 !text-danger`}>
                            <Trash2 className="h-5 w-5" aria-hidden="true" />
                            Delete account
                        </button>
                    ) : (
                        <form onSubmit={handleDeleteAccount} className="mt-4 max-w-md space-y-4">
                            <div>
                                <label htmlFor="delete-password" className={label}>Confirm password</label>
                                <input
                                    id="delete-password"
                                    type="password"
                                    autoComplete="current-password"
                                    value={deletePassword}
                                    onChange={(e) => setDeletePassword(e.target.value)}
                                    className={field}
                                    required
                                    autoFocus
                                />
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <button type="submit" disabled={deletingAccount} className={dangerButton}>
                                    {deletingAccount && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                                    Delete my account
                                </button>
                                <button type="button" onClick={() => setShowDeleteAccount(false)} className={quietButton}>Cancel</button>
                            </div>
                        </form>
                    )}
                </section>
            )}
        </>
    );
}
