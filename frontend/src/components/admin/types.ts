import type { ReactNode } from 'react';

export interface AdminStats {
    total_users: number;
    active_users: number;
    verified_users: number;
    admin_users: number;
    total_links: number;
    active_links: number;
    total_clicks: number;
    total_orgs: number;
    users_today: number;
    links_today: number;
    clicks_today: number;
    blocked_links_count: number;
    blocked_domains_count: number;
    blocked_email_domains_count: number;
    disabled_users_count: number;
    suspicious_links_count: number;
    email_case_collisions: number;
    open_reports: number;
}

export interface BackupSchedule {
    interval_hours: number;
    keep: number;
}

export type BackupState =
    | { status: 'loading' }
    | { status: 'unconfigured' }
    | { status: 'error' }
    | { status: 'ready'; backups: string[]; automatic: string[]; schedule: BackupSchedule | null };

export interface ActivityDay {
    date: string;
    new_users: number;
    new_links: number;
    clicks: number;
}

export interface BlockedEntry {
    id: number;
    /** The exact address, for a blocked URL. */
    url?: string;
    /** The host, for a blocked destination or email domain. */
    domain?: string;
    reason: string | null;
    created_at: string;
    affected_links?: number;
    affected_users?: number;
}

export interface AdminUser {
    id: number;
    email: string;
    display_name: string | null;
    is_admin: boolean;
    email_verified: boolean;
    created_at: string;
    deleted_at: string | null;
    // When the deleted account is removed for good (no restore after);
    // null if it is not deleted or the operator disabled the purge.
    purge_at: string | null;
    disabled_at: string | null;
    disabled_reason: string | null;
    bio_username: string | null;
    bio_enabled: boolean;
    links_count: number;
    total_clicks: number;
    api_keys_count: number;
    passkeys_count: number;
    orgs_owned: number;
}

export interface AdminLink {
    id: number;
    code: string;
    original_url: string;
    title: string | null;
    user_id: number | null;
    user_email: string | null;
    org_id: number | null;
    click_count: number;
    max_clicks: number | null;
    created_at: string;
    starts_at: string | null;
    expires_at: string | null;
    deleted_at: string | null;
    is_pinned: boolean;
    burn_after_reading: boolean;
    safe_link_interstitial: boolean;
    bio_visible: boolean;
    has_password: boolean;
    is_active: boolean;
    inactive_reason: string | null;
    suspicious: boolean;
    suspicion_reason: string | null;
}

export interface AdminOrg {
    id: number;
    name: string;
    slug: string;
    owner_id: number;
    owner_email: string | null;
    member_count: number;
    links_count: number;
    created_at: string;
}

export interface AdminReport {
    id: number;
    code: string;
    reason: string;
    details: string | null;
    reporter_email: string | null;
    status: string;
    created_at: string;
    resolved_at: string | null;
    link_status: string;
    /** The URL stored when the report was filed. */
    destination_url: string;
    /** The link's fallback now; null once the link row is gone. */
    current_destination_url: string | null;
    owner_email: string | null;
}

export const TABS = ['overview', 'reports', 'links', 'users', 'orgs', 'blocked'] as const;
export type Tab = (typeof TABS)[number];

export interface ConfirmRequest {
    title: string;
    /** What happens, one paragraph each. */
    lines: string[];
    /** The words on the button that goes ahead. */
    action: string;
    onConfirm: () => void;
}

/** What the page gives every tab. */
export interface AdminTools {
    /** The filters of the open tab, kept in the address. */
    params: URLSearchParams;
    /** Change filters; `null` removes one. Typing replaces the history entry, a choice adds one. */
    setParams: (changes: Record<string, string | null>, replace?: boolean) => void;
    /** Run an action, say how it went, then reload the list and the overview's numbers. */
    run: (
        action: () => Promise<Response>,
        done: string | ((data: Record<string, unknown>) => string),
        reload: () => Promise<unknown> | void,
    ) => Promise<void>;
    confirm: (request: ConfirmRequest) => void;
    say: (message: string) => void;
    fail: (message: string) => void;
}

export interface StateWord {
    text: string;
    icon: ReactNode;
    /** Something is stopped or wrong. */
    bad?: boolean;
}
