import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { render, screen, waitFor, fireEvent, wait, within } from '../test/test-utils';
import Admin from './Admin';
import { mockToken } from '../test/test-utils';
import { rowAction } from '../test/rowMenu';

/** Go ahead in the confirmation that is open. Answers with what it said. */
async function confirmDialog() {
    const dialog = await screen.findByRole('alertdialog');
    const said = dialog.textContent ?? '';
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    return said;
}

/** Back out of the confirmation that is open. */
async function cancelDialog() {
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
}

// Mock navigate
const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual('react-router-dom');
    return {
        ...actual,
        useNavigate: () => mockNavigate,
    };
});

describe('Admin Page', () => {
    const mockStats = {
        total_users: 150,
        active_users: 120,
        verified_users: 100,
        admin_users: 2,
        total_links: 5000,
        active_links: 4500,
        total_clicks: 250000,
        total_orgs: 12,
        users_today: 3,
        links_today: 40,
        clicks_today: 900,
        blocked_links_count: 25,
        blocked_domains_count: 10,
        blocked_email_domains_count: 4,
        disabled_users_count: 1,
        suspicious_links_count: 2,
        email_case_collisions: 0,
        open_reports: 2,
    };

    const mockActivity = {
        days: [
            { date: '2026-07-05', new_users: 1, new_links: 12, clicks: 300 },
            { date: '2026-07-06', new_users: 2, new_links: 28, clicks: 600 },
        ],
    };

    const userDefaults = {
        display_name: null,
        bio_username: null,
        bio_enabled: false,
        links_count: 5,
        total_clicks: 42,
        api_keys_count: 1,
        passkeys_count: 0,
        orgs_owned: 0,
        purge_at: null,
        disabled_at: null,
        disabled_reason: null,
        disabled_by: null,
    };

    const mockUsers = {
        users: [
            {
                ...userDefaults,
                id: 1,
                email: 'admin@example.com',
                is_admin: true,
                email_verified: true,
                created_at: '2024-01-01T00:00:00Z',
                deleted_at: null,
            },
            {
                ...userDefaults,
                id: 2,
                email: 'user@example.com',
                is_admin: false,
                email_verified: true,
                created_at: '2024-01-02T00:00:00Z',
                deleted_at: null,
            },
            {
                ...userDefaults,
                id: 3,
                email: 'unverified@example.com',
                is_admin: false,
                email_verified: false,
                created_at: '2024-01-03T00:00:00Z',
                deleted_at: null,
            },
            {
                ...userDefaults,
                id: 4,
                email: 'deleted@example.com',
                is_admin: false,
                email_verified: true,
                created_at: '2024-01-04T00:00:00Z',
                deleted_at: '2024-01-05T00:00:00Z',
                purge_at: '2024-02-04T00:00:00Z',
            },
            {
                ...userDefaults,
                id: 5,
                email: 'blocked@throwaway.testmail',
                is_admin: false,
                email_verified: true,
                created_at: '2024-01-06T00:00:00Z',
                deleted_at: null,
                disabled_at: '2024-01-07T00:00:00Z',
                disabled_reason: 'Email domain blocked',
                disabled_by: 1,
            },
        ],
        total: 5,
        page: 1,
        per_page: 25,
    };

    const mockLinks = {
        links: [
            {
                id: 10,
                code: 'abc123',
                original_url: 'https://example.com/some/long/path',
                title: 'Example page',
                user_id: 2,
                user_email: 'user@example.com',
                org_id: null,
                folder_id: null,
                click_count: 77,
                max_clicks: null,
                created_at: '2024-02-01T00:00:00Z',
                starts_at: null,
                expires_at: null,
                deleted_at: null,
                burned_at: null,
                is_pinned: false,
                burn_after_reading: false,
                safe_link_interstitial: false,
                bio_visible: false,
                has_password: true,
                is_active: true,
                inactive_reason: null,
                suspicious: false,
                suspicion_reason: null,
            },
            {
                id: 12,
                code: 'muzzlava',
                original_url: 'http://69.12.83.125/30/puregolds.hta',
                title: null,
                user_id: 5,
                user_email: 'ardhra56070@gmail.com',
                org_id: null,
                folder_id: null,
                click_count: 784,
                max_clicks: null,
                created_at: '2026-07-07T00:00:00Z',
                starts_at: null,
                expires_at: null,
                deleted_at: null,
                burned_at: null,
                is_pinned: false,
                burn_after_reading: false,
                safe_link_interstitial: false,
                bio_visible: false,
                has_password: false,
                is_active: true,
                inactive_reason: null,
                suspicious: true,
                suspicion_reason: 'dangerous file type (.hta), raw IP host',
            },
            {
                id: 11,
                code: 'gone99',
                original_url: 'https://old.example.com',
                title: null,
                user_id: 3,
                user_email: 'unverified@example.com',
                org_id: null,
                folder_id: null,
                click_count: 3,
                max_clicks: null,
                created_at: '2024-02-02T00:00:00Z',
                starts_at: null,
                expires_at: null,
                deleted_at: '2024-03-01T00:00:00Z',
                burned_at: null,
                is_pinned: false,
                burn_after_reading: false,
                safe_link_interstitial: false,
                bio_visible: false,
                has_password: false,
                is_active: false,
                inactive_reason: null,
                suspicious: false,
                suspicion_reason: null,
            },
        ],
        total: 3,
        page: 1,
        per_page: 25,
    };

    const mockOrgs = {
        orgs: [
            {
                id: 1,
                name: 'Acme Team',
                slug: 'acme-team',
                owner_id: 2,
                owner_email: 'user@example.com',
                member_count: 3,
                links_count: 15,
                created_at: '2024-01-10T00:00:00Z',
            },
        ],
        total: 1,
        page: 1,
        per_page: 25,
    };

    const mockBlockedLinks = [
        {
            id: 1,
            url: 'https://malicious.com/bad',
            reason: 'Malware',
            blocked_by: 1,
            created_at: '2024-01-01T00:00:00Z',
        },
    ];

    const mockBlockedEmailDomains = [
        {
            id: 1,
            domain: 'throwaway.testmail',
            reason: 'Disposable mail',
            blocked_by: 1,
            created_at: '2024-01-01T00:00:00Z',
        },
    ];

    const mockBlockedDomains = [
        {
            id: 1,
            domain: 'spam.com',
            reason: 'Spam',
            blocked_by: 1,
            created_at: '2024-01-01T00:00:00Z',
        },
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.setItem('token', mockToken);

        // Mock fetch per endpoint. Blocked-content URLs must be matched before
        // the broader /admin/links and /admin/users prefixes.
        global.fetch = vi.fn((url: string) => {
            const respond = (payload: unknown) => Promise.resolve({
                ok: true,
                json: () => Promise.resolve(payload),
            });
            if (url.includes('/admin/stats')) return respond(mockStats);
            if (url.includes('/admin/activity')) return respond(mockActivity);
            if (url.includes('/admin/blocked/links')) return respond(mockBlockedLinks);
            if (url.includes('/admin/blocked/email-domains')) return respond(mockBlockedEmailDomains);
            if (url.includes('/admin/blocked/domains')) return respond(mockBlockedDomains);
            if (url.includes('/admin/users')) return respond(mockUsers);
            if (url.includes('/admin/links')) return respond(mockLinks);
            if (url.includes('/admin/orgs')) return respond(mockOrgs);
            if (url.includes('/admin/reports')) return respond({ reports: [], total: 0, page: 1, per_page: 25 });
            return respond({});
        }) as any;
    });

    describe('Authentication & Authorization', () => {
        it('redirects to login if not authenticated', async () => {
            localStorage.removeItem('token');
            render(<Admin />);

            await waitFor(() => {
                expect(mockNavigate).toHaveBeenCalledWith('/login');
            });
        });

        it('redirects to dashboard if not admin', async () => {
            global.fetch = vi.fn().mockResolvedValue({
                ok: false,
                status: 403,
                json: () => Promise.resolve({}),
            });

            render(<Admin />);

            await waitFor(() => {
                expect(mockNavigate).toHaveBeenCalledWith('/dashboard');
            });
        });
    });

    describe('Page Header', () => {
        it('displays the admin title', async () => {
            render(<Admin />);

            expect(await screen.findByRole('heading', { name: /^admin dashboard$/i })).toBeInTheDocument();
        });
    });

    describe('Navigation Tabs', () => {
        it('displays overview tab', async () => {
            render(<Admin />);

            expect(await screen.findByRole('tab', { name: /overview/i })).toBeInTheDocument();
        });

        it('displays blocked content tab', async () => {
            render(<Admin />);

            expect(await screen.findByRole('tab', { name: /^blocked$/i })).toBeInTheDocument();
        });

        it('displays users, links, and organizations tabs', async () => {
            render(<Admin />);

            expect(await screen.findByRole('tab', { name: /^users$/i })).toBeInTheDocument();
            expect(screen.getByRole('tab', { name: /^links$/i })).toBeInTheDocument();
            expect(screen.getByRole('tab', { name: /organizations/i })).toBeInTheDocument();
        });

        it('switches tabs on click', async () => {
            render(<Admin />);

            const usersTab = await screen.findByRole('tab', { name: /^users$/i });
            fireEvent.click(usersTab);

            // Users table renders after switching tabs.
            expect(await screen.findByText('admin@example.com')).toBeInTheDocument();
        });
    });

    describe('Overview Tab', () => {
        it('displays total users', async () => {
            render(<Admin />);

            await waitFor(() => {
                expect(screen.getByText('150')).toBeInTheDocument();
            });
        });

        it('displays active users', async () => {
            render(<Admin />);

            await waitFor(() => {
                expect(screen.getByText('120')).toBeInTheDocument();
            });
        });

        it('displays total links', async () => {
            render(<Admin />);

            await waitFor(() => {
                expect(screen.getByText('5,000')).toBeInTheDocument();
            });
        });

        it('displays total clicks', async () => {
            render(<Admin />);

            await waitFor(() => {
                expect(screen.getByText('250,000')).toBeInTheDocument();
            });
        });

        it('displays organizations count and blocked counts', async () => {
            render(<Admin />);

            const numbers = within(await screen.findByRole('region', { name: 'Numbers' }));
            expect(numbers.getByText('12')).toBeInTheDocument();
            expect(numbers.getByText('25')).toBeInTheDocument();
            expect(numbers.getByText('10')).toBeInTheDocument();
        });

        it('draws clicks, new links and new accounts each on a scale of its own', async () => {
            render(<Admin />);

            expect(await screen.findByRole('img', { name: /^Clicks per day/ })).toBeInTheDocument();
            expect(screen.getByRole('img', { name: /^New links per day/ })).toBeInTheDocument();
            expect(screen.getByRole('img', { name: /^New accounts per day/ })).toBeInTheDocument();
        });

        it('fetches the activity timeseries', async () => {
            render(<Admin />);

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/activity'),
                    expect.anything(),
                );
            });
        });

        it('shows an error when stats fail to load', async () => {
            global.fetch = vi.fn((url: string) => {
                const respond = (payload: unknown, status = 200) => Promise.resolve({
                    ok: status >= 200 && status < 300,
                    status,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/stats')) return respond({}, 500);
                if (url.includes('/admin/activity')) return respond(mockActivity);
                return respond({});
            }) as any;

            render(<Admin />);

            expect(await screen.findByRole('heading', { name: /^admin dashboard$/i })).toBeInTheDocument();
            expect(await screen.findByText(/failed to load admin data/i)).toBeInTheDocument();
            expect(screen.queryByText('Accounts')).not.toBeInTheDocument();
            expect(screen.queryByText(/create backup/i)).not.toBeInTheDocument();
        });

        it('says the session ended, not that the data failed to load, when the stats request is rejected', async () => {
            const base = global.fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (url.includes('/admin/stats')) {
                    return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) });
                }
                return base(url, init);
            }) as any;

            render(<Admin />);

            expect(await screen.findByText('Session expired. Please log in again.')).toBeInTheDocument();
            expect(screen.queryByText(/failed to load admin data/i)).not.toBeInTheDocument();
        });

        it('says the session ended, not that the list failed to load, when a tab is rejected', async () => {
            render(<Admin />);
            await screen.findByText('Accounts');

            const base = global.fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (url.includes('/admin/users')) {
                    return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) });
                }
                return base(url, init);
            }) as any;
            fireEvent.click(screen.getByRole('tab', { name: /^users$/i }));

            expect(await screen.findByText('Session expired. Please log in again.')).toBeInTheDocument();
            expect(screen.queryByText(/failed to load users/i)).not.toBeInTheDocument();
        });

        it('says the session ended, not that the action failed, when an action is rejected', async () => {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^links$/i }));
            await screen.findByText('/abc123');

            const base = global.fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (init?.method === 'DELETE') {
                    return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) });
                }
                return base(url, init);
            }) as any;
            fireEvent.click(rowAction('Delete link abc123'));
            await confirmDialog();

            expect(await screen.findByText('Session expired. Please log in again.')).toBeInTheDocument();
            expect(screen.queryByText('Action failed')).not.toBeInTheDocument();
        });

        it('shows a suspicious-links banner and jumps to the filtered Links tab', async () => {
            render(<Admin />);

            const banner = await screen.findByRole('link', { name: /suspicious link/i });
            // The count covers three rules; the sentence has to name all three.
            expect(screen.getByText(/they point at program files, bare IP addresses or test addresses such as example\.com/i)).toBeInTheDocument();
            fireEvent.click(banner);

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/admin\/links\?.*suspicious=true/),
                    expect.anything(),
                );
            });
        });
    });

    describe('Overview after an admin action', () => {
        const baseFetch = () => global.fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
        const ok = (payload: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(payload) });
        const statsRequests = () =>
            vi.mocked(global.fetch).mock.calls.filter(([url]) => String(url).includes('/admin/stats')).length;

        it('shows the new counts and suspicious-links banner once a link is deleted', async () => {
            const base = baseFetch();
            let liveStats = mockStats;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (url.includes('/admin/stats')) return ok(liveStats);
                if (init?.method === 'DELETE' && url.includes('/admin/links/12')) {
                    liveStats = { ...mockStats, total_links: 4999, suspicious_links_count: 1 };
                    return ok({ message: 'Link deleted' });
                }
                return base(url, init);
            }) as any;

            render(<Admin />);
            expect(await screen.findByText('2 suspicious links are live')).toBeInTheDocument();
            expect(screen.getByText('5,000')).toBeInTheDocument();

            fireEvent.click(screen.getByRole('tab', { name: /^links$/i }));
            await screen.findByText('/muzzlava');
            fireEvent.click(rowAction('Delete link muzzlava'));
            await confirmDialog();
            await screen.findByText('Link deleted');

            fireEvent.click(screen.getByRole('tab', { name: /^overview$/i }));
            expect(await screen.findByText('1 suspicious link is live')).toBeInTheDocument();
            expect(screen.getByText('4,999')).toBeInTheDocument();
        });

        it('shows the new blocked count once a URL is blocked from the Blocked Content tab', async () => {
            const base = baseFetch();
            let liveStats = mockStats;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (url.includes('/admin/stats')) return ok(liveStats);
                if (init?.method === 'POST' && url.includes('/admin/blocked/links')) {
                    liveStats = { ...mockStats, blocked_links_count: 26 };
                    return ok({ id: 9, url: 'https://bad.com/page' });
                }
                return base(url, init);
            }) as any;

            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^blocked$/i }));
            fireEvent.change(await screen.findByPlaceholderText(/example\.com\/malicious/i), {
                target: { value: 'https://bad.com/page' },
            });
            fireEvent.click(screen.getAllByRole('button', { name: /^block$/i })[0]);
            await screen.findByText('URL blocked: https://bad.com/page');

            fireEvent.click(screen.getByRole('tab', { name: /^overview$/i }));
            expect(await screen.findByText('26')).toBeInTheDocument();
        });

        it('does not reload the overview when the action fails', async () => {
            const base = baseFetch();
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (init?.method === 'DELETE' && url.includes('/admin/links/10')) {
                    return Promise.resolve({
                        ok: false,
                        status: 500,
                        json: () => Promise.resolve({ message: 'Could not delete the link' }),
                    });
                }
                return base(url, init);
            }) as any;

            render(<Admin />);
            await screen.findByText('2 suspicious links are live');
            fireEvent.click(screen.getByRole('tab', { name: /^links$/i }));
            await screen.findByText('/abc123');
            const before = statsRequests();
            fireEvent.click(rowAction('Delete link abc123'));
            await confirmDialog();
            await screen.findByText('Could not delete the link');

            expect(statsRequests()).toBe(before);
        });

        it('keeps the newest overview when an older request answers last', async () => {
            const base = baseFetch();
            const answers: Array<(stats: typeof mockStats) => void> = [];
            let initial = true;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (url.includes('/admin/stats')) {
                    if (initial) {
                        initial = false;
                        return ok(mockStats);
                    }
                    return new Promise((resolve) => {
                        answers.push((stats) => resolve({ ok: true, json: () => Promise.resolve(stats) }));
                    });
                }
                if (init?.method === 'DELETE') return ok({ message: 'Link deleted' });
                return base(url, init);
            }) as any;

            render(<Admin />);
            await screen.findByText('2 suspicious links are live');
            fireEvent.click(screen.getByRole('tab', { name: /^links$/i }));

            await screen.findByText('/abc123');
            fireEvent.click(rowAction('Delete link abc123'));
            await confirmDialog();
            await waitFor(() => expect(answers).toHaveLength(1));
            fireEvent.click(rowAction('Delete link muzzlava'));
            await confirmDialog();
            await waitFor(() => expect(answers).toHaveLength(2));
            fireEvent.click(screen.getByRole('tab', { name: /^overview$/i }));

            // The second request answers first, with the newer numbers.
            await act(async () => answers[1]({ ...mockStats, total_links: 4998 }));
            expect(await screen.findByText('4,998')).toBeInTheDocument();
            await act(async () => answers[0]({ ...mockStats, total_links: 4999 }));

            expect(screen.getByText('4,998')).toBeInTheDocument();
            expect(screen.queryByText('4,999')).not.toBeInTheDocument();
        });
    });

    describe('Email case collisions', () => {
        const withCollisions = (count: number) => {
            const original = global.fetch as unknown as (url: string) => Promise<unknown>;
            global.fetch = vi.fn((url: string) =>
                url.includes('/admin/stats')
                    ? Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({ ...mockStats, email_case_collisions: count }),
                    })
                    : original(url),
            ) as any;
        };

        it('warns when accounts share an address that differs only by letter case', async () => {
            withCollisions(3);
            render(<Admin />);

            const warning = await screen.findByRole('status');
            expect(warning).toHaveTextContent(/3 email addresses are registered to more than one account/i);
            expect(warning).toHaveTextContent(/differ only by letter case or domain encoding/i);
        });

        it('uses the singular for one address', async () => {
            withCollisions(1);
            render(<Admin />);

            expect(await screen.findByRole('status')).toHaveTextContent(/1 email address is registered to more than one account/i);
        });

        it('shows no warning when no address collides', async () => {
            render(<Admin />);

            expect(await screen.findByText('Accounts')).toBeInTheDocument();
            expect(screen.queryByRole('status')).not.toBeInTheDocument();
        });
    });

    describe('Backup Management', () => {
        // Answer the backup list (GET /admin/backup) and leave every other
        // endpoint to the default mock.
        const mockBackupList = (status: number, payload: unknown) => {
            const base = global.fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (url.endsWith('/admin/backup') && init?.method !== 'POST') {
                    return Promise.resolve({
                        ok: status >= 200 && status < 300,
                        status,
                        json: () => Promise.resolve(payload),
                    });
                }
                return base(url, init);
            }) as any;
        };

        const backupName = /^backup_(auto_)?\d{8}_\d{6}\.sql\.gz$/;

        it('shows the automatic schedule and lists the backups newest first', async () => {
            mockBackupList(200, {
                backups: ['backup_20261011_030000.sql.gz', 'backup_auto_20261010_030000.sql.gz'],
                automatic: ['backup_auto_20261010_030000.sql.gz'],
                schedule: { interval_hours: 24, keep: 14 },
            });
            render(<Admin />);

            expect(await screen.findByText('Automatic: every 24 h, keeping 14')).toBeInTheDocument();
            const names = (await screen.findAllByText(backupName)).map((el) => el.textContent);
            expect(names).toEqual(['backup_20261011_030000.sql.gz', 'backup_auto_20261010_030000.sql.gz']);
        });

        it('marks the automatic backups and says only they are pruned', async () => {
            mockBackupList(200, {
                backups: ['backup_20261011_030000.sql.gz', 'backup_auto_20261010_030000.sql.gz'],
                automatic: ['backup_auto_20261010_030000.sql.gz'],
                schedule: { interval_hours: 24, keep: 14 },
            });
            render(<Admin />);

            const autoRow = (await screen.findByText('backup_auto_20261010_030000.sql.gz')).closest('li')!;
            const manualRow = screen.getByText('backup_20261011_030000.sql.gz').closest('li')!;
            expect(within(autoRow).getByText('automatic')).toBeInTheDocument();
            expect(within(manualRow).queryByText('automatic')).not.toBeInTheDocument();
            expect(screen.getAllByText('automatic')).toHaveLength(1);
            expect(screen.getByText(/only automatic backups are deleted/i)).toBeInTheDocument();
        });

        it('says so when automatic backups are off', async () => {
            mockBackupList(200, { backups: [], schedule: null });
            render(<Admin />);

            expect(await screen.findByText('Automatic backups are off')).toBeInTheDocument();
            expect(screen.getByText(/no backups yet/i)).toBeInTheDocument();
            expect(screen.queryByText(/^Automatic: every/)).not.toBeInTheDocument();
        });

        it('summarises the backups beyond the first ten', async () => {
            const backups = Array.from({ length: 14 }, (_, i) => `backup_202610${String(14 - i).padStart(2, '0')}_030000.sql.gz`);
            mockBackupList(200, { backups, schedule: { interval_hours: 24, keep: 14 } });
            render(<Admin />);

            expect(await screen.findByText('and 4 older')).toBeInTheDocument();
            expect(screen.getAllByText(backupName)).toHaveLength(10);
        });

        it('explains that backup storage is not configured and disables the button', async () => {
            mockBackupList(503, { success: false, message: 'Backup service not configured' });
            render(<Admin />);

            expect(await screen.findByText(/backup storage is not configured/i)).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /create backup/i })).toBeDisabled();
            expect(screen.queryByText(/automatic/i)).not.toBeInTheDocument();
        });

        it('says when the list could not be loaded, without claiming a schedule', async () => {
            mockBackupList(500, { success: false, message: 'Failed to list backups' });
            render(<Admin />);

            expect(await screen.findByText(/could not load the backup list/i)).toBeInTheDocument();
            expect(screen.queryByText(/automatic/i)).not.toBeInTheDocument();
        });

        it('reloads the list after creating a backup', async () => {
            mockBackupList(200, { backups: [], schedule: { interval_hours: 6, keep: 3 } });
            render(<Admin />);

            expect(await screen.findByText('Automatic: every 6 h, keeping 3')).toBeInTheDocument();
            const listCalls = () => (global.fetch as any).mock.calls.filter(
                ([url, init]: [string, RequestInit?]) => url.endsWith('/admin/backup') && init?.method !== 'POST',
            ).length;
            expect(listCalls()).toBe(1);

            fireEvent.click(screen.getByRole('button', { name: /create backup/i }));

            await waitFor(() => expect(listCalls()).toBe(2));
        });

        it('displays backup section', async () => {
            render(<Admin />);

            expect(await screen.findByRole('heading', { name: 'Backups' })).toBeInTheDocument();
        });

        it('can trigger backup creation', async () => {
            render(<Admin />);

            const backupBtn = await screen.findByRole('button', { name: /create backup/i });
            fireEvent.click(backupBtn);

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/backup'),
                    expect.objectContaining({ method: 'POST' })
                );
            });
        });
    });

    describe('Blocked Content Tab', () => {
        const openBlockedTab = async () => {
            const blockedTab = await screen.findByRole('tab', { name: /^blocked$/i });
            fireEvent.click(blockedTab);
        };

        it('displays blocked URLs section', async () => {
            render(<Admin />);
            await openBlockedTab();

            expect(await screen.findByRole('heading', { name: /block a url/i })).toBeInTheDocument();
        });

        it('displays blocked domains section', async () => {
            render(<Admin />);
            await openBlockedTab();

            expect(await screen.findByRole('heading', { name: /block a destination domain/i })).toBeInTheDocument();
        });

        it('displays blocked email domains section', async () => {
            render(<Admin />);
            await openBlockedTab();

            expect(await screen.findByRole('heading', { name: /block an email domain/i })).toBeInTheDocument();
            expect(await screen.findByText(/throwaway\.testmail/)).toBeInTheDocument();
        });

        it('can add blocked URL', async () => {
            render(<Admin />);
            await openBlockedTab();

            const urlInput = await screen.findByPlaceholderText(/example\.com\/malicious/i);
            fireEvent.change(urlInput, { target: { value: 'https://bad.com/page' } });

            const [blockBtn] = screen.getAllByRole('button', { name: /^block$/i });
            fireEvent.click(blockBtn);

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/blocked/links'),
                    expect.objectContaining({ method: 'POST' })
                );
            });
        });

        it('shows the normalized spelling the server stored for a blocked URL, domain and email domain', async () => {
            const baseFetch = global.fetch as unknown as (url: string) => Promise<unknown>;
            const stored: Record<string, Record<string, string>> = {
                '/admin/blocked/links': { url: 'https://bad.com/page' },
                '/admin/blocked/email-domains': { domain: 'xn--bcher-kva.de' },
                '/admin/blocked/domains': { domain: 'xn--bcher-kva.de' },
            };
            global.fetch = vi.fn((url: string, init?: { method?: string }) => {
                const endpoint = Object.keys(stored).find((path) => url.includes(path));
                if (init?.method === 'POST' && endpoint) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({ id: 7, ...stored[endpoint] }),
                    });
                }
                return baseFetch(url);
            }) as any;

            render(<Admin />);
            await openBlockedTab();

            fireEvent.change(await screen.findByPlaceholderText(/example\.com\/malicious/i), {
                target: { value: 'HTTPS://BAD.com:443/page/#top' },
            });
            fireEvent.click(screen.getAllByRole('button', { name: /^block$/i })[0]);
            expect(await screen.findByText('URL blocked: https://bad.com/page')).toBeInTheDocument();

            fireEvent.change(screen.getByPlaceholderText(/malicious-domain/i), {
                target: { value: 'Bücher.de' },
            });
            fireEvent.click(screen.getAllByRole('button', { name: /^block$/i })[1]);
            await confirmDialog();
            expect(await screen.findByText('Domain blocked: xn--bcher-kva.de')).toBeInTheDocument();

            fireEvent.change(screen.getByPlaceholderText(/throwaway-mail/i), {
                target: { value: 'user@bücher.de' },
            });
            fireEvent.click(screen.getAllByRole('button', { name: /^block$/i })[2]);
            await confirmDialog();
            expect(await screen.findByText('Email domain blocked: xn--bcher-kva.de')).toBeInTheDocument();
        });

        it('can add blocked domain', async () => {
            render(<Admin />);
            await openBlockedTab();

            const domainInput = await screen.findByPlaceholderText(/malicious-domain/i);
            fireEvent.change(domainInput, { target: { value: 'evil.com' } });

            expect(domainInput).toHaveValue('evil.com');
        });

        it('confirms before blocking a destination domain', async () => {
            render(<Admin />);
            await openBlockedTab();

            const domainInput = await screen.findByPlaceholderText(/malicious-domain/i);
            fireEvent.change(domainInput, { target: { value: 'evil.com' } });

            const blockBtns = screen.getAllByRole('button', { name: /^block$/i });
            fireEvent.click(blockBtns[1]);

            expect(global.fetch).not.toHaveBeenCalledWith(
                expect.stringContaining('/admin/blocked/domains'),
                expect.objectContaining({ method: 'POST' }),
            );
            expect(await confirmDialog()).toMatch(
                /block evil\.com\?.*all existing and future links to this host stop working/i,
            );
            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/blocked/domains'),
                    expect.objectContaining({ method: 'POST' }),
                );
            });
        });

        it('does not POST when destination-domain block is cancelled', async () => {
            render(<Admin />);
            await openBlockedTab();

            const domainInput = await screen.findByPlaceholderText(/malicious-domain/i);
            fireEvent.change(domainInput, { target: { value: 'evil.com' } });

            const blockBtns = screen.getAllByRole('button', { name: /^block$/i });
            fireEvent.click(blockBtns[1]);
            await cancelDialog();

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalled();
            });
            expect(global.fetch).not.toHaveBeenCalledWith(
                expect.stringContaining('/admin/blocked/domains'),
                expect.objectContaining({ method: 'POST' }),
            );
        });

        it('can add blocked email domain', async () => {
            render(<Admin />);
            await openBlockedTab();

            const domainInput = await screen.findByPlaceholderText(/throwaway-mail/i);
            fireEvent.change(domainInput, { target: { value: 'burner.examplemail' } });

            const blockBtns = screen.getAllByRole('button', { name: /^block$/i });
            fireEvent.click(blockBtns[2]);
            await confirmDialog();

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/blocked/email-domains'),
                    expect.objectContaining({ method: 'POST' })
                );
            });
        });

        it('confirms before blocking an email domain, including the disable and takedown warning', async () => {
            render(<Admin />);
            await openBlockedTab();

            const domainInput = await screen.findByPlaceholderText(/throwaway-mail/i);
            fireEvent.change(domainInput, { target: { value: 'gmail.com' } });

            const blockBtns = screen.getAllByRole('button', { name: /^block$/i });
            fireEvent.click(blockBtns[2]);

            expect(global.fetch).not.toHaveBeenCalledWith(
                expect.stringContaining('/admin/blocked/email-domains'),
                expect.objectContaining({ method: 'POST' }),
            );
            expect(await confirmDialog()).toMatch(
                /block gmail\.com\?.*disables existing matching users.*links and bio pages stop working until they are re-enabled/i,
            );
            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/blocked/email-domains'),
                    expect.objectContaining({ method: 'POST' }),
                );
            });
        });

        it('does not POST when email-domain block is cancelled', async () => {
            render(<Admin />);
            await openBlockedTab();

            const domainInput = await screen.findByPlaceholderText(/throwaway-mail/i);
            fireEvent.change(domainInput, { target: { value: 'gmail.com' } });

            const blockBtns = screen.getAllByRole('button', { name: /^block$/i });
            fireEvent.click(blockBtns[2]);
            await cancelDialog();

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalled();
            });
            expect(global.fetch).not.toHaveBeenCalledWith(
                expect.stringContaining('/admin/blocked/email-domains'),
                expect.objectContaining({ method: 'POST' }),
            );
        });

        it('displays existing blocked URLs', async () => {
            render(<Admin />);
            await openBlockedTab();

            expect(await screen.findByText(/malicious\.com/)).toBeInTheDocument();
        });

        it('prints no affected or disabled count on the rows of the lists', async () => {
            // The list answers carry no counts. A server that still sent a zero
            // must not make the page claim that nothing was hit.
            const served = global.fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                const rows = url.includes('/admin/blocked/domains')
                    ? mockBlockedDomains.map((row) => ({ ...row, affected_links: 0 }))
                    : url.includes('/admin/blocked/email-domains')
                        ? mockBlockedEmailDomains.map((row) => ({ ...row, affected_users: 0 }))
                        : null;
                return rows ? Promise.resolve({ ok: true, json: () => Promise.resolve(rows) }) : served(url, init);
            }) as any;
            render(<Admin />);
            await openBlockedTab();

            expect(await screen.findByText('spam.com')).toBeInTheDocument();
            expect(screen.getByText('throwaway.testmail')).toBeInTheDocument();
            expect(screen.queryByText(/\d+ (links? affected|accounts? disabled)/i)).not.toBeInTheDocument();
        });

        it('says before a domain block that its links can be restored only until they are permanently removed', async () => {
            render(<Admin />);
            await openBlockedTab();

            fireEvent.change(await screen.findByPlaceholderText(/malicious-domain/i), { target: { value: 'evil.com' } });
            fireEvent.click(screen.getAllByRole('button', { name: /^block$/i })[1]);

            expect(await confirmDialog()).toMatch(/permanently removed/i);
        });

        it('says after a domain unblock that the deleted links can be permanently removed', async () => {
            render(<Admin />);
            await openBlockedTab();

            fireEvent.click(await screen.findByRole('button', { name: /unblock spam\.com/i }));

            expect(await screen.findByText(/domain unblocked.*permanently removed/i)).toBeInTheDocument();
        });

        it('can unblock URL', async () => {
            render(<Admin />);
            await openBlockedTab();

            const unblockBtn = await screen.findByRole('button', { name: /unblock https:\/\/malicious\.com\/bad/i });
            fireEvent.click(unblockBtn);

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/blocked/links/1'),
                    expect.objectContaining({ method: 'DELETE' })
                );
            });
        });
    });

    describe('Users Tab', () => {
        const openUsersTab = async () => {
            const usersTab = await screen.findByRole('tab', { name: /^users$/i });
            fireEvent.click(usersTab);
        };

        it('displays users table', async () => {
            render(<Admin />);
            await openUsersTab();

            expect(await screen.findByText('admin@example.com')).toBeInTheDocument();
        });

        it('requests paginated users', async () => {
            render(<Admin />);
            await openUsersTab();

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/admin\/users\?.*page=1/),
                    expect.anything(),
                );
            });
        });

        it('displays per-user link and click counts', async () => {
            render(<Admin />);
            await openUsersTab();

            await screen.findByText('admin@example.com');
            expect(screen.getAllByText('42').length).toBeGreaterThan(0);
        });

        it('shows verification status', async () => {
            render(<Admin />);
            await openUsersTab();

            expect(await screen.findAllByText(/^verified$/i)).not.toHaveLength(0);
            // "Unverified" also appears as a filter option, so expect >= 2.
            expect(screen.getAllByText(/^unverified$/i).length).toBeGreaterThan(1);
        });

        it('shows deleted users', async () => {
            render(<Admin />);
            await openUsersTab();

            expect(await screen.findByText(/^deleted$/i)).toBeInTheDocument();
        });

        it('shows disabled users and enable action', async () => {
            render(<Admin />);
            await openUsersTab();

            expect(await screen.findByText(/^disabled$/i)).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Enable blocked@throwaway.testmail' })).toBeInTheDocument();
            expect(screen.getByText('Email domain blocked')).toBeInTheDocument();
        });

        it('offers verify action for unverified users', async () => {
            render(<Admin />);
            await openUsersTab();

            await screen.findByText('unverified@example.com');
            expect(rowAction('Verify email of unverified@example.com')).toBeInTheDocument();
            fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
            fireEvent.click(screen.getByRole('button', { name: 'More for user@example.com' }));
            expect(screen.queryByRole('menuitem', { name: /verify/i })).not.toBeInTheDocument();
        });

        it('can make user admin', async () => {
            render(<Admin />);
            await openUsersTab();

            await screen.findByText('user@example.com');
            expect(rowAction('Make admin user@example.com')).toBeInTheDocument();
        });

        it('can remove admin status', async () => {
            render(<Admin />);
            await openUsersTab();

            await screen.findByText('admin@example.com');
            expect(rowAction('Remove admin admin@example.com')).toBeInTheDocument();
        });

        it('can delete user', async () => {
            render(<Admin />);
            await openUsersTab();

            await screen.findByText('user@example.com');
            fireEvent.click(rowAction('Delete user user@example.com'));
            await confirmDialog();

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/admin\/users\/2$/),
                    expect.objectContaining({ method: 'DELETE' }),
                );
            });
        });

        it('shows what the server says when a restored account stays disabled', async () => {
            const said = 'User 3 restored but left disabled: the email domain throwaway.testmail is blocked. Enable the user once the block is removed';
            const served = global.fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('/restore')
                ? Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, message: said }) })
                : served(url, init)) as any;
            render(<Admin />);
            await openUsersTab();

            fireEvent.click(await screen.findByRole('button', { name: /restore/i }));

            expect(await screen.findByText(said)).toBeInTheDocument();
        });

        it('can restore deleted user', async () => {
            render(<Admin />);
            await openUsersTab();

            expect(await screen.findByRole('button', { name: /restore/i })).toBeInTheDocument();
        });

        it('shows when a deleted user is permanently removed, and only for deleted users', async () => {
            render(<Admin />);
            await openUsersTab();

            const deadline = new Date('2024-02-04T00:00:00Z').toLocaleDateString();
            const notice = await screen.findByText(`Permanently removed on ${deadline}`);
            expect(notice.closest('li')).toHaveTextContent('deleted@example.com');
            expect(screen.getAllByText(/permanently removed on/i)).toHaveLength(1);
        });

        it('shows no deadline when the purge is disabled', async () => {
            const answerAll = global.fetch as unknown as (url: string) => Promise<unknown>;
            global.fetch = vi.fn((url: string) =>
                url.includes('/admin/users')
                    ? Promise.resolve({
                          ok: true,
                          json: () =>
                              Promise.resolve({ users: [{ ...mockUsers.users[3], purge_at: null }], total: 1, page: 1, per_page: 25 }),
                      })
                    : answerAll(url),
            ) as unknown as typeof fetch;

            render(<Admin />);
            await openUsersTab();

            expect(await screen.findByText('deleted@example.com')).toBeInTheDocument();
            expect(screen.queryByText(/permanently removed on/i)).not.toBeInTheDocument();
        });

        it('can search users', async () => {
            render(<Admin />);
            await openUsersTab();

            const search = await screen.findByPlaceholderText(/search email/i);
            fireEvent.change(search, { target: { value: 'user@' } });

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/admin\/users\?.*search=user%40/),
                    expect.anything(),
                );
            });
        });

        it('returns to page 1 after deleting the only user on the last page', async () => {
            let userCount = 26;
            const pagePayload = (page: number) => {
                const start = (page - 1) * 25;
                const n = Math.max(0, Math.min(25, userCount - start));
                return {
                    users: Array.from({ length: n }, (_, i) => ({
                        ...userDefaults,
                        id: start + i + 1,
                        email: `paged${start + i + 1}@example.com`,
                        is_admin: false,
                        email_verified: true,
                        created_at: '2024-01-01T00:00:00Z',
                        deleted_at: null,
                    })),
                    total: userCount,
                    page,
                    per_page: 25,
                };
            };
            global.fetch = vi.fn((url: string, options?: RequestInit) => {
                const respond = (payload: unknown) => Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/stats')) return respond(mockStats);
                if (url.includes('/admin/activity')) return respond(mockActivity);
                if (url.includes('/admin/users')) {
                    if (options?.method === 'DELETE') {
                        userCount = 25;
                        return respond({ message: 'User deleted' });
                    }
                    const page = Number(new URL(url, 'http://localhost').searchParams.get('page') || '1');
                    return respond(pagePayload(page));
                }
                return respond({});
            }) as any;

            render(<Admin />);
            await openUsersTab();
            expect(await screen.findByText('paged1@example.com')).toBeInTheDocument();

            fireEvent.click(await screen.findByRole('button', { name: /next page/i }));
            expect(await screen.findByText('paged26@example.com')).toBeInTheDocument();

            fireEvent.click(rowAction('Delete user paged26@example.com'));
            await confirmDialog();

            await waitFor(() => {
                expect(screen.getByText('paged1@example.com')).toBeInTheDocument();
            });
            expect(screen.queryByText(/no users match this filter/i)).not.toBeInTheDocument();
        });
    });

    describe('Links Tab', () => {
        const openLinksTab = async () => {
            const linksTab = await screen.findByRole('tab', { name: /^links$/i });
            fireEvent.click(linksTab);
        };

        it('lists links from all users with owner emails', async () => {
            render(<Admin />);
            await openLinksTab();

            expect(await screen.findByText('/abc123')).toBeInTheDocument();
            expect(screen.getByText('user@example.com')).toBeInTheDocument();
        });

        it('shows destination URLs', async () => {
            render(<Admin />);
            await openLinksTab();

            expect(await screen.findByText(/example\.com\/some\/long\/path/)).toBeInTheDocument();
        });

        it('shows link status badges', async () => {
            render(<Admin />);
            await openLinksTab();

            // "Deleted" also appears as a filter option, so expect >= 2.
            expect((await screen.findAllByText(/^active$/i)).length).toBeGreaterThan(0);
            expect(screen.getAllByText(/^deleted$/i).length).toBeGreaterThan(1);
        });

        it('can delete a live link', async () => {
            render(<Admin />);
            await openLinksTab();

            await screen.findByText('/abc123');
            fireEvent.click(rowAction('Delete link abc123'));
            expect(await confirmDialog()).toMatch(/delete link \/abc123\?.*stops redirecting immediately/i);

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/links/10'),
                    expect.objectContaining({ method: 'DELETE' })
                );
            });
        });

        it('says before a link is deleted until when it can be restored', async () => {
            render(<Admin />);
            await openLinksTab();

            await screen.findByText('/abc123');
            fireEvent.click(rowAction('Delete link abc123'));

            expect(await confirmDialog()).toMatch(/restore it until it is permanently removed/i);
        });

        it('says before a domain is blocked from a link that the links can be permanently removed', async () => {
            render(<Admin />);
            await openLinksTab();

            await screen.findByText('/abc123');
            fireEvent.click(rowAction('Block domain of abc123'));

            expect(await confirmDialog()).toMatch(/permanently removed/i);
        });

        it('says before a bulk delete until when the links can be restored', async () => {
            render(<Admin />);
            await openLinksTab();

            fireEvent.click(await screen.findByRole('checkbox', { name: 'Select link abc123' }));
            fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }));

            expect(await confirmDialog()).toMatch(/until they are permanently removed/i);
        });

        it('can restore a deleted link', async () => {
            render(<Admin />);
            await openLinksTab();

            const restoreBtn = await screen.findByRole('button', { name: /restore/i });
            fireEvent.click(restoreBtn);

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/links/11/restore'),
                    expect.objectContaining({ method: 'POST' })
                );
            });
        });

        it('can search links', async () => {
            render(<Admin />);
            await openLinksTab();

            const search = await screen.findByPlaceholderText(/search code/i);
            fireEvent.change(search, { target: { value: 'abc' } });

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/admin\/links\?.*search=abc/),
                    expect.anything(),
                );
            });
        });

        it('surfaces the suspicious flag and reason on malicious links', async () => {
            render(<Admin />);
            await openLinksTab();

            expect(await screen.findByText(/dangerous file type \(\.hta\), raw IP host/i)).toBeInTheDocument();
        });

        it('the suspicious-only toggle sets the query param', async () => {
            render(<Admin />);
            await openLinksTab();

            const toggle = await screen.findByRole('button', { name: /suspicious only/i });
            fireEvent.click(toggle);

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/admin\/links\?.*suspicious=true/),
                    expect.anything(),
                );
            });
        });

        it('block domain action calls the block-domain endpoint', async () => {
            render(<Admin />);
            await openLinksTab();

            await screen.findByText('/abc123');
            fireEvent.click(rowAction('Block domain of abc123'));
            expect(await confirmDialog()).toMatch(
                /block example\.com and delete \/abc123\?.*all existing and future links to this host stop working/i,
            );

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/admin\/links\/\d+\/block-domain/),
                    expect.objectContaining({ method: 'POST' }),
                );
            });
        });

        it('select-all then bulk delete calls the bulk endpoint', async () => {
            render(<Admin />);
            await openLinksTab();

            const selectAll = await screen.findByRole('checkbox', { name: /select all links/i });
            fireEvent.click(selectAll);

            const bulkDelete = await screen.findByRole('button', { name: /delete selected/i });
            fireEvent.click(bulkDelete);
            await confirmDialog();

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/links/bulk/delete'),
                    expect.objectContaining({ method: 'POST' }),
                );
            });
        });

        it('returns to page 1 after deleting the only link on the last page', async () => {
            let linkCount = 26;
            const pagePayload = (page: number) => {
                const start = (page - 1) * 25;
                const n = Math.max(0, Math.min(25, linkCount - start));
                return {
                    links: Array.from({ length: n }, (_, i) => ({
                        ...mockLinks.links[0],
                        id: start + i + 1,
                        code: `p${start + i + 1}`,
                        original_url: `https://example.com/${start + i + 1}`,
                        suspicious: false,
                        suspicion_reason: null,
                    })),
                    total: linkCount,
                    page,
                    per_page: 25,
                };
            };
            global.fetch = vi.fn((url: string, options?: RequestInit) => {
                const respond = (payload: unknown) => Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/stats')) return respond(mockStats);
                if (url.includes('/admin/activity')) return respond(mockActivity);
                if (url.includes('/admin/links')) {
                    if (options?.method === 'DELETE') {
                        linkCount = 25;
                        return respond({ message: 'Link deleted' });
                    }
                    const page = Number(new URL(url, 'http://localhost').searchParams.get('page') || '1');
                    return respond(pagePayload(page));
                }
                return respond({});
            }) as any;

            render(<Admin />);
            await openLinksTab();
            expect(await screen.findByText('/p1')).toBeInTheDocument();

            fireEvent.click(await screen.findByRole('button', { name: /next page/i }));
            expect(await screen.findByText('/p26')).toBeInTheDocument();

            fireEvent.click(rowAction('Delete link p26'));
            await confirmDialog();

            await waitFor(() => {
                expect(screen.getByText('/p1')).toBeInTheDocument();
            });
            expect(screen.queryByText(/no links match this filter/i)).not.toBeInTheDocument();
        });
    });

    describe('Organizations Tab', () => {
        it('lists organizations with owner and counts', async () => {
            render(<Admin />);

            const orgsTab = await screen.findByRole('tab', { name: /organizations/i });
            fireEvent.click(orgsTab);

            expect(await screen.findByText('Acme Team')).toBeInTheDocument();
            expect(screen.getByText('acme-team')).toBeInTheDocument();
            expect(screen.getByText('user@example.com')).toBeInTheDocument();
        });

        it('returns to page 1 when the last page is empty after the total shrinks', async () => {
            const pagePayload = (page: number) => {
                if (page > 1) {
                    return { orgs: [], total: 25, page, per_page: 25 };
                }
                return {
                    orgs: Array.from({ length: 25 }, (_, i) => ({
                        ...mockOrgs.orgs[0],
                        id: i + 1,
                        name: `Org ${i + 1}`,
                        slug: `org-${i + 1}`,
                    })),
                    total: 26,
                    page: 1,
                    per_page: 25,
                };
            };
            global.fetch = vi.fn((url: string) => {
                const respond = (payload: unknown) => Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/stats')) return respond(mockStats);
                if (url.includes('/admin/activity')) return respond(mockActivity);
                if (url.includes('/admin/orgs')) {
                    const page = Number(new URL(url, 'http://localhost').searchParams.get('page') || '1');
                    return respond(pagePayload(page));
                }
                return respond({});
            }) as any;

            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /organizations/i }));
            expect(await screen.findByText('Org 1')).toBeInTheDocument();

            fireEvent.click(await screen.findByRole('button', { name: /next page/i }));

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringMatching(/\/admin\/orgs\?.*page=2/),
                    expect.anything(),
                );
            });
            await waitFor(() => {
                expect(screen.getByText('Org 1')).toBeInTheDocument();
                expect(screen.queryByText(/no organizations found/i)).not.toBeInTheDocument();
            });
        });
    });

    describe('Stale list responses', () => {
        const respond = (payload: unknown) => Promise.resolve({
            ok: true,
            json: () => Promise.resolve(payload),
        });

        const queryPage = (url: string) => new URL(url, 'http://localhost').searchParams.get('page');

        const mockListFetch = (handlers: {
            users?: (page: string | null) => Promise<unknown> | unknown;
            links?: (page: string | null) => Promise<unknown> | unknown;
            orgs?: (page: string | null) => Promise<unknown> | unknown;
        }) => {
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/admin/stats')) return respond(mockStats);
                if (url.includes('/admin/activity')) return respond(mockActivity);
                if (url.includes('/admin/users') && handlers.users) {
                    const result = handlers.users(queryPage(url));
                    return result instanceof Promise ? result : respond(result);
                }
                if (url.includes('/admin/links') && handlers.links) {
                    const result = handlers.links(queryPage(url));
                    return result instanceof Promise ? result : respond(result);
                }
                if (url.includes('/admin/orgs') && handlers.orgs) {
                    const result = handlers.orgs(queryPage(url));
                    return result instanceof Promise ? result : respond(result);
                }
                return respond({});
            }) as any;
        };

        it('keeps the latest users page when an earlier request finishes last', async () => {
            let resolvePage2: (value: unknown) => void = () => {};
            const page2 = new Promise((r) => { resolvePage2 = r; });

            mockListFetch({
                users: (page) => {
                    if (page === '2') return page2;
                    if (page === '3') {
                        return {
                            users: [{
                                ...userDefaults,
                                id: 3,
                                email: 'carol@example.com',
                                is_admin: false,
                                email_verified: true,
                                created_at: '2024-01-01T00:00:00Z',
                                deleted_at: null,
                            }],
                            total: 75,
                            page: 3,
                            per_page: 25,
                        };
                    }
                    return {
                        users: [{
                            ...userDefaults,
                            id: 1,
                            email: 'alice@example.com',
                            is_admin: false,
                            email_verified: true,
                            created_at: '2024-01-01T00:00:00Z',
                            deleted_at: null,
                        }],
                        total: 75,
                        page: 1,
                        per_page: 25,
                    };
                },
            });

            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^users$/i }));
            expect(await screen.findByText('alice@example.com')).toBeInTheDocument();

            fireEvent.click(screen.getByRole('button', { name: /next page/i }));
            expect(await screen.findByText(/page 2 of/i)).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: /next page/i }));
            expect(await screen.findByText('carol@example.com')).toBeInTheDocument();
            expect(screen.getByText(/page 3 of/i)).toBeInTheDocument();

            resolvePage2({
                ok: true,
                json: () => Promise.resolve({
                    users: [{
                        ...userDefaults,
                        id: 2,
                        email: 'bob@example.com',
                        is_admin: false,
                        email_verified: true,
                        created_at: '2024-01-01T00:00:00Z',
                        deleted_at: null,
                    }],
                    total: 75,
                    page: 2,
                    per_page: 25,
                }),
            });
            await wait(50);

            expect(screen.getByText('carol@example.com')).toBeInTheDocument();
            expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument();
            expect(screen.getByText(/page 3 of/i)).toBeInTheDocument();
        });

        it('keeps the latest links page when an earlier request finishes last', async () => {
            let resolvePage2: (value: unknown) => void = () => {};
            const page2 = new Promise((r) => { resolvePage2 = r; });

            const linkRow = (id: number, code: string) => ({
                id,
                code,
                original_url: `https://example.com/${code}`,
                title: null,
                user_id: 2,
                user_email: 'user@example.com',
                org_id: null,
                folder_id: null,
                click_count: 1,
                max_clicks: null,
                created_at: '2024-02-01T00:00:00Z',
                starts_at: null,
                expires_at: null,
                deleted_at: null,
                burned_at: null,
                is_pinned: false,
                burn_after_reading: false,
                safe_link_interstitial: false,
                bio_visible: false,
                has_password: false,
                is_active: true,
                inactive_reason: null,
                suspicious: false,
                suspicion_reason: null,
            });

            mockListFetch({
                links: (page) => {
                    if (page === '2') return page2;
                    if (page === '3') {
                        return { links: [linkRow(3, 'carol3')], total: 75, page: 3, per_page: 25 };
                    }
                    return { links: [linkRow(1, 'alice1')], total: 75, page: 1, per_page: 25 };
                },
            });

            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^links$/i }));
            expect(await screen.findByText('/alice1')).toBeInTheDocument();

            fireEvent.click(screen.getByRole('button', { name: /next page/i }));
            expect(await screen.findByText(/page 2 of/i)).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: /next page/i }));
            expect(await screen.findByText('/carol3')).toBeInTheDocument();

            resolvePage2({
                ok: true,
                json: () => Promise.resolve({
                    links: [linkRow(2, 'bob99')],
                    total: 75,
                    page: 2,
                    per_page: 25,
                }),
            });
            await wait(50);

            expect(screen.getByText('/carol3')).toBeInTheDocument();
            expect(screen.queryByText('/bob99')).not.toBeInTheDocument();
            expect(screen.getByText(/page 3 of/i)).toBeInTheDocument();
        });

        it('keeps the latest orgs page when an earlier request finishes last', async () => {
            let resolvePage2: (value: unknown) => void = () => {};
            const page2 = new Promise((r) => { resolvePage2 = r; });

            const orgRow = (id: number, name: string, slug: string) => ({
                id,
                name,
                slug,
                owner_id: 2,
                owner_email: 'user@example.com',
                member_count: 1,
                links_count: 1,
                created_at: '2024-01-10T00:00:00Z',
            });

            mockListFetch({
                orgs: (page) => {
                    if (page === '2') return page2;
                    if (page === '3') {
                        return { orgs: [orgRow(3, 'Carol Org', 'carol-org')], total: 75, page: 3, per_page: 25 };
                    }
                    return { orgs: [orgRow(1, 'Alice Org', 'alice-org')], total: 75, page: 1, per_page: 25 };
                },
            });

            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /organizations/i }));
            expect(await screen.findByText('Alice Org')).toBeInTheDocument();

            fireEvent.click(screen.getByRole('button', { name: /next page/i }));
            expect(await screen.findByText(/page 2 of/i)).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: /next page/i }));
            expect(await screen.findByText('Carol Org')).toBeInTheDocument();

            resolvePage2({
                ok: true,
                json: () => Promise.resolve({
                    orgs: [orgRow(2, 'Bob Org', 'bob-org')],
                    total: 75,
                    page: 2,
                    per_page: 25,
                }),
            });
            await wait(50);

            expect(screen.getByText('Carol Org')).toBeInTheDocument();
            expect(screen.queryByText('Bob Org')).not.toBeInTheDocument();
            expect(screen.getByText(/page 3 of/i)).toBeInTheDocument();
        });
    });

    describe('Count labels', () => {
        // Same routing as the beforeEach fetch mock, with single-item payloads swapped in.
        const mockAdminFetch = (overrides: { stats?: object; users?: object; links?: object }) => {
            global.fetch = vi.fn((url: string) => {
                const respond = (payload: unknown) => Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/stats')) return respond(overrides.stats ?? mockStats);
                if (url.includes('/admin/activity')) return respond(mockActivity);
                if (url.includes('/admin/blocked/')) return respond([]);
                if (url.includes('/admin/users')) return respond(overrides.users ?? mockUsers);
                if (url.includes('/admin/links')) return respond(overrides.links ?? mockLinks);
                if (url.includes('/admin/orgs')) return respond(mockOrgs);
                return respond({});
            }) as any;
        };

        it('says "1 admin" when there is a single admin', async () => {
            mockAdminFetch({ stats: { ...mockStats, admin_users: 1 } });
            render(<Admin />);

            expect(await screen.findByText('100 verified · 1 admin')).toBeInTheDocument();
        });

        it('counts a single user and a single API key in the singular', async () => {
            mockAdminFetch({ users: { ...mockUsers, users: [mockUsers.users[0]], total: 1 } });
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^users$/i }));

            expect(await screen.findByText('1 user')).toBeInTheDocument();
            expect(screen.getByText('1 API key · 0 passkeys')).toBeInTheDocument();
        });

        it('counts a single link in the singular in the total and the bulk actions', async () => {
            mockAdminFetch({ links: { ...mockLinks, links: [mockLinks.links[0]], total: 1 } });
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^links$/i }));

            expect(await screen.findByText('1 link')).toBeInTheDocument();

            fireEvent.click(screen.getByRole('checkbox', { name: /select all links/i }));
            fireEvent.click(screen.getByRole('button', { name: /restore selected/i }));
            expect(await screen.findByText('Restored 1 link')).toBeInTheDocument();

            fireEvent.click(await screen.findByRole('checkbox', { name: /select all links/i }));
            fireEvent.click(await screen.findByRole('button', { name: /delete selected/i }));
            expect(await confirmDialog()).toMatch(/^Delete 1 selected link\?They stop redirecting immediately\./);
            expect(await screen.findByText('Deleted 1 link')).toBeInTheDocument();
        });

        it('says "1 organization" for a single organization', async () => {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /organizations/i }));

            expect(await screen.findByText('1 organization')).toBeInTheDocument();
        });
    });

    describe('Reports', () => {
        const sampleReport = {
            id: 9,
            code: 'abc123',
            reason: 'phishing',
            details: 'looks like a bank',
            reporter_email: 'bob@example.com',
            status: 'open',
            created_at: '2026-10-16T12:00:00Z',
            resolved_at: null,
            resolved_by: null,
            link_id: 4,
            link_status: 'active',
            destination_url: 'https://www.iana.org/help/example-domains',
            current_destination_url: 'https://www.iana.org/help/example-domains',
            owner_email: 'owner@users.opn.onl',
        };

        beforeEach(() => {
            const routed = global.fetch as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                const respond = (payload: unknown) => Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/reports') && init?.method === 'POST') {
                    return respond({ success: true });
                }
                if (url.includes('/admin/reports')) {
                    const status = new URL(url, 'http://localhost').searchParams.get('status');
                    if (status === 'open') {
                        return respond({ reports: [sampleReport], total: 1, page: 1, per_page: 25 });
                    }
                    return respond({ reports: [], total: 0, page: 1, per_page: 25 });
                }
                return routed(url, init);
            }) as any;
        });

        async function openReports() {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: 'Reports, 2 open' }));
            expect(await screen.findByText('abc123')).toBeInTheDocument();
        }

        it('lists the open queue with the link and a count badge', async () => {
            await openReports();

            expect(screen.getByText('phishing')).toBeInTheDocument();
            expect(screen.getByText('looks like a bank')).toBeInTheDocument();
            expect(screen.getByText('bob@example.com')).toBeInTheDocument();
            expect(screen.getByText('Link is active')).toBeInTheDocument();
            expect(screen.getByText('https://www.iana.org/help/example-domains')).toBeInTheDocument();
            expect(screen.getByText('owner@users.opn.onl')).toBeInTheDocument();
            expect(screen.getByText(new Date('2026-10-16T12:00:00Z').toLocaleDateString())).toBeInTheDocument();
            expect(screen.getByText('1 report')).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'Open it: https://www.iana.org/help/example-domains' })).toHaveAttribute(
                'rel',
                'noopener noreferrer nofollow',
            );
            expect(screen.queryByText(/^Now/)).not.toBeInTheDocument();
        });

        it('shows the live destination when the owner changed it after the report', async () => {
            const routed = global.fetch as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                const respond = (payload: unknown) => Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/reports') && init?.method !== 'POST') {
                    return respond({
                        reports: [{
                            ...sampleReport,
                            current_destination_url: 'https://iana.org/moved-after-the-report',
                        }],
                        total: 1,
                        page: 1,
                        per_page: 25,
                    });
                }
                return routed(url, init);
            }) as any;

            await openReports();

            expect(screen.getByText(/^Now/)).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'Open it: https://iana.org/moved-after-the-report' })).toHaveAttribute(
                'rel',
                'noopener noreferrer nofollow',
            );
        });

        it('resolves a report', async () => {
            await openReports();
            fireEvent.click(screen.getByRole('button', { name: 'Resolve abc123' }));

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    'http://localhost:3000/admin/reports/9/resolve',
                    expect.objectContaining({
                        method: 'POST',
                        body: JSON.stringify({ status: 'resolved' }),
                    }),
                );
            });
            expect(await screen.findByText('Report resolved')).toBeInTheDocument();
        });

        it('dismisses a report', async () => {
            await openReports();
            fireEvent.click(screen.getByRole('button', { name: 'Dismiss abc123' }));

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    'http://localhost:3000/admin/reports/9/resolve',
                    expect.objectContaining({
                        method: 'POST',
                        body: JSON.stringify({ status: 'dismissed' }),
                    }),
                );
            });
            expect(await screen.findByText('Report dismissed')).toBeInTheDocument();
        });

        it('blocks the destination and resolves after confirmation', async () => {
            await openReports();
            fireEvent.click(screen.getByRole('button', { name: 'Block and resolve abc123' }));

            expect(global.fetch).not.toHaveBeenCalledWith(
                expect.stringContaining('/admin/reports/9/resolve'),
                expect.anything(),
            );
            expect(await confirmDialog()).toContain(
                "Block this link's destinations and resolve the report?The reported URL, the current fallback, and each routing rule are blocked, so the short link stops redirecting.",
            );
            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    'http://localhost:3000/admin/reports/9/resolve',
                    expect.objectContaining({
                        method: 'POST',
                        body: JSON.stringify({ status: 'resolved', block_link: true }),
                    }),
                );
            });
            expect(await screen.findByText('Report resolved')).toBeInTheDocument();
        });

        it('does not block when the confirmation is cancelled', async () => {
            await openReports();
            fireEvent.click(screen.getByRole('button', { name: 'Block and resolve abc123' }));
            await cancelDialog();

            expect(global.fetch).not.toHaveBeenCalledWith(
                expect.stringContaining('/admin/reports/9/resolve'),
                expect.anything(),
            );
        });

        it('loads the queue for the status filter', async () => {
            await openReports();
            fireEvent.change(screen.getByRole('combobox', { name: 'Report status' }), {
                target: { value: 'resolved' },
            });

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/reports?status=resolved'),
                    expect.anything(),
                );
            });
            expect(await screen.findByText('No resolved reports')).toBeInTheDocument();
        });

        it('keeps the newer queue when an earlier load finishes last', async () => {
            let releaseOpen: (value: unknown) => void = () => {};
            const openHung = new Promise((resolve) => { releaseOpen = resolve; });
            const routed = global.fetch as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                const respond = (payload: unknown) => Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/reports') && init?.method !== 'POST') {
                    const status = new URL(url, 'http://localhost').searchParams.get('status');
                    if (status === 'open') return openHung;
                    return respond({ reports: [], total: 0, page: 1, per_page: 25 });
                }
                return routed(url, init);
            }) as any;

            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: 'Reports, 2 open' }));
            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/reports?status=open'),
                    expect.anything(),
                );
            });

            fireEvent.change(screen.getByRole('combobox', { name: 'Report status' }), {
                target: { value: 'resolved' },
            });
            expect(await screen.findByText('No resolved reports')).toBeInTheDocument();

            releaseOpen({
                ok: true,
                status: 200,
                json: () => Promise.resolve({
                    reports: [sampleReport],
                    total: 1,
                    page: 1,
                    per_page: 25,
                }),
            });
            await wait(50);

            expect(screen.queryByText('abc123')).not.toBeInTheDocument();
            expect(screen.getByText('No resolved reports')).toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: 'Report status' })).toHaveValue('resolved');
        });

        it('ignores a failure from a reports load that is no longer current', async () => {
            let rejectOpen: (error: unknown) => void = () => {};
            const openHung = new Promise((_resolve, reject) => { rejectOpen = reject; });
            const routed = global.fetch as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                const respond = (payload: unknown) => Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve(payload),
                });
                if (url.includes('/admin/reports') && init?.method !== 'POST') {
                    const status = new URL(url, 'http://localhost').searchParams.get('status');
                    if (status === 'open') return openHung;
                    return respond({
                        reports: [{ ...sampleReport, id: 10, code: 'closed1', status: 'resolved' }],
                        total: 1,
                        page: 1,
                        per_page: 25,
                    });
                }
                return routed(url, init);
            }) as any;

            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: 'Reports, 2 open' }));
            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/admin/reports?status=open'),
                    expect.anything(),
                );
            });

            fireEvent.change(screen.getByRole('combobox', { name: 'Report status' }), {
                target: { value: 'resolved' },
            });
            expect(await screen.findByText('closed1')).toBeInTheDocument();

            rejectOpen(new Error('stale'));
            await wait(50);

            expect(screen.queryByText('Failed to load reports')).not.toBeInTheDocument();
            expect(screen.getByText('closed1')).toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: 'Report status' })).toHaveValue('resolved');
        });

        it('shows an error when the current reports load fails', async () => {
            const routed = global.fetch as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (url.includes('/admin/reports') && init?.method !== 'POST') {
                    return Promise.resolve({
                        ok: false,
                        status: 500,
                        json: () => Promise.resolve({ error: 'nope' }),
                    });
                }
                return routed(url, init);
            }) as any;

            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: 'Reports, 2 open' }));

            expect(await screen.findByText('Failed to load reports')).toBeInTheDocument();
        });

        it('sends one action when resolve, dismiss and block are clicked together', async () => {
            let release: () => void = () => {};
            const gate = new Promise<void>((resolve) => { release = resolve; });
            const posts: string[] = [];
            const routed = global.fetch as (url: string, init?: RequestInit) => Promise<unknown>;
            global.fetch = vi.fn((url: string, init?: RequestInit) => {
                if (url.includes('/admin/reports/') && init?.method === 'POST') {
                    posts.push(String(init.body));
                    return gate.then(() => ({
                        ok: true,
                        status: 200,
                        json: () => Promise.resolve({ success: true, message: 'Report resolved' }),
                    }));
                }
                return routed(url, init);
            }) as any;

            await openReports();
            fireEvent.click(screen.getByRole('button', { name: 'Resolve abc123' }));
            fireEvent.click(screen.getByRole('button', { name: 'Resolve abc123' }));
            fireEvent.click(screen.getByRole('button', { name: 'Dismiss abc123' }));
            fireEvent.click(screen.getByRole('button', { name: 'Block and resolve abc123' }));
            // No question is asked while another answer is on its way.
            expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
            expect(posts).toEqual([JSON.stringify({ status: 'resolved' })]);

            release();
            expect(await screen.findByText('Report resolved')).toBeInTheDocument();
            await act(async () => { await wait(20); });

            fireEvent.click(screen.getByRole('button', { name: 'Dismiss abc123' }));
            await waitFor(() => {
                expect(posts).toEqual([
                    JSON.stringify({ status: 'resolved' }),
                    JSON.stringify({ status: 'dismissed' }),
                ]);
            });
        });
    });

    describe('Address, tabs and confirmations', () => {
        type Fetch = (url: string, init?: RequestInit) => Promise<unknown>;
        const answer = (payload: unknown, status = 200) => Promise.resolve({
            ok: status >= 200 && status < 300,
            status,
            json: () => Promise.resolve(payload),
        });
        /** Answer some requests here and leave the rest to the default mock. */
        const intercept = (pick: (url: string, init?: RequestInit) => Promise<unknown> | undefined) => {
            const base = global.fetch as unknown as Fetch;
            global.fetch = vi.fn((url: string, init?: RequestInit) => pick(url, init) ?? base(url, init)) as any;
        };
        const requested = (pattern: RegExp, method?: string) =>
            vi.mocked(global.fetch).mock.calls.some(([url, init]) =>
                pattern.test(String(url)) && (!method || (init as RequestInit | undefined)?.method === method));

        it('keeps the open tab in the address', async () => {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^users$/i }));

            expect(window.location.search).toBe('?tab=users');
            expect(screen.getByRole('tab', { name: /^users$/i })).toHaveAttribute('aria-selected', 'true');
            expect(screen.getByRole('tab', { name: /^overview$/i })).toHaveAttribute('aria-selected', 'false');
            expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'admin-tab-users');

            fireEvent.click(screen.getByRole('tab', { name: /^overview$/i }));
            expect(window.location.search).toBe('');
        });

        it('opens the tab, filters, search and page that the address names', async () => {
            render(<Admin />, { route: '/admin?tab=links&status=deleted&sort=clicks_desc&suspicious=1&user=2&q=abc&page=2' });

            await waitFor(() => {
                expect(requested(/\/admin\/links\?page=2&per_page=25&search=abc&status=deleted&suspicious=true&user_id=2&sort=clicks$/)).toBe(true);
            });
            expect(screen.getByRole('tab', { name: /^links$/i })).toHaveAttribute('aria-selected', 'true');
            expect(await screen.findByRole('searchbox', { name: 'Search links' })).toHaveValue('abc');
            expect(screen.getByRole('combobox', { name: 'Filter links' })).toHaveValue('deleted');
            expect(screen.getByRole('combobox', { name: 'Sort links' })).toHaveValue('clicks_desc');
            expect(screen.getByRole('button', { name: /suspicious only/i })).toHaveAttribute('aria-pressed', 'true');
        });

        /** 75 users without a filter, one admin: pages only exist unfiltered. */
        const manyUsers = () => intercept((url) => {
            if (!url.includes('/admin/users')) return undefined;
            const filtered = url.includes('status=');
            return answer({ users: [mockUsers.users[0]], total: filtered ? 1 : 75, page: 1, per_page: 25 });
        });

        it('writes a filter into the address and starts again at the first page', async () => {
            manyUsers();
            render(<Admin />, { route: '/admin?tab=users&page=3' });
            expect(await screen.findByText('Page 3 of 3')).toBeInTheDocument();

            fireEvent.change(screen.getByRole('combobox', { name: 'Filter users' }), { target: { value: 'disabled' } });

            expect(window.location.search).toBe('?tab=users&status=disabled');
            await waitFor(() => expect(requested(/\/admin\/users\?page=1&per_page=25&status=disabled$/)).toBe(true));
        });

        it('goes back to the page that was open before a filter', async () => {
            manyUsers();
            render(<Admin />, { route: '/admin?tab=users&page=3' });
            expect(await screen.findByText('Page 3 of 3')).toBeInTheDocument();
            fireEvent.change(screen.getByRole('combobox', { name: 'Filter users' }), { target: { value: 'admins' } });
            expect(await screen.findByText('1 user')).toBeInTheDocument();

            await act(async () => {
                window.history.back();
                await wait(50);
            });

            expect(window.location.search).toBe('?tab=users&page=3');
            expect(await screen.findByText('Page 3 of 3')).toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: 'Filter users' })).toHaveValue('all');
        });

        it('keeps a search that Back brings into the address again', async () => {
            render(<Admin />, { route: '/admin?tab=links' });
            const box = await screen.findByRole('searchbox', { name: 'Search links' });
            fireEvent.change(box, { target: { value: 'abc' } });
            // The address changes just before the page is drawn again; the request follows the drawing.
            await waitFor(() => expect(requested(/\/admin\/links\?.*search=abc/)).toBe(true));
            await act(async () => {
                window.history.pushState({}, '', '/admin?tab=links&user=2');
                window.dispatchEvent(new PopStateEvent('popstate'));
                await wait(50);
            });
            expect(box).toHaveValue('');

            await act(async () => {
                window.history.back();
                await wait(400);
            });

            expect(box).toHaveValue('abc');
            expect(window.location.search).toContain('q=abc');
        });

        it('says that a list did not load, without a count, and offers it again', async () => {
            let broken = true;
            intercept((url) => (broken && url.includes('/admin/users') ? answer({}, 500) : undefined));
            render(<Admin />, { route: '/admin?tab=users' });
            expect(await screen.findByText('This list did not load.')).toBeInTheDocument();
            expect(screen.getByRole('heading', { name: 'Users' })).toBeInTheDocument();
            expect(screen.queryByText('0 users')).not.toBeInTheDocument();
            expect(screen.queryByText('Loading…')).not.toBeInTheDocument();

            broken = false;
            fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
            expect(await screen.findByRole('heading', { name: /^\d+ users?$/ })).toBeInTheDocument();
        });

        it('moves between the tabs with the arrow keys', async () => {
            render(<Admin />);
            const overview = await screen.findByRole('tab', { name: /^overview$/i });
            overview.focus();

            fireEvent.keyDown(overview, { key: 'ArrowRight' });

            const reports = screen.getByRole('tab', { name: 'Reports, 2 open' });
            expect(reports).toHaveAttribute('aria-selected', 'true');
            expect(reports).toHaveFocus();
            expect(overview).toHaveAttribute('tabindex', '-1');

            fireEvent.keyDown(reports, { key: 'ArrowLeft' });
            expect(overview).toHaveAttribute('aria-selected', 'true');
        });

        it('leads the overview with the open reports, as a link to them', async () => {
            render(<Admin />);

            const sentence = await screen.findByRole('link', { name: '2 reports wait for a decision' });
            const attention = screen.getByRole('heading', { name: 'Needs attention' });
            const numbers = screen.getByRole('heading', { name: 'Numbers' });
            expect(attention.compareDocumentPosition(numbers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

            fireEvent.click(sentence);
            expect(window.location.search).toBe('?tab=reports');
        });

        const backupNameFor = (at: Date) =>
            `backup_auto_${at.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_')}.sql.gz`;
        const withBackups = (newest: Date, stats = mockStats) => intercept((url, init) => {
            if (url.includes('/admin/stats')) return answer(stats);
            if (url.endsWith('/admin/backup') && init?.method !== 'POST') {
                return answer({ backups: [backupNameFor(newest)], automatic: [backupNameFor(newest)], schedule: { interval_hours: 24, keep: 7 } });
            }
            return undefined;
        });

        it('says that the newest backup is late when it is older than two intervals', async () => {
            withBackups(new Date(Date.now() - 5 * 24 * 3_600_000));
            render(<Admin />);

            expect(await screen.findByText('The newest backup is 5 days old, though one is due every 24 h.')).toBeInTheDocument();
        });

        it('says nothing needs attention with no reports, no suspicious links and a backup in time', async () => {
            const taken = new Date(Date.now() - 30 * 3_600_000);
            withBackups(taken, { ...mockStats, open_reports: 0, suspicious_links_count: 0 });
            render(<Admin />);

            await screen.findByText(backupNameFor(taken));
            expect(screen.getByText('Nothing at the moment.')).toBeInTheDocument();
            expect(screen.queryByText(/newest backup is/i)).not.toBeInTheDocument();
        });

        it('says what deleting a user cannot undo, and deletes nothing when cancelled', async () => {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^users$/i }));
            await screen.findByText('user@example.com');

            fireEvent.click(rowAction('Delete user user@example.com'));
            const dialog = await screen.findByRole('alertdialog', { name: 'Delete user@example.com?' });
            expect(dialog).toHaveTextContent(/API keys and passkeys are removed for good/);
            expect(dialog).toHaveTextContent(/Restoring the account does not bring these back/);
            expect(dialog).toHaveTextContent(/links stop working until restored/);
            await cancelDialog();

            await wait(20);
            expect(requested(/\/admin\/users\/2$/, 'DELETE')).toBe(false);
        });

        it('asks before making a user an admin', async () => {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^users$/i }));
            await screen.findByText('user@example.com');

            fireEvent.click(rowAction('Make admin user@example.com'));
            await wait(20);
            expect(requested(/\/admin\/users\/2\/make-admin$/, 'POST')).toBe(false);
            expect(await confirmDialog()).toMatch(/Make user@example\.com an admin\?.*delete or restore any user and link.*signed out once/);

            await waitFor(() => expect(requested(/\/admin\/users\/2\/make-admin$/, 'POST')).toBe(true));
        });

        it('closes a confirmation with Escape and gives the focus back to the row', async () => {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^links$/i }));
            await screen.findByText('/abc123');

            fireEvent.click(rowAction('Delete link abc123'));
            expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
            fireEvent.keyDown(document, { key: 'Escape' });

            expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'More for abc123' })).toHaveFocus();
            expect(requested(/\/admin\/links\/10$/, 'DELETE')).toBe(false);
        });

        it('says so when a list cannot be loaded, instead of showing it as empty', async () => {
            intercept((url) => (url.includes('/admin/users') ? answer({ error: 'Database error' }, 500) : undefined));
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^users$/i }));

            expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load users');
            expect(screen.queryByText(/no users match this filter/i)).not.toBeInTheDocument();
        });

        it('shows the reason of a refused action when the server calls it "error"', async () => {
            intercept((url, init) => (init?.method === 'DELETE' ? answer({ error: 'Too many requests' }, 429) : undefined));
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^links$/i }));
            await screen.findByText('/abc123');
            fireEvent.click(rowAction('Delete link abc123'));
            await confirmDialog();

            expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests');
        });

        it('reports how many links the server deleted, not how many were ticked', async () => {
            intercept((url, init) => (init?.method === 'POST' && url.includes('/admin/links/bulk/delete')
                ? answer({ success: true, affected: 2, message: 'Deleted 2 link(s)' })
                : undefined));
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^links$/i }));
            fireEvent.click(await screen.findByRole('checkbox', { name: /select all links/i }));
            expect(screen.getByText('3 selected')).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: /delete selected/i }));
            await confirmDialog();

            expect(await screen.findByText('Deleted 2 links')).toBeInTheDocument();
        });

        it('says after unblocking a domain that the deleted links stay deleted', async () => {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^blocked$/i }));
            fireEvent.click(await screen.findByRole('button', { name: 'Unblock spam.com' }));

            expect(await screen.findByText(/Domain unblocked\. Links deleted by the block stay deleted/)).toBeInTheDocument();
            expect(requested(/\/admin\/blocked\/domains\/1$/, 'DELETE')).toBe(true);
        });

        it('names both fields of each block form', async () => {
            render(<Admin />);
            fireEvent.click(await screen.findByRole('tab', { name: /^blocked$/i }));

            expect(await screen.findByRole('textbox', { name: 'Address' })).toHaveAttribute('placeholder', 'https://example.com/malicious');
            expect(screen.getByRole('textbox', { name: 'Domain' })).toBeInTheDocument();
            expect(screen.getByRole('textbox', { name: 'Email domain' })).toBeInTheDocument();
            expect(screen.getAllByRole('textbox', { name: 'Reason (optional)' })).toHaveLength(3);
        });
    });
});
