export interface UserProfile {
    id: number;
    email: string;
    email_verified: boolean;
    is_admin: boolean;
    created_at: string;
    link_count: number;
    total_clicks: number;
    display_name: string | null;
    bio: string | null;
    website: string | null;
    avatar_url: string | null;
    location: string | null;
    bio_username: string | null;
    bio_enabled: boolean;
    bio_theme: string | null;
    notify_link_expiry: boolean;
}

export interface AppSettings {
    account_deletion_enabled: boolean;
    // Days until a deleted account's data is removed for good; null when the
    // operator keeps it until an admin removes it. Operator-configured, so the
    // page quotes it instead of hard-coding a number.
    account_purge_days?: number | null;
    custom_aliases_enabled: boolean;
    max_links_per_user: number | null;
    passkeys_enabled: boolean;
    link_in_bio_enabled: boolean;
    api_keys_enabled: boolean;
    // Absent on an older server. Missing means verification is still required.
    require_email_verification?: boolean;
    // True only when this process can send mail. Unknown hides the quiet resend.
    email_configured?: boolean;
    // Whether owners are mailed before their links expire (the instance switch
    // is on and mail is configured). Absent on an older server, which sends none.
    link_expiry_reminders_enabled?: boolean;
}

export interface Passkey {
    id: number;
    name: string;
    created_at: string;
    last_used: string | null;
}

export interface ApiKeyRow {
    id: number;
    name: string;
    key_prefix: string;
    last_used_at: string | null;
    created_at: string;
    scope: string;
    expires_at: string | null;
    expired: boolean;
}

/** What every part of the settings page is given. An empty message clears the one shown. */
export interface PartProps {
    profile: UserProfile;
    appSettings: AppSettings | null;
    onProfile: (next: UserProfile) => void;
    onError: (message: string) => void;
    onSuccess: (message: string) => void;
}

export function errorMessage(err: unknown, fallback = 'Something went wrong'): string {
    return err instanceof Error ? err.message : fallback;
}

/** Stays "required", including while the instance's settings are missing. */
export const verificationRequired = (appSettings: AppSettings | null) => appSettings?.require_email_verification !== false;
