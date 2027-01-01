import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    API_BASE_URL,
    API_ENDPOINTS,
    SessionExpiredError,
    getAuthHeaders,
    apiCall,
    authFetch,
    errorText,
    failureMessage,
    shortLinkBase,
    shortLinkHost,
    responseError,
    totalCount,
} from './api';

describe('API Configuration', () => {
    describe('API_BASE_URL', () => {
        it('should have a default value', () => {
            expect(API_BASE_URL).toBeDefined();
            expect(typeof API_BASE_URL).toBe('string');
        });

        it('should start with http', () => {
            expect(API_BASE_URL.startsWith('http')).toBe(true);
        });
    });
});

describe('an API address with a trailing slash', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it.each(['https://api.example.com/', 'https://api.example.com//'])('is joined without a double slash: %s', async (address) => {
        vi.stubEnv('VITE_API_URL', address);
        vi.resetModules();
        const api = await import('./api');

        expect(api.API_BASE_URL).toBe('https://api.example.com');
        expect(api.API_ENDPOINTS.login).toBe('https://api.example.com/auth/login');
    });
});

describe('short link base', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('is the configured frontend URL when one is set', () => {
        vi.stubEnv('VITE_FRONTEND_URL', 'https://links.example.org');
        expect(shortLinkBase()).toBe('https://links.example.org');
        expect(shortLinkHost()).toBe('links.example.org');
    });

    it('falls back to the origin the app is served from', () => {
        vi.stubEnv('VITE_FRONTEND_URL', '');
        expect(shortLinkBase()).toBe(window.location.origin);
        expect(shortLinkHost()).toBe(window.location.host);
    });

    it('drops a trailing slash so a code is not preceded by //', () => {
        vi.stubEnv('VITE_FRONTEND_URL', 'https://links.example.org/');
        expect(shortLinkBase()).toBe('https://links.example.org');
        expect(shortLinkHost()).toBe('links.example.org');
        vi.stubEnv('VITE_FRONTEND_URL', 'https://links.example.org///');
        expect(shortLinkBase()).toBe('https://links.example.org');
        // A path stays; only the slashes after it go.
        vi.stubEnv('VITE_FRONTEND_URL', 'https://links.example.org/app/');
        expect(shortLinkBase()).toBe('https://links.example.org/app');
    });
});

describe('API_ENDPOINTS', () => {
    describe('Auth endpoints', () => {
        it('should have register endpoint', () => {
            expect(API_ENDPOINTS.register).toContain('/auth/register');
        });

        it('should have login endpoint', () => {
            expect(API_ENDPOINTS.login).toContain('/auth/login');
        });

        it('should have passkey endpoints', () => {
            expect(API_ENDPOINTS.passkeyRegisterStart).toContain('/auth/passkey/register/start');
            expect(API_ENDPOINTS.passkeyRegisterFinish).toContain('/auth/passkey/register/finish');
            expect(API_ENDPOINTS.passkeyLoginStart).toContain('/auth/passkey/login/start');
            expect(API_ENDPOINTS.passkeyLoginFinish).toContain('/auth/passkey/login/finish');
        });
    });

    describe('Link endpoints', () => {
        it('should have links endpoint', () => {
            expect(API_ENDPOINTS.links).toContain('/links');
        });

        it('should have bulk endpoints', () => {
            expect(API_ENDPOINTS.bulkLinks).toContain('/links/bulk');
            expect(API_ENDPOINTS.bulkDeleteLinks).toContain('/links/bulk/delete');
            expect(API_ENDPOINTS.bulkUpdateLinks).toContain('/links/bulk/update');
        });

        it('should have dynamic link endpoints', () => {
            expect(API_ENDPOINTS.linkStats(1)).toContain('/links/1/stats');
            expect(API_ENDPOINTS.linkQr(5)).toContain('/links/5/qr');
            expect(API_ENDPOINTS.linkDelete(10)).toContain('/links/10');
            expect(API_ENDPOINTS.linkUpdate(20)).toContain('/links/20');
            expect(API_ENDPOINTS.linkTags(3)).toContain('/links/3/tags');
            expect(API_ENDPOINTS.linkClone(123)).toMatch(/\/links\/123\/clone$/);
            expect(API_ENDPOINTS.linkPin(123)).toMatch(/\/links\/123\/pin$/);
        });

        it('should have check-code, health-check, and utm endpoints', () => {
            expect(API_ENDPOINTS.checkCode).toMatch(/\/links\/check-code$/);
            expect(API_ENDPOINTS.healthCheck).toMatch(/\/links\/health-check$/);
            expect(API_ENDPOINTS.buildUtm).toMatch(/\/links\/build-utm$/);
        });

        it('should build branded QR query params', () => {
            // No options → plain endpoint (backward compatible).
            expect(API_ENDPOINTS.linkQr(5)).toBe(API_ENDPOINTS.linkQr(5));
            expect(API_ENDPOINTS.linkQr(5)).not.toContain('?');
            const branded = API_ENDPOINTS.linkQr(5, { color: '#2f37d8', logo: true, format: 'svg' });
            expect(branded).toContain('color=2f37d8'); // leading # stripped
            expect(branded).toContain('logo=true');
            expect(branded).toContain('format=svg');
            // png is the default and is omitted from the query.
            expect(API_ENDPOINTS.linkQr(5, { format: 'png' })).not.toContain('format=');
        });

        it('should have export endpoint', () => {
            expect(API_ENDPOINTS.exportLinks).toContain('/links/export');
        });
    });

    describe('Analytics endpoints', () => {
        it('should have dashboard stats endpoint', () => {
            expect(API_ENDPOINTS.dashboardStats).toContain('/analytics/dashboard');
        });

        it('should have realtime clicks endpoint', () => {
            expect(API_ENDPOINTS.linkRealtimeClicks(1)).toContain('/links/1/clicks/realtime');
        });

        it('should stream live clicks without a token in the url', () => {
            expect(API_ENDPOINTS.sse).toMatch(/\/sse$/);
            expect(API_ENDPOINTS.sse).not.toContain('token');
        });
    });

    describe('Organization endpoints', () => {
        it('should have orgs endpoint', () => {
            expect(API_ENDPOINTS.orgs).toContain('/orgs');
        });

        it('should have dynamic org endpoints', () => {
            expect(API_ENDPOINTS.org(1)).toContain('/orgs/1');
            expect(API_ENDPOINTS.orgMembers(2)).toContain('/orgs/2/members');
            expect(API_ENDPOINTS.orgMember(3, 4)).toContain('/orgs/3/members/4');
            expect(API_ENDPOINTS.orgLeave(6)).toContain('/orgs/6/leave');
            expect(API_ENDPOINTS.orgTransfer(7)).toContain('/orgs/7/transfer-ownership');
            expect(API_ENDPOINTS.orgAudit(5)).toContain('/orgs/5/audit');
            expect(API_ENDPOINTS.orgAudit(5, { limit: 50, offset: 0 })).toContain('/orgs/5/audit?limit=50&offset=0');
        });
    });

    describe('Folder endpoints', () => {
        it('should have folders endpoint', () => {
            expect(API_ENDPOINTS.folders).toContain('/folders');
        });

        it('should have dynamic folder endpoints', () => {
            expect(API_ENDPOINTS.folder(1)).toContain('/folders/1');
            expect(API_ENDPOINTS.folderLinks(2)).toContain('/folders/2/links');
        });
    });

    describe('Tag endpoints', () => {
        it('should have tags endpoint', () => {
            expect(API_ENDPOINTS.tags).toContain('/tags');
        });

        it('should have dynamic tag endpoints', () => {
            expect(API_ENDPOINTS.tag(1)).toContain('/tags/1');
            expect(API_ENDPOINTS.tagLinks(2)).toContain('/tags/2/links');
        });
    });

    describe('Password verification endpoint', () => {
        it('should have verify password endpoint', () => {
            expect(API_ENDPOINTS.verifyPassword('abc123')).toContain('/abc123/verify');
        });
    });

    describe('Documentation endpoints', () => {
        it('should have swagger endpoint', () => {
            expect(API_ENDPOINTS.swagger).toContain('/swagger-ui');
        });

        it('should have openapi endpoint', () => {
            expect(API_ENDPOINTS.openapi).toContain('/api-docs/openapi.json');
        });
    });
});

describe('getAuthHeaders', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('should return Content-Type header', () => {
        const headers = getAuthHeaders() as Record<string, string>;
        expect(headers['Content-Type']).toBe('application/json');
    });

    it('should not include Authorization when no token', () => {
        const headers = getAuthHeaders();
        expect(headers).not.toHaveProperty('Authorization');
    });

    it('should include Authorization when token exists', () => {
        localStorage.setItem('token', 'test-jwt-token');
        const headers = getAuthHeaders() as Record<string, string>;
        expect(headers['Authorization']).toBe('Bearer test-jwt-token');
    });
});

describe('authFetch', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
    });

    it('does not clear a newer token when an older request returns 401', async () => {
        let resolveResponse!: (response: Response) => void;
        vi.mocked(global.fetch).mockImplementation(() => new Promise((resolve) => {
            resolveResponse = resolve;
        }));
        localStorage.setItem('token', 'old-token');
        localStorage.setItem('is_admin', 'false');

        const request = authFetch('https://api.test.com/protected');
        localStorage.setItem('token', 'new-token');
        localStorage.setItem('is_admin', 'true');
        resolveResponse({ status: 401 } as Response);

        await expect(request).rejects.toThrow('Session expired');
        expect(localStorage.getItem('token')).toBe('new-token');
        expect(localStorage.getItem('is_admin')).toBe('true');
        expect(localStorage.removeItem).not.toHaveBeenCalled();
    });

    it('clears the rejected session and throws a SessionExpiredError', async () => {
        vi.mocked(global.fetch).mockResolvedValue({ status: 401 } as Response);
        localStorage.setItem('token', 'expired-token');
        localStorage.setItem('is_admin', 'false');

        const failure = await authFetch('https://api.test.com/links', { method: 'POST' }).catch(
            (error: unknown) => error,
        );

        expect(failure).toBeInstanceOf(SessionExpiredError);
        expect((failure as Error).message).toBe('Session expired. Please log in again.');
        expect(localStorage.getItem('token')).toBeNull();
        expect(localStorage.getItem('is_admin')).toBeNull();
    });
});

describe('failureMessage', () => {
    it('names the ended session instead of the caller\'s generic wording', () => {
        expect(failureMessage(new SessionExpiredError(), 'Network error. Please try again.')).toBe(
            'Session expired. Please log in again.',
        );
    });

    it('keeps the caller\'s wording for every other failure', () => {
        expect(failureMessage(new TypeError('Failed to fetch'), 'Network error. Please try again.')).toBe(
            'Network error. Please try again.',
        );
        expect(failureMessage('boom', 'Action failed')).toBe('Action failed');
    });
});

describe('apiCall', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('should make successful GET request', async () => {
        const mockData = { id: 1, name: 'Test' };
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve(mockData),
        });

        const result = await apiCall('https://api.test.com/data');

        expect(result.data).toEqual(mockData);
        expect(result.error).toBeUndefined();
    });

    it('should handle error response', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 400,
            json: () => Promise.resolve({ error: 'Bad request' }),
        });

        const result = await apiCall('https://api.test.com/data');

        expect(result.data).toBeUndefined();
        expect(result.error).toBe('Bad request');
    });

    it('should handle rate limiting (429)', async () => {
        const mockHeaders = new Headers();
        mockHeaders.set('Retry-After', '30');
        
        global.fetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 429,
            headers: mockHeaders,
            json: () => Promise.resolve({}),
        });

        const result = await apiCall('https://api.test.com/data');

        expect(result.error).toContain('Too many requests');
    });

    it('should handle network error', async () => {
        global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

        const result = await apiCall('https://api.test.com/data');

        expect(result.data).toBeUndefined();
        expect(result.error).toBe('Network error');
    });

    it('should include auth headers', async () => {
        localStorage.setItem('token', 'test-token');
        const mockFetch = vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({}),
            headers: new Headers(),
        });
        global.fetch = mockFetch;

        await apiCall('https://api.test.com/data');

        expect(mockFetch).toHaveBeenCalled();
        const callArgs = mockFetch.mock.calls[0];
        expect(callArgs[0]).toBe('https://api.test.com/data');
        const headers = callArgs[1].headers;
        expect(headers).toHaveProperty('Authorization');
    });

    it('should handle POST request with body', async () => {
        const mockFetch = vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ success: true }),
            headers: new Headers(),
        });
        global.fetch = mockFetch;

        await apiCall('https://api.test.com/data', {
            method: 'POST',
            body: JSON.stringify({ test: 'data' }),
        });

        expect(mockFetch).toHaveBeenCalled();
        const callArgs = mockFetch.mock.calls[0];
        expect(callArgs[1].method).toBe('POST');
        expect(callArgs[1].body).toBe(JSON.stringify({ test: 'data' }));
    });
});

describe('responseError', () => {
    it('reads the API error field and never returns a raw body', async () => {
        const json = (body: unknown) => new Response(JSON.stringify(body), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
        });
        expect(await responseError(json({ error: 'That username is taken' }), 'Failed')).toBe('That username is taken');
        expect(await responseError(json({ message: 'Try later' }), 'Failed')).toBe('Try later');
        expect(await responseError(json({}), 'Failed')).toBe('Failed');
        expect(await responseError(new Response('plain text', { status: 500 }), 'Failed')).toBe('Failed');
    });

    it('shows the wait from a 429 instead of its generic error', async () => {
        const limited = (body: unknown) => new Response(JSON.stringify(body), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '7' },
        });
        expect(await responseError(limited({
            error: 'Too many requests',
            retry_after: 7,
            message: 'Rate limit exceeded. Please try again in 7 seconds.',
        }), 'Failed')).toBe('Rate limit exceeded. Please try again in 7 seconds.');
        // A 429 without the sentence still says what it is.
        expect(await responseError(limited({ error: 'Too many requests' }), 'Failed')).toBe('Too many requests');
    });

    it('keeps the error ahead of a message on every other status', async () => {
        const res = new Response(JSON.stringify({ error: 'Alias already exists', message: 'Other text' }), {
            status: 409,
            headers: { 'Content-Type': 'application/json' },
        });
        expect(await responseError(res, 'Failed')).toBe('Alias already exists');
    });
});

describe('errorText', () => {
    it('reads a body that was already parsed, the same way', () => {
        const body = { error: 'Too many requests', message: 'Rate limit: maximum 20 requests per second' };
        expect(errorText(429, body, 'Failed')).toBe('Rate limit: maximum 20 requests per second');
        expect(errorText(400, body, 'Failed')).toBe('Too many requests');
        expect(errorText(500, null, 'Failed')).toBe('Failed');
        expect(errorText(500, { error: 42 }, 'Failed')).toBe('Failed');
    });
});

describe('totalCount', () => {
    const withHeader = (value?: string) =>
        new Response('[]', { headers: value === undefined ? {} : { 'X-Total-Count': value } });

    it('reads the X-Total-Count header of a link list', () => {
        expect(totalCount(withHeader('1050'))).toBe(1050);
        expect(totalCount(withHeader('0'))).toBe(0);
    });

    it('is null when the header is missing or not a count', () => {
        expect(totalCount(withHeader())).toBeNull();
        expect(totalCount(withHeader(''))).toBeNull();
        expect(totalCount(withHeader('many'))).toBeNull();
        expect(totalCount(withHeader('-3'))).toBeNull();
        expect(totalCount(withHeader('1.5'))).toBeNull();
    });
});
