import { useState } from 'react';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { API_ENDPOINTS, authFetch, responseError } from '../../config/api';
import { formatDate } from '../../utils';
import { passkeysSupported } from '../../utils/passkeys';
import { safeLocalStorage } from '../../utils/storage';
import { field, iconButton, label, mainButton, quietButton } from '../dashboard/controls';
import { errorMessage, verificationRequired, type Passkey, type PartProps } from './types';

interface SecurityPartProps extends PartProps {
    /** Null when the list could not be loaded, which the page says above this part. */
    passkeys: Passkey[] | null;
    onReload: () => void;
}

export default function SecurityPart({ profile, appSettings, passkeys, onReload, onError, onSuccess }: SecurityPartProps) {
    const [registeringPasskey, setRegisteringPasskey] = useState(false);
    const [renamingPasskeyId, setRenamingPasskeyId] = useState<number | null>(null);
    const [newPasskeyName, setNewPasskeyName] = useState('');
    const [showChangePassword, setShowChangePassword] = useState(false);
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [changingPassword, setChangingPassword] = useState(false);

    const handleRegisterPasskey = async () => {
        setRegisteringPasskey(true);
        onError('');
        onSuccess('');

        try {
            // register_start binds the passkey to the authenticated account;
            // the username field is ignored server-side. Use the loaded profile
            // rather than decoding the JWT — atob rejects base64url payloads.
            const username = profile.email;

            // Step 1: Start registration. Uses authFetch so the Bearer token is
            // sent — the backend binds the new passkey to the authenticated
            // account, so enrollment must be authenticated.
            const startRes = await authFetch(API_ENDPOINTS.passkeyRegisterStart, {
                method: 'POST',
                body: JSON.stringify({ username }),
            });

            if (!startRes.ok) {
                throw new Error(await responseError(startRes, 'Failed to start passkey registration'));
            }

            const { options } = await startRes.json();

            // Step 2: Create credential with browser API
            const credential = await navigator.credentials.create({
                publicKey: {
                    ...options.publicKey,
                    challenge: base64ToBuffer(options.publicKey.challenge),
                    user: {
                        ...options.publicKey.user,
                        id: base64ToBuffer(options.publicKey.user.id),
                    },
                    excludeCredentials: options.publicKey.excludeCredentials?.map((cred: { id: string }) => ({
                        ...cred,
                        id: base64ToBuffer(cred.id),
                    })),
                },
            }) as PublicKeyCredential;

            if (!credential) {
                throw new Error('No credential returned');
            }

            const attestation = credential.response as AuthenticatorAttestationResponse;

            // Step 3: Finish registration (authenticated — see Step 1).
            const finishRes = await authFetch(API_ENDPOINTS.passkeyRegisterFinish, {
                method: 'POST',
                body: JSON.stringify({
                    username,
                    credential: {
                        id: credential.id,
                        rawId: bufferToBase64(credential.rawId),
                        response: {
                            attestationObject: bufferToBase64(attestation.attestationObject),
                            clientDataJSON: bufferToBase64(attestation.clientDataJSON),
                        },
                        type: credential.type,
                    },
                }),
            });

            if (!finishRes.ok) {
                throw new Error(await responseError(finishRes, 'Failed to finish passkey registration'));
            }

            onSuccess('Passkey registered successfully!');
            onReload();
        } catch (err) {
            // The browser's answer when a passkey from the server's list is on this device.
            const already = (err as { name?: unknown } | null)?.name === 'InvalidStateError';
            onError(already
                ? 'This device already has a passkey for your account.'
                : errorMessage(err, 'Failed to register passkey'));
        } finally {
            setRegisteringPasskey(false);
        }
    };

    const handleDeletePasskey = async (passkeyId: number) => {
        if (!confirm('Are you sure you want to delete this passkey?')) return;

        onError('');
        onSuccess('');
        try {
            const res = await authFetch(API_ENDPOINTS.passkeyDelete, {
                method: 'POST',
                body: JSON.stringify({ passkey_id: passkeyId }),
            });

            if (!res.ok) {
                throw new Error(await responseError(res, 'Failed to delete passkey'));
            }

            // Deleting a passkey revokes every older session, this one
            // included. Keep the replacement token, or the reload below is
            // rejected and the user is sent to /login.
            const data = await res.json().catch(() => null) as { token?: string } | null;
            if (data?.token) {
                safeLocalStorage.setItem('token', data.token);
            }

            onSuccess('Passkey deleted successfully');
            onReload();
        } catch (err) {
            onError(errorMessage(err));
        }
    };

    const handleRenamePasskey = async (passkeyId: number) => {
        if (!newPasskeyName.trim()) return;

        onError('');
        onSuccess('');
        try {
            const res = await authFetch(API_ENDPOINTS.passkeyRename, {
                method: 'POST',
                body: JSON.stringify({ passkey_id: passkeyId, name: newPasskeyName }),
            });

            if (!res.ok) throw new Error(await responseError(res, 'Failed to rename passkey'));

            setRenamingPasskeyId(null);
            setNewPasskeyName('');
            onReload();
        } catch (err) {
            onError(errorMessage(err));
        }
    };

    const handleChangePassword = async (e: React.FormEvent) => {
        e.preventDefault();
        if (newPassword !== confirmPassword) {
            onError('Passwords do not match');
            return;
        }
        if (newPassword.length < 8) {
            onError('Password must be at least 8 characters');
            return;
        }

        setChangingPassword(true);
        onError('');

        try {
            const res = await authFetch(API_ENDPOINTS.changePassword, {
                method: 'POST',
                body: JSON.stringify({
                    current_password: currentPassword,
                    new_password: newPassword,
                }),
            });

            if (!res.ok) {
                throw new Error(await responseError(res, 'Failed to change password'));
            }
            const data = await res.json();

            // The backend rotates our JWT on password change (revoking the old
            // one). Store the fresh token so we stay logged in instead of 401-ing
            // on the next request and being bounced to /login.
            if (data.token) {
                safeLocalStorage.setItem('token', data.token);
            }

            onSuccess('Password changed successfully');
            setShowChangePassword(false);
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
        } catch (err) {
            onError(errorMessage(err));
        } finally {
            setChangingPassword(false);
        }
    };

    const supported = passkeysSupported();
    const needsVerification = !profile.email_verified && verificationRequired(appSettings);

    return (
        <>
            <h2 className="text-3xl">Sign-in and security</h2>

            <section className="mt-6">
                <h3 className="text-xl">Password</h3>
                {!showChangePassword ? (
                    <button type="button" onClick={() => setShowChangePassword(true)} className={`${quietButton} mt-3`}>
                        Change password
                    </button>
                ) : (
                    <form onSubmit={handleChangePassword} className="mt-3 max-w-md space-y-5">
                        <div>
                            <label htmlFor="current-password" className={label}>Current password</label>
                            <input
                                id="current-password"
                                type="password"
                                autoComplete="current-password"
                                value={currentPassword}
                                onChange={(e) => setCurrentPassword(e.target.value)}
                                className={field}
                                required
                            />
                        </div>
                        <div>
                            <label htmlFor="new-password" className={label}>New password</label>
                            <input
                                id="new-password"
                                type="password"
                                autoComplete="new-password"
                                aria-describedby="new-password-hint"
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                className={field}
                                required
                                minLength={8}
                            />
                            <p id="new-password-hint" className="mt-1.5 text-[0.95rem] text-muted">At least 8 characters</p>
                        </div>
                        <div>
                            <label htmlFor="confirm-new-password" className={label}>Confirm new password</label>
                            <input
                                id="confirm-new-password"
                                type="password"
                                autoComplete="new-password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                className={field}
                                required
                            />
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button type="submit" disabled={changingPassword} className={mainButton}>
                                {changingPassword && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                                Update password
                            </button>
                            <button type="button" onClick={() => setShowChangePassword(false)} className={quietButton}>Cancel</button>
                        </div>
                    </form>
                )}
            </section>

            {appSettings?.passkeys_enabled && (
                <section className="mt-10">
                    <h3 className="text-xl">Passkeys</h3>
                    <p className="mt-1 max-w-prose text-muted">
                        Sign in with your fingerprint, face or device PIN instead of a password.
                    </p>
                    {passkeys && (passkeys.length === 0 ? (
                        <p className="mt-3 text-ink">No passkeys registered</p>
                    ) : (
                        <ul className="mt-3 divide-y divide-line2 border-y border-line2">
                            {passkeys.map((passkey) => (
                                <li key={passkey.id} className="py-3">
                                    {renamingPasskeyId === passkey.id ? (
                                        <form
                                            onSubmit={(e) => { e.preventDefault(); void handleRenamePasskey(passkey.id); }}
                                            className="flex flex-wrap items-end gap-2"
                                        >
                                            <div className="min-w-[12rem] flex-1">
                                                <label htmlFor="passkey-name" className={label}>Passkey name</label>
                                                <input
                                                    id="passkey-name"
                                                    type="text"
                                                    value={newPasskeyName}
                                                    onChange={(e) => setNewPasskeyName(e.target.value)}
                                                    className={field}
                                                    autoFocus
                                                />
                                            </div>
                                            <button type="submit" aria-label="Confirm rename" className={mainButton}>Save</button>
                                            <button
                                                type="button"
                                                onClick={() => { setRenamingPasskeyId(null); setNewPasskeyName(''); }}
                                                aria-label="Cancel rename"
                                                className={quietButton}
                                            >
                                                Cancel
                                            </button>
                                        </form>
                                    ) : (
                                        <div className="flex items-start gap-1">
                                            <div className="min-w-0 flex-1">
                                                <p className="font-semibold text-ink [overflow-wrap:anywhere]">{passkey.name}</p>
                                                <p className="text-[0.95rem] text-muted">
                                                    Created {formatDate(passkey.created_at)}
                                                    {passkey.last_used && `, last used ${formatDate(passkey.last_used)}`}
                                                </p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => { setRenamingPasskeyId(passkey.id); setNewPasskeyName(passkey.name); }}
                                                className={iconButton}
                                                title="Rename"
                                                aria-label="Rename passkey"
                                            >
                                                <Pencil className="h-5 w-5" aria-hidden="true" />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDeletePasskey(passkey.id)}
                                                className={`${iconButton} !text-danger`}
                                                title="Delete"
                                                aria-label="Delete passkey"
                                            >
                                                <Trash2 className="h-5 w-5" aria-hidden="true" />
                                            </button>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    ))}
                    <button
                        type="button"
                        onClick={handleRegisterPasskey}
                        disabled={registeringPasskey || needsVerification || !supported}
                        aria-describedby={!supported ? 'passkey-support-hint' : needsVerification ? 'passkey-verify-hint' : undefined}
                        className={`${quietButton} mt-4`}
                    >
                        {registeringPasskey
                            ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                            : <Plus className="h-5 w-5" aria-hidden="true" />}
                        Add passkey
                    </button>
                    {!supported && (
                        <p id="passkey-support-hint" className="mt-2 text-muted">
                            This browser cannot create passkeys, or the page was opened over plain http.
                        </p>
                    )}
                    {supported && needsVerification && (
                        <p id="passkey-verify-hint" className="mt-2 font-medium text-danger">Verify your email to add a passkey.</p>
                    )}
                </section>
            )}
        </>
    );
}

// Helper functions for WebAuthn
function base64ToBuffer(base64: string): ArrayBuffer {
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(b64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray.buffer;
}

function bufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}
