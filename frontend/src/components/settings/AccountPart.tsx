import { useState } from 'react';
import { CircleAlert, CircleCheck, Loader2, Pencil } from 'lucide-react';
import { API_ENDPOINTS, authFetch, responseError } from '../../config/api';
import { isSafeHttpUrl } from '../../utils';
import { checkbox, field, hint, label, mainButton, quietButton } from '../dashboard/controls';
import Facts from '../dashboard/Facts';
import { errorMessage, verificationRequired, type PartProps } from './types';

export default function AccountPart({ profile, appSettings, onProfile, onError, onSuccess }: PartProps) {
    const [editing, setEditing] = useState(false);
    const [displayName, setDisplayName] = useState('');
    const [bio, setBio] = useState('');
    const [website, setWebsite] = useState('');
    const [location, setLocation] = useState('');
    const [savingProfile, setSavingProfile] = useState(false);
    const [resendingVerification, setResendingVerification] = useState(false);
    const [savingReminders, setSavingReminders] = useState(false);

    const handleEditProfile = () => {
        setDisplayName(profile.display_name || '');
        setBio(profile.bio || '');
        setWebsite(profile.website || '');
        setLocation(profile.location || '');
        setEditing(true);
    };

    const handleSaveProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        setSavingProfile(true);
        onError('');

        try {
            if (website.trim() && !isSafeHttpUrl(website)) {
                throw new Error('Website must be an http or https URL');
            }
            // An empty string clears a field; a missing key leaves it as it is.
            const res = await authFetch(API_ENDPOINTS.updateProfile, {
                method: 'PUT',
                body: JSON.stringify({
                    display_name: displayName,
                    bio,
                    website,
                    location,
                }),
            });

            if (!res.ok) {
                const data = await res.json();
                throw new Error(data.error || 'Failed to update profile');
            }

            const data = await res.json();
            onProfile(data);
            setEditing(false);
            onSuccess('Profile updated successfully');
        } catch (err) {
            onError(errorMessage(err));
        } finally {
            setSavingProfile(false);
        }
    };

    const handleResendVerification = async () => {
        setResendingVerification(true);
        onError('');

        try {
            // Signed in, so the server answers for this account specifically:
            // sent, already verified, wait N minutes, or no email on this
            // server. Anonymous callers only ever get "if the account exists".
            const res = await authFetch(API_ENDPOINTS.resendVerification, {
                method: 'POST',
                body: JSON.stringify({ email: profile.email }),
            });

            if (!res.ok) {
                throw new Error(await responseError(res, 'Failed to resend verification email'));
            }
            const body = await res.json().catch(() => null) as { message?: string } | null;
            onSuccess(body?.message || 'Verification email sent');
        } catch (err) {
            onError(errorMessage(err));
        } finally {
            setResendingVerification(false);
        }
    };

    const handleToggleExpiryReminders = async (on: boolean) => {
        setSavingReminders(true);
        onError('');
        onSuccess('');

        try {
            const res = await authFetch(API_ENDPOINTS.updateProfile, {
                method: 'PUT',
                body: JSON.stringify({ notify_link_expiry: on }),
            });
            if (!res.ok) {
                throw new Error(await responseError(res, 'Failed to save the reminder setting'));
            }
            onProfile(await res.json());
            onSuccess(on ? 'Expiry reminders turned on' : 'Expiry reminders turned off');
        } catch (err) {
            onError(errorMessage(err));
        } finally {
            setSavingReminders(false);
        }
    };

    const required = verificationRequired(appSettings);
    // The request to verify and its button stay while verification is required,
    // so a server that cannot send mail can say so. Once it is optional, offer
    // a resend only when mail is actually configured.
    const showResend = !profile.email_verified && (required || appSettings?.email_configured === true);

    return (
        <>
            <h2 className="text-3xl">Account</h2>

            {editing ? (
                <form onSubmit={handleSaveProfile} className="mt-4 space-y-5">
                    <div>
                        <label htmlFor="display-name" className={label}>Display name</label>
                        <input
                            id="display-name"
                            type="text"
                            autoComplete="name"
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            className={field}
                            maxLength={100}
                        />
                    </div>
                    <div>
                        <label htmlFor="bio" className={label}>Bio</label>
                        <textarea
                            id="bio"
                            value={bio}
                            onChange={(e) => setBio(e.target.value)}
                            className={`${field} resize-y py-2.5`}
                            rows={3}
                            maxLength={500}
                        />
                        <p className={hint}>{bio.length}/500 characters</p>
                    </div>
                    <div className="grid gap-5 sm:grid-cols-2">
                        <div>
                            <label htmlFor="website" className={label}>Website</label>
                            <input
                                id="website"
                                type="url"
                                autoComplete="url"
                                value={website}
                                onChange={(e) => setWebsite(e.target.value)}
                                className={field}
                                placeholder="https://example.com"
                                maxLength={2048}
                            />
                        </div>
                        <div>
                            <label htmlFor="location" className={label}>Location</label>
                            <input
                                id="location"
                                type="text"
                                value={location}
                                onChange={(e) => setLocation(e.target.value)}
                                className={field}
                                placeholder="City, Country"
                                maxLength={100}
                            />
                        </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <button type="submit" disabled={savingProfile} className={mainButton}>
                            {savingProfile && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                            Save profile
                        </button>
                        <button type="button" onClick={() => setEditing(false)} className={quietButton}>Cancel</button>
                    </div>
                </form>
            ) : (
                <div className="mt-4">
                    <Facts
                        rows={[
                            ['Email', (
                                <>
                                    <span className="block">{profile.email}</span>
                                    {profile.email_verified ? (
                                        <span className="mt-1 flex items-center gap-1.5 text-success">
                                            <CircleCheck className="h-5 w-5" aria-hidden="true" />
                                            <span>Verified</span>
                                        </span>
                                    ) : (
                                        <span className="mt-1 flex items-center gap-1.5 text-danger">
                                            <CircleAlert className="h-5 w-5" aria-hidden="true" />
                                            <span>Unverified</span>
                                        </span>
                                    )}
                                </>
                            )],
                            ['Display name', profile.display_name || 'Not set'],
                            ...(profile.bio ? [['Bio', profile.bio] as [string, string]] : []),
                            ...(isSafeHttpUrl(profile.website) ? [['Website', (
                                <a href={profile.website!} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-primary-600">
                                    {profile.website!.replace(/^https?:\/\//, '')}
                                </a>
                            )] as [string, React.ReactNode]] : []),
                            ...(profile.location ? [['Location', profile.location] as [string, string]] : []),
                            ['Total links', profile.link_count || 0],
                            ['Total clicks', profile.total_clicks || 0],
                        ]}
                    />
                    <button type="button" onClick={handleEditProfile} className={`${quietButton} mt-4`}>
                        <Pencil className="h-5 w-5" aria-hidden="true" />
                        Edit profile
                    </button>
                </div>
            )}

            {showResend && !editing && (
                <div className="mt-8">
                    <h3 className="text-xl">Email not verified</h3>
                    {required && <p className="mt-1 text-muted">Please verify your email to access all features.</p>}
                    <button type="button" onClick={handleResendVerification} disabled={resendingVerification} className={`${quietButton} mt-3`}>
                        {resendingVerification && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                        Resend
                    </button>
                </div>
            )}

            {/* Only while this instance sends reminders. */}
            {appSettings?.link_expiry_reminders_enabled && (
                <section className="mt-10">
                    <h3 className="text-xl">Notifications</h3>
                    <div className="mt-1 flex items-start gap-3">
                        <input
                            id="expiry-reminders"
                            type="checkbox"
                            checked={profile.notify_link_expiry}
                            onChange={(e) => handleToggleExpiryReminders(e.target.checked)}
                            disabled={savingReminders}
                            aria-describedby="expiry-reminders-hint"
                            className={`${checkbox} mt-3`}
                        />
                        <div>
                            <label htmlFor="expiry-reminders" className="flex min-h-11 cursor-pointer items-center font-semibold text-ink">
                                Email me 3 days before a link expires
                            </label>
                            <p id="expiry-reminders-hint" className="text-[0.95rem] text-muted">
                                At most one email a day, listing your links that expire within 3 days. Links that belong to an organization are not included.
                            </p>
                            {/* The server skips unverified owners while verification is required. */}
                            {!profile.email_verified && required && (
                                <p className="mt-2 font-medium text-danger">Verify your email to get reminders.</p>
                            )}
                        </div>
                    </div>
                </section>
            )}
        </>
    );
}
