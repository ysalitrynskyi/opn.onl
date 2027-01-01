// API Configuration
// In development, this uses localhost. In production, set VITE_API_URL environment variable.

import { safeLocalStorage } from '../utils/storage';

// Trailing slashes are stripped: every path below starts with one, and the server
// has no route that starts with two.
export const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '');

// Short links are served from the frontend origin (its nginx proxies /{code} to
// the backend), so that origin is what belongs in front of a code: the
// configured VITE_FRONTEND_URL, else wherever this app is being served from.
// Never a hard-coded host, which is wrong on every self-hosted instance.
// Trailing slashes are stripped the same way as normalizeSiteUrl. An empty
// VITE_FRONTEND_URL still means this page's origin: normalizeSiteUrl would
// replace that with the hosted default, which is wrong on a dev server.
export const shortLinkBase = (): string =>
    (import.meta.env.VITE_FRONTEND_URL || window.location.origin).replace(/\/+$/, '');

/** shortLinkBase() without the scheme, for display: "links.example.org". */
export const shortLinkHost = (): string => shortLinkBase().replace(/^https?:\/\//, '');

export const API_ENDPOINTS = {
    // Base URL for constructing custom endpoints
    base: API_BASE_URL,
    
    // Auth
    register: `${API_BASE_URL}/auth/register`,
    login: `${API_BASE_URL}/auth/login`,
    verifyEmail: `${API_BASE_URL}/auth/verify-email`,
    resendVerification: `${API_BASE_URL}/auth/resend-verification`,
    forgotPassword: `${API_BASE_URL}/auth/forgot-password`,
    resetPassword: `${API_BASE_URL}/auth/reset-password`,
    
    // User
    appSettings: `${API_BASE_URL}/auth/settings`,
    userProfile: `${API_BASE_URL}/auth/me`,
    updateProfile: `${API_BASE_URL}/auth/profile`,
    bioSettings: `${API_BASE_URL}/auth/bio`,
    bioOrder: `${API_BASE_URL}/auth/bio/order`,
    bioPublic: (username: string) => `${API_BASE_URL}/api/bio/${encodeURIComponent(username)}`,
    // Proxy an external avatar through the backend so a public-bio visitor's
    // browser never connects to the avatar host directly (no IP leak).
    bioAvatar: (url: string) => `${API_BASE_URL}/api/bio/avatar?url=${encodeURIComponent(url)}`,

    // Passkeys
    passkeys: `${API_BASE_URL}/auth/passkeys`,
    apiKeys: `${API_BASE_URL}/auth/api-keys`,
    apiKey: (id: number) => `${API_BASE_URL}/auth/api-keys/${id}`,
    passkeyRegisterStart: `${API_BASE_URL}/auth/passkey/register/start`,
    passkeyRegisterFinish: `${API_BASE_URL}/auth/passkey/register/finish`,
    passkeyLoginStart: `${API_BASE_URL}/auth/passkey/login/start`,
    passkeyLoginFinish: `${API_BASE_URL}/auth/passkey/login/finish`,
    passkeyDelete: `${API_BASE_URL}/auth/passkey/delete`,
    passkeyRename: `${API_BASE_URL}/auth/passkey/rename`,
    
    // Links
    links: `${API_BASE_URL}/links`,
    bulkLinks: `${API_BASE_URL}/links/bulk`,
    bulkDeleteLinks: `${API_BASE_URL}/links/bulk/delete`,
    bulkUpdateLinks: `${API_BASE_URL}/links/bulk/update`,
    exportLinks: `${API_BASE_URL}/links/export`,
    checkCode: `${API_BASE_URL}/links/check-code`,
    healthCheck: `${API_BASE_URL}/links/health-check`,
    buildUtm: `${API_BASE_URL}/links/build-utm`,
    sparklines: `${API_BASE_URL}/links/sparklines`,
    previewMetadata: `${API_BASE_URL}/links/preview-metadata`,
    linkStats: (id: number) => `${API_BASE_URL}/links/${id}/stats`,
    linkQr: (id: number, opts?: { color?: string; logo?: boolean; format?: 'png' | 'svg' }) => {
        const base = `${API_BASE_URL}/links/${id}/qr`;
        const p = new URLSearchParams();
        if (opts?.color) p.set('color', opts.color.replace(/^#/, ''));
        if (opts?.logo) p.set('logo', 'true');
        if (opts?.format && opts.format !== 'png') p.set('format', opts.format);
        const qs = p.toString();
        return qs ? `${base}?${qs}` : base;
    },
    linkDelete: (id: number) => `${API_BASE_URL}/links/${id}`,
    linkUpdate: (id: number) => `${API_BASE_URL}/links/${id}`,
    linkClone: (id: number) => `${API_BASE_URL}/links/${id}/clone`,
    linkPin: (id: number) => `${API_BASE_URL}/links/${id}/pin`,
    linkTags: (id: number) => `${API_BASE_URL}/links/${id}/tags`,
    linkRules: (id: number) => `${API_BASE_URL}/links/${id}/rules`,
    linkRealtimeClicks: (id: number) => `${API_BASE_URL}/links/${id}/clicks/realtime`,
    
    // Analytics
    dashboardStats: `${API_BASE_URL}/analytics/dashboard`,
    
    // Organizations
    orgs: `${API_BASE_URL}/orgs`,
    org: (id: number) => `${API_BASE_URL}/orgs/${id}`,
    orgMembers: (orgId: number) => `${API_BASE_URL}/orgs/${orgId}/members`,
    orgMember: (orgId: number, memberId: number) => `${API_BASE_URL}/orgs/${orgId}/members/${memberId}`,
    orgLeave: (orgId: number) => `${API_BASE_URL}/orgs/${orgId}/leave`,
    orgTransfer: (orgId: number) => `${API_BASE_URL}/orgs/${orgId}/transfer-ownership`,
    orgAudit: (orgId: number, page?: { limit?: number; offset?: number }) => {
        const base = `${API_BASE_URL}/orgs/${orgId}/audit`;
        if (!page) return base;
        const params = new URLSearchParams();
        if (page.limit !== undefined) params.set('limit', String(page.limit));
        if (page.offset !== undefined) params.set('offset', String(page.offset));
        const qs = params.toString();
        return qs ? `${base}?${qs}` : base;
    },
    
    // Folders
    folders: `${API_BASE_URL}/folders`,
    folder: (id: number) => `${API_BASE_URL}/folders/${id}`,
    folderLinks: (id: number) => `${API_BASE_URL}/folders/${id}/links`,
    
    // Tags
    tags: `${API_BASE_URL}/tags`,
    tag: (id: number) => `${API_BASE_URL}/tags/${id}`,
    tagLinks: (id: number) => `${API_BASE_URL}/tags/${id}/links`,
    
    // Redirect (for password verification)
    verifyPassword: (code: string) => `${API_BASE_URL}/${code}/verify`,
    
    // Link preview (for checking if link exists)
    preview: (code: string) => `${API_BASE_URL}/${code}/preview`,
    
    // Change password
    changePassword: `${API_BASE_URL}/auth/change-password`,
    
    // Delete account
    deleteAccount: `${API_BASE_URL}/auth/delete-account`,
    
    // Contact
    contact: `${API_BASE_URL}/contact`,
    report: `${API_BASE_URL}/report`,
    
    // Health
    health: `${API_BASE_URL}/health`,

    // Live click stream. Authenticated with the Bearer header, never `?token=`.
    sse: `${API_BASE_URL}/sse`,
    
    // API Docs
    swagger: `${API_BASE_URL}/swagger-ui`,
    openapi: `${API_BASE_URL}/api-docs/openapi.json`,
    
    // Admin
    adminStats: `${API_BASE_URL}/admin/stats`,
    adminActivity: `${API_BASE_URL}/admin/activity`,
    adminUsers: `${API_BASE_URL}/admin/users`,
    adminLinks: `${API_BASE_URL}/admin/links`,
    adminLink: (id: number) => `${API_BASE_URL}/admin/links/${id}`,
    adminLinkRestore: (id: number) => `${API_BASE_URL}/admin/links/${id}/restore`,
    adminLinksBulkDelete: `${API_BASE_URL}/admin/links/bulk/delete`,
    adminLinksBulkRestore: `${API_BASE_URL}/admin/links/bulk/restore`,
    adminLinkBlockDomain: (id: number) => `${API_BASE_URL}/admin/links/${id}/block-domain`,
    adminOrgs: `${API_BASE_URL}/admin/orgs`,
    adminUser: (id: number) => `${API_BASE_URL}/admin/users/${id}`,
    adminUserVerifyEmail: (id: number) => `${API_BASE_URL}/admin/users/${id}/verify-email`,
    adminUserHardDelete: (id: number) => `${API_BASE_URL}/admin/users/${id}/hard`,
    adminUserRestore: (id: number) => `${API_BASE_URL}/admin/users/${id}/restore`,
    adminUserEnable: (id: number) => `${API_BASE_URL}/admin/users/${id}/enable`,
    adminUserMakeAdmin: (id: number) => `${API_BASE_URL}/admin/users/${id}/make-admin`,
    adminUserRemoveAdmin: (id: number) => `${API_BASE_URL}/admin/users/${id}/remove-admin`,
    adminBlockedLinks: `${API_BASE_URL}/admin/blocked/links`,
    adminBlockedLink: (id: number) => `${API_BASE_URL}/admin/blocked/links/${id}`,
    adminBlockedDomains: `${API_BASE_URL}/admin/blocked/domains`,
    adminBlockedDomain: (id: number) => `${API_BASE_URL}/admin/blocked/domains/${id}`,
    adminBlockedEmailDomains: `${API_BASE_URL}/admin/blocked/email-domains`,
    adminBlockedEmailDomain: (id: number) => `${API_BASE_URL}/admin/blocked/email-domains/${id}`,
    adminReports: `${API_BASE_URL}/admin/reports`,
    adminReportResolve: (id: number) => `${API_BASE_URL}/admin/reports/${id}/resolve`,
    adminBackup: `${API_BASE_URL}/admin/backup`,
    adminBackupCleanup: (keep: number) => `${API_BASE_URL}/admin/backup/cleanup/${keep}`,
};

// Helper to get auth headers
export const getAuthHeaders = (
    token: string | null = safeLocalStorage.getItem('token')
): HeadersInit => {
    return {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    };
};

// Only log out the session whose token produced this 401. A newer login may
// have replaced it while the request was in flight.
const handleUnauthorized = (requestToken: string | null) => {
    if (!requestToken || safeLocalStorage.getItem('token') !== requestToken) return;

    safeLocalStorage.removeItem('token');
    safeLocalStorage.removeItem('is_admin');
    // Redirect to login page
    window.location.href = '/login';
};

// Thrown by authFetch when the server rejects the stored session. By then the
// token is cleared and the browser is on its way to /login, so a caller only
// needs this to keep what the user was doing (and to say why it stopped).
export class SessionExpiredError extends Error {
    constructor() {
        super('Session expired. Please log in again.');
        this.name = 'SessionExpiredError';
    }
}

// What to tell the user when a request failed: that their session ended, when
// that is why, since "network error" or "failed to load" would send them to
// retry something that can only succeed after signing in again. Otherwise the
// caller's own wording.
export function failureMessage(error: unknown, fallback: string): string {
    return error instanceof SessionExpiredError ? error.message : fallback;
}

// Authenticated fetch wrapper - handles 401 automatically
export async function authFetch(
    url: string,
    options: RequestInit = {}
): Promise<Response> {
    const requestToken = safeLocalStorage.getItem('token');
    const response = await fetch(url, {
        ...options,
        headers: {
            ...getAuthHeaders(requestToken),
            ...options.headers,
        },
    });

    // Handle unauthorized - logout user
    if (response.status === 401) {
        handleUnauthorized(requestToken);
        throw new SessionExpiredError();
    }

    return response;
}

// How many rows a link list matched, ignoring its `limit` and `offset`: the
// `X-Total-Count` header, since the body is a bare array. Null when the header
// is absent (an older server) or not a count.
export function totalCount(response: Response): number | null {
    const raw = response.headers?.get('X-Total-Count');
    const count = raw ? Number(raw) : NaN;
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

// The text to show for a failed response's JSON body: its `error` (or a
// `message`), else the fallback. A 429's `error` is always the generic "Too
// many requests"; its `message` names the limit and how long to wait, so on a
// 429 that one wins. For a caller that has already read the body.
export function errorText(status: number, body: unknown, fallback: string): string {
    const fields = (body && typeof body === 'object' ? body : {}) as { error?: unknown; message?: unknown };
    const error = typeof fields.error === 'string' ? fields.error : '';
    const message = typeof fields.message === 'string' ? fields.message : '';
    if (status === 429 && message) return message;
    return error || message || fallback;
}

// errorText for a response whose body has not been read. Never shows a raw
// body to the user: one that is not JSON gives the fallback.
export async function responseError(response: Response, fallback: string): Promise<string> {
    const body = await response.json().catch(() => null);
    return errorText(response.status, body, fallback);
}

// `REQUIRE_EMAIL_VERIFICATION`, and whether the server can send mail at all,
// from GET /auth/settings. Missing, or a read that fails, counts as required and
// able: those are the usual case, and an old server does not send the fields.
export async function verificationSettings(): Promise<{ required: boolean; canSendEmail: boolean }> {
    const settings = await fetch(API_ENDPOINTS.appSettings)
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
    return {
        required: settings?.require_email_verification !== false,
        canSendEmail: settings?.email_configured !== false,
    };
}

// Shown after sign-up and sign-in when the server cannot send mail and the
// account, usually the first on the instance, is itself the administrator.
export const ADMIN_VERIFIES_SELF =
    'This site cannot send email, but this account is an administrator, so you can verify it yourself: '
    + 'open Admin, under Users find your address, and choose "Mark email as verified". Some features stay limited until then.';

// Helper for API calls with error handling
export async function apiCall<T>(
    url: string,
    options: RequestInit = {}
): Promise<{ data?: T; error?: string }> {
    try {
        const requestToken = safeLocalStorage.getItem('token');
        const response = await fetch(url, {
            ...options,
            headers: {
                ...getAuthHeaders(requestToken),
                ...options.headers,
            },
        });

        // Handle unauthorized - logout user
        if (response.status === 401) {
            handleUnauthorized(requestToken);
            return { error: 'Session expired. Please log in again.' };
        }

        // Handle rate limiting
        if (response.status === 429) {
            const retryAfter = response.headers.get('Retry-After');
            return { 
                error: `Too many requests. Please try again in ${retryAfter || '60'} seconds.` 
            };
        }

        const data = await response.json().catch(() => null);

        if (!response.ok) {
            return { error: data?.error || `Request failed with status ${response.status}` };
        }

        return { data };
    } catch (error) {
        return { error: error instanceof Error ? error.message : 'Network error' };
    }
}

// Types for API responses

/** GET /links/check-code. Validation failures are still 200, with `available: false`. */
export interface CheckCodeResponse {
    available: boolean;
    code: string;
    message: string;
}

/** POST /links/health-check. A refused URL is 400 with this body, not `{"error"}` alone. */
export interface UrlHealthResponse {
    url: string;
    reachable: boolean;
    status_code?: number | null;
    response_time_ms?: number | null;
    error?: string | null;
}

/** POST /links/build-utm. Empty parameter strings are omitted; the server ignores them too. */
export interface BuildUtmResponse {
    original_url: string;
    url_with_utm: string;
    utm_params: Record<string, string>;
}

export interface Link {
    id: number;
    code: string;
    original_url: string;
    click_count: number;
    created_at: string;
    expires_at?: string;
    has_password: boolean;
    notes?: string;
    folder_id?: number;
    org_id?: number;
    starts_at?: string;
    max_clicks?: number;
    is_active: boolean;
    is_pinned: boolean;
    tags: Tag[];
}

export interface Tag {
    id: number;
    name: string;
    color?: string;
}

export interface Folder {
    id: number;
    name: string;
    color?: string;
    user_id?: number;
    org_id?: number;
    created_at: string;
    link_count: number;
}

export interface Organization {
    id: number;
    name: string;
    slug: string;
    owner_id: number;
    created_at: string;
    member_count: number;
    link_count: number;
}

export interface OrgMember {
    id: number;
    user_id: number;
    email: string;
    role: string;
    joined_at: string;
}

export interface DashboardStats {
    total_links: number;
    total_clicks: number;
    active_links: number;
    /** Clicks since 00:00:00 UTC today. The dashboard endpoint does not accept a timezone. */
    clicks_today: number;
    clicks_this_week: number;
    clicks_this_month: number;
    top_links: TopLink[];
    clicks_by_day: DayStats[];
    top_countries: CountryStats[];
    top_browsers: BrowserStats[];
}

export interface TopLink {
    id: number;
    code: string;
    original_url: string;
    click_count: number;
}

export interface DayStats {
    date: string;
    count: number;
}

export interface CountryStats {
    country: string;
    count: number;
    percentage: number;
}

export interface BrowserStats {
    browser: string;
    count: number;
    percentage: number;
}

export interface LinkStats {
    link_id: number;
    code: string;
    original_url: string;
    total_clicks: number;
    /** True when the period held more clicks than the server analyses; everything but `total_clicks` then covers only the most recent ones. */
    truncated: boolean;
    unique_visitors: number;
    clicks_by_day: DayStats[];
    clicks_by_country: CountryStats[];
    clicks_by_city: CityStats[];
    clicks_by_device: DeviceStats[];
    clicks_by_browser: BrowserStats[];
    clicks_by_os: OsStats[];
    clicks_by_referer: RefererStats[];
    clicks_by_destination: DestinationStats[];
    recent_clicks: RecentClick[];
    geo_data: GeoPoint[];
}

export interface CityStats {
    city: string;
    country?: string;
    count: number;
    percentage: number;
}

export interface DeviceStats {
    device: string;
    count: number;
    percentage: number;
}

export interface OsStats {
    os: string;
    count: number;
    percentage: number;
}

export interface RefererStats {
    referer: string;
    count: number;
    percentage: number;
}

export interface DestinationStats {
    destination: string;
    clicks: number;
}

export interface RecentClick {
    id: number;
    timestamp: string;
    country?: string;
    city?: string;
    device?: string;
    browser?: string;
    os?: string;
    referer?: string;
}

export interface GeoPoint {
    latitude: number;
    longitude: number;
    city?: string;
    country?: string;
    count: number;
}

export interface AuditLog {
    id: number;
    user_id?: number;
    user_email?: string;
    action: string;
    resource_type: string;
    resource_id?: number;
    details?: Record<string, string | number | boolean | null>;
    ip_address?: string;
    created_at: string;
}
