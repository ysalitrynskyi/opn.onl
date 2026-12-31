import { test, expect, type Page } from '@playwright/test';
import { API_URL, api, clientIpHeader, createLink, createUser, signIn } from './support/api';

/**
 * The account overview (/overview) against the real backend.
 *
 * One real click: a GET of the short link. The page then shows the totals
 * from GET /analytics/dashboard once the click buffer has flushed.
 */

const CHROME_ON_WINDOWS =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/** The value beside a name in the list of facts. */
function metric(page: Page, title: string) {
    return page.getByRole('term').filter({ hasText: new RegExp(`^${title}$`) }).locator('xpath=following-sibling::dd[1]');
}

test.beforeEach(async ({ page }) => {
    await page.setExtraHTTPHeaders(clientIpHeader());
});

test('shows totals for an account with one link and one click', async ({ page, request }) => {
    const user = await createUser(request);
    const link: { id: number; code: string; original_url: string } = await createLink(request, user.token);
    const redirect = await request.get(`${API_URL}/${link.code}`, {
        maxRedirects: 0,
        headers: {
            'User-Agent': CHROME_ON_WINDOWS,
            ...clientIpHeader(),
        },
    });
    expect(redirect.status(), `redirect /${link.code}`).toBe(307);

    await expect.poll(async () => {
        const res = await api(request, 'get', '/analytics/dashboard', user.token);
        if (!res.ok()) return `HTTP ${res.status()}`;
        const body = await res.json();
        return body.total_clicks;
    }, {
        message: 'dashboard total_clicks should reach 1',
        timeout: 20_000,
    }).toBe(1);

    await signIn(page, user);
    const answered = page.waitForResponse(
        (res) => new URL(res.url()).pathname === '/analytics/dashboard' && res.request().method() === 'GET',
    );
    await page.goto('/overview');
    expect((await answered).status()).toBe(200);

    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await expect(page).toHaveTitle('Overview | opn.onl');
    await expect(metric(page, 'Total links')).toHaveText('1');
    await expect(metric(page, 'Active links')).toHaveText('1');
    await expect(metric(page, 'Total clicks')).toHaveText('1');
    await expect(metric(page, 'Today')).toHaveText('1UTC day');
    await expect(page.getByText('click in the last 7 days', { exact: true }).locator('..')).toHaveText('1click in the last 7 days');
    await expect(metric(page, 'Clicks in 30 days')).toHaveText('1');
    const destination = link.original_url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await expect(page.getByRole('link', {
        name: new RegExp(`${link.code}\\s+${destination}\\s+1 click`),
    })).toHaveAttribute('href', `/analytics/${link.id}`);
    await expect(page.getByRole('heading', { name: 'Clicks over time' })).toBeVisible();

    await expect(page.getByRole('link', { name: 'Overview', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('href', '/overview');
});
