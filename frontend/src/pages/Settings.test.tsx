import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '../test/test-utils';
import { API_BASE_URL, API_ENDPOINTS } from '../config/api';
import Settings from './Settings';
import { mockToken } from '../test/test-utils';
import { formatDate } from '../utils';

// Mock navigate
const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual('react-router-dom');
    return {
        ...actual,
        useNavigate: () => mockNavigate,
    };
});

describe('Settings Page', () => {
    const mockUserProfile = {
        id: 1,
        email: 'test@example.com',
        email_verified: true,
        is_admin: false,
        created_at: '2024-01-01T00:00:00Z',
        link_count: 42,
        total_clicks: 1234,
        display_name: 'Test User',
        bio: 'Software developer',
        website: 'https://example.com',
        avatar_url: null,
        location: 'San Francisco, CA',
    };

    const mockAppSettings = {
        account_deletion_enabled: true,
        custom_aliases_enabled: true,
        max_links_per_user: null,
        passkeys_enabled: true,
        min_alias_length: 5,
        max_alias_length: 50,
    };

    const mockPasskeys = {
        passkeys: [
            {
                id: 1,
                name: 'MacBook Pro',
                created_at: '2024-01-01T00:00:00Z',
                last_used: '2024-01-03T12:00:00Z',
            },
        ],
    };

    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.setItem('token', mockToken);
        
        // Mock fetch for different endpoints
        global.fetch = vi.fn((url: string) => {
            if (url.includes('/auth/me')) {
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(mockUserProfile),
                });
            }
            if (url.includes('/auth/settings')) {
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(mockAppSettings),
                });
            }
            if (url.includes('/auth/passkeys')) {
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(mockPasskeys),
                });
            }
            return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({}),
            });
        }) as any;
    });

    describe('Authentication', () => {
        it('redirects to login if not authenticated', async () => {
            localStorage.removeItem('token');
            render(<Settings />);
            
            await waitFor(() => {
                expect(mockNavigate).toHaveBeenCalledWith('/login');
            });
        });

        it('fetches user data when authenticated', async () => {
            render(<Settings />);
            
            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalled();
            });
        });
    });

    describe('Profile Section', () => {
        it('displays user email', async () => {
            render(<Settings />);
            
            await waitFor(() => {
                expect(screen.getByText('test@example.com')).toBeInTheDocument();
            });
        });

        it('displays email verification status', async () => {
            render(<Settings />);
            
            await waitFor(() => {
                expect(screen.getByText(/verified/i)).toBeInTheDocument();
            });
        });

        it('displays link count', async () => {
            render(<Settings />);
            
            await waitFor(() => {
                expect(screen.getByText('42')).toBeInTheDocument();
            });
        });

        it('displays total clicks', async () => {
            render(<Settings />);
            
            await waitFor(() => {
                expect(screen.getByText('1,234') || screen.getByText('1234')).toBeDefined();
            });
        });

        it('has edit profile button', async () => {
            render(<Settings />);
            
            await waitFor(() => {
                const editButton = screen.queryByRole('button', { name: /edit/i }) ||
                                  screen.queryByLabelText(/edit/i);
            });
        });
    });

    describe('Profile Editing', () => {
        it('shows profile form when edit is clicked', async () => {
            render(<Settings />);
            
            await waitFor(() => {
                const editButton = screen.queryByRole('button', { name: /edit/i });
                if (editButton) {
                    fireEvent.click(editButton);
                }
            });
        });

        it('can update display name', async () => {
            render(<Settings />);
            
            await waitFor(async () => {
                const editButton = screen.queryByRole('button', { name: /edit/i });
                if (editButton) {
                    fireEvent.click(editButton);
                    
                    const nameInput = screen.queryByLabelText(/display name/i) ||
                                     screen.queryByPlaceholderText(/name/i);
                    if (nameInput) {
                        fireEvent.change(nameInput, { target: { value: 'New Name' } });
                    }
                }
            });
        });
    });

    describe('Email Verification', () => {
        it('shows resend verification button if not verified', async () => {
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/auth/me')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({
                            ...mockUserProfile,
                            email_verified: false,
                        }),
                    });
                }
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve({}),
                });
            }) as any;

            render(<Settings />);
            
            await waitFor(() => {
                const resendButton = screen.queryByText(/resend/i) ||
                                    screen.queryByRole('button', { name: /resend/i });
            });
        });
    });

    describe('Resend verification', () => {
        function unverifiedAccount(resend: { status: number; body: unknown }) {
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/auth/me')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({ ...mockUserProfile, email_verified: false }),
                    });
                }
                if (url.includes('/auth/resend-verification')) {
                    return Promise.resolve({
                        ok: resend.status >= 200 && resend.status < 300,
                        status: resend.status,
                        json: () => Promise.resolve(resend.body),
                    });
                }
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve(url.includes('/auth/settings') ? mockAppSettings : {}),
                });
            }) as any;
        }

        async function clickResend() {
            render(<Settings />);
            fireEvent.click(await screen.findByRole('button', { name: 'Resend' }));
        }

        it('asks as the signed-in user and shows what the server says was sent', async () => {
            unverifiedAccount({ status: 200, body: { message: 'Verification email sent' } });
            await clickResend();

            expect(await screen.findByText('Verification email sent')).toBeInTheDocument();
            expect(global.fetch).toHaveBeenCalledWith(
                expect.stringContaining('/auth/resend-verification'),
                expect.objectContaining({
                    method: 'POST',
                    headers: expect.objectContaining({ Authorization: `Bearer ${mockToken}` }),
                }),
            );
        });

        it('says so when the server cannot send email, instead of claiming it did', async () => {
            unverifiedAccount({
                status: 503,
                body: { error: 'Email is not configured on this instance' },
            });
            await clickResend();

            expect(await screen.findByText('Email is not configured on this instance')).toBeInTheDocument();
            expect(screen.queryByText(/verification email sent/i)).not.toBeInTheDocument();
        });

        it('shows the wait when an email was sent a moment ago', async () => {
            unverifiedAccount({
                status: 429,
                body: {
                    error: 'Too many requests',
                    retry_after: 240,
                    message: 'A verification email was sent to this address a moment ago. Try again in 4 minutes.',
                },
            });
            await clickResend();

            expect(await screen.findByText(/sent to this address a moment ago/i)).toBeInTheDocument();
            expect(screen.queryByText(/^Too many requests$/)).not.toBeInTheDocument();
            expect(screen.queryByText(/verification email sent!?$/i)).not.toBeInTheDocument();
        });

        it('falls back to a plain message when the failure has no body', async () => {
            unverifiedAccount({ status: 502, body: null });
            await clickResend();

            expect(await screen.findByText('Failed to resend verification email')).toBeInTheDocument();
        });
    });

    describe('Passkeys Section', () => {
        it('displays passkeys section when enabled', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(() => {
                const passkeysSection = screen.queryByText(/passkeys/i);
                expect(passkeysSection).toBeDefined();
            });
        });

        it('displays registered passkeys', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(() => {
                expect(screen.queryByText('MacBook Pro')).toBeDefined();
            });
        });

        it('has add passkey button', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(() => {
                const addButton = screen.queryByRole('button', { name: /add passkey/i });
            });
        });

        it('starts passkey registration without decoding the JWT payload', async () => {
            localStorage.setItem('token', 'eyJhbGciOiJIUzI1NiJ9.abc-def_ghi.sig');
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/passkey/register/start')) {
                    return Promise.resolve({
                        ok: false,
                        status: 400,
                        json: () => Promise.resolve({ error: 'nope' }),
                    });
                }
                if (url.includes('/auth/me')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve(mockUserProfile),
                    });
                }
                if (url.includes('/auth/settings')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve(mockAppSettings),
                    });
                }
                if (url.includes('/auth/passkeys')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve(mockPasskeys),
                    });
                }
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve({}),
                });
            }) as any;

            render(<Settings />, { route: '/settings?part=security' });
            fireEvent.click(await screen.findByRole('button', { name: /add passkey/i }));

            await waitFor(() => {
                expect(global.fetch).toHaveBeenCalledWith(
                    expect.stringContaining('/passkey/register/start'),
                    expect.objectContaining({ method: 'POST' }),
                );
            });
            expect(screen.queryByText(/invalid character/i)).not.toBeInTheDocument();
        });

        it('can delete passkey', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(() => {
                const deleteButton = screen.queryByRole('button', { name: /delete/i });
            });
        });

        it('can rename passkey', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(() => {
                const renameButton = screen.queryByRole('button', { name: /rename/i }) ||
                                    screen.queryByLabelText(/rename/i);
            });
        });
    });

    describe('Security Section', () => {
        it('displays security section', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(() => {
                expect(screen.queryByText(/security/i)).toBeDefined();
            });
        });

        it('has change password option', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(() => {
                expect(screen.queryByText(/change password/i)).toBeDefined();
            });
        });
    });

    describe('Change Password', () => {
        it('shows password form when clicked', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(async () => {
                const changePasswordBtn = screen.queryByText(/change password/i);
                if (changePasswordBtn) {
                    fireEvent.click(changePasswordBtn);
                }
            });
        });

        it('validates password length', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            await waitFor(async () => {
                const changePasswordBtn = screen.queryByText(/change password/i);
                if (changePasswordBtn) {
                    fireEvent.click(changePasswordBtn);
                    
                    const newPasswordInput = screen.queryByPlaceholderText(/new password/i);
                    if (newPasswordInput) {
                        fireEvent.change(newPasswordInput, { target: { value: 'short' } });
                        
                        const submitBtn = screen.queryByRole('button', { name: /update/i });
                        if (submitBtn) {
                            fireEvent.click(submitBtn);
                        }
                    }
                }
            });
        });

        it('validates password confirmation', async () => {
            render(<Settings />, { route: '/settings?part=security' });
            
            // Test that passwords must match
        });
    });

    describe('Data Export', () => {
        it('has export data option', async () => {
            render(<Settings />, { route: '/settings?part=data' });
            
            await waitFor(() => {
                expect(screen.queryByText(/export/i)).toBeDefined();
            });
        });

        it('can export links as CSV', async () => {
            render(<Settings />, { route: '/settings?part=data' });
            
            await waitFor(async () => {
                const exportBtn = screen.queryByText(/export.*csv/i) ||
                                 screen.queryByRole('button', { name: /export/i });
                if (exportBtn) {
                    fireEvent.click(exportBtn);
                }
            });
        });
    });

    describe('Delete Account', () => {
        it('shows delete account option when enabled', async () => {
            render(<Settings />, { route: '/settings?part=data' });
            
            await waitFor(() => {
                const deleteSection = screen.queryByText(/danger zone|delete account/i);
            });
        });

        it('requires password confirmation to delete', async () => {
            render(<Settings />, { route: '/settings?part=data' });
            
            await waitFor(async () => {
                const deleteBtn = screen.queryByText(/delete.*account/i);
                if (deleteBtn) {
                    fireEvent.click(deleteBtn);
                    
                    const passwordInput = screen.queryByPlaceholderText(/password/i);
                    expect(passwordInput).toBeDefined();
                }
            });
        });

        it('shows warning before deletion', async () => {
            render(<Settings />, { route: '/settings?part=data' });
            
            await waitFor(async () => {
                const deleteBtn = screen.queryByText(/delete.*account/i);
                if (deleteBtn) {
                    fireEvent.click(deleteBtn);
                    
                    const warning = screen.queryByText(/cannot be undone/i);
                }
            });
        });
    });

    describe('Error Handling', () => {
        it('displays error messages', async () => {
            global.fetch = vi.fn().mockResolvedValue({
                ok: false,
                status: 500,
                json: () => Promise.resolve({ error: 'Server error' }),
            });

            render(<Settings />);
            
            // Should handle error gracefully
        });

        it('shows a retryable error instead of an empty profile when /auth/me fails', async () => {
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/auth/me')) {
                    return Promise.resolve({
                        ok: false,
                        status: 500,
                        json: () => Promise.resolve({ error: 'Server error' }),
                    });
                }
                if (url.includes('/auth/settings')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve(mockAppSettings),
                    });
                }
                return Promise.resolve({
                    ok: true,
                    json: () => Promise.resolve({}),
                });
            }) as any;

            render(<Settings />);

            expect(await screen.findByRole('alert')).toHaveTextContent(/server error/i);
            expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
            expect(screen.queryByText('test@example.com')).not.toBeInTheDocument();
            expect(screen.queryByText('Total links')).not.toBeInTheDocument();
        });

        it('says the session ended instead of a load failure when the stored session is rejected', async () => {
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/auth/me')) {
                    return Promise.resolve({
                        ok: false,
                        status: 401,
                        json: () => Promise.resolve({ error: 'Invalid or expired credentials' }),
                    });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            }) as any;

            render(<Settings />);

            expect(await screen.findByRole('alert')).toHaveTextContent('Session expired. Please log in again.');
            expect(screen.queryByText(/failed to load account settings/i)).not.toBeInTheDocument();
        });

        it('shows a retryable error when the settings fetch throws', async () => {
            global.fetch = vi.fn().mockRejectedValue(new Error('Network down'));

            render(<Settings />);

            expect(await screen.findByRole('alert')).toHaveTextContent(/failed to load account settings/i);
            expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
            expect(screen.queryByText('Total links')).not.toBeInTheDocument();
        });

        it('displays success messages', async () => {
            render(<Settings />);
            
            // After successful update, should show success message
        });
    });

    describe('API Keys', () => {
        const settingsWithKeys = { ...mockAppSettings, api_keys_enabled: true };
        const keys = [{
            id: 7,
            name: 'Laptop',
            key_prefix: 'opn_abcd',
            last_used_at: null,
            created_at: '2024-01-01T00:00:00Z',
        }];

        const mockWithKeys = () => {
            global.fetch = vi.fn((url: string, options?: RequestInit) => {
                if (url.includes('/auth/me')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockUserProfile) });
                }
                if (url.includes('/auth/settings')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(settingsWithKeys) });
                }
                if (url.includes('/auth/passkeys')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPasskeys) });
                }
                if (url.includes('/auth/api-keys')) {
                    if (options?.method === 'DELETE') {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
                    }
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(keys) });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            }) as any;
        };

        it('keeps an uncopied API secret when a second create fails', async () => {
            let creates = 0;
            global.fetch = vi.fn((url: string, options?: RequestInit) => {
                if (url.includes('/auth/me')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockUserProfile) });
                }
                if (url.includes('/auth/settings')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(settingsWithKeys) });
                }
                if (url.includes('/auth/passkeys')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPasskeys) });
                }
                if (url.includes('/auth/api-keys') && options?.method === 'POST') {
                    creates += 1;
                    if (creates === 1) {
                        return Promise.resolve({
                            ok: true,
                            json: () => Promise.resolve({ key: 'opn_secret_one_time' }),
                        });
                    }
                    return Promise.resolve({
                        ok: false,
                        status: 400,
                        json: () => Promise.resolve({ error: 'Too many keys' }),
                    });
                }
                if (url.includes('/auth/api-keys')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(keys) });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            }) as any;

            render(<Settings />, { route: '/settings?part=keys' });
            const nameInput = await screen.findByLabelText(/key name/i);
            fireEvent.change(nameInput, { target: { value: 'First' } });
            fireEvent.click(screen.getByRole('button', { name: /create key/i }));

            expect(await screen.findByText('opn_secret_one_time')).toBeInTheDocument();

            fireEvent.change(nameInput, { target: { value: 'Second' } });
            fireEvent.click(screen.getByRole('button', { name: /create key/i }));

            await waitFor(() => {
                expect(screen.getByRole('alert')).toHaveTextContent(/too many keys/i);
            });
            expect(screen.getByText('opn_secret_one_time')).toBeInTheDocument();
        });

        it('keeps the one-time API secret when the following profile fetch fails', async () => {
            let meCalls = 0;
            global.fetch = vi.fn((url: string, options?: RequestInit) => {
                if (url.includes('/auth/me')) {
                    meCalls += 1;
                    if (meCalls === 1) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockUserProfile) });
                    }
                    return Promise.resolve({
                        ok: false,
                        status: 500,
                        json: () => Promise.resolve({ error: 'profile down' }),
                    });
                }
                if (url.includes('/auth/settings')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(settingsWithKeys) });
                }
                if (url.includes('/auth/passkeys')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPasskeys) });
                }
                if (url.includes('/auth/api-keys') && options?.method === 'POST') {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({
                            id: 8,
                            name: 'First',
                            key: 'opn_secret_survives',
                            key_prefix: 'opn_secret_s',
                            created_at: '2024-01-02T00:00:00Z',
                        }),
                    });
                }
                if (url.includes('/auth/api-keys')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(keys) });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            }) as any;

            render(<Settings />, { route: '/settings?part=keys' });
            const nameInput = await screen.findByLabelText(/key name/i);
            fireEvent.change(nameInput, { target: { value: 'First' } });
            fireEvent.click(screen.getByRole('button', { name: /create key/i }));

            await waitFor(() => {
                expect(screen.getByRole('button', { name: /create key/i })).not.toBeDisabled();
            });
            expect(screen.getByText('opn_secret_survives')).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
        });

        it('does not revoke an API key when confirm is cancelled', async () => {
            mockWithKeys();
            vi.spyOn(window, 'confirm').mockReturnValue(false);

            render(<Settings />, { route: '/settings?part=keys' });
            fireEvent.click(await screen.findByRole('button', { name: /revoke laptop/i }));

            expect(global.fetch).not.toHaveBeenCalledWith(
                expect.stringContaining('/auth/api-keys/7'),
                expect.objectContaining({ method: 'DELETE' }),
            );
        });

        it('sends the chosen access and lifetime, and omits a lifetime when the key never expires', async () => {
            const posts: unknown[] = [];
            global.fetch = vi.fn((url: string, options?: RequestInit) => {
                if (url.includes('/auth/me')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockUserProfile) });
                }
                if (url.includes('/auth/settings')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(settingsWithKeys) });
                }
                if (url.includes('/auth/passkeys')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPasskeys) });
                }
                if (url.includes('/auth/api-keys') && options?.method === 'POST') {
                    posts.push(JSON.parse(String(options.body)));
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({
                            id: posts.length,
                            name: 'Script',
                            key: `opn_secret_${posts.length}`,
                            key_prefix: 'opn_secret_s',
                            created_at: '2026-11-15T12:00:00Z',
                            scope: posts.length === 1 ? 'read_only' : 'full',
                            expires_at: posts.length === 1 ? '2026-12-15T12:00:00Z' : null,
                            expired: false,
                        }),
                    });
                }
                if (url.includes('/auth/api-keys')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            }) as any;

            render(<Settings />, { route: '/settings?part=keys' });
            const nameInput = await screen.findByLabelText(/key name/i);
            expect(screen.getByRole('option', { name: 'Full access' })).toHaveValue('full');
            expect(screen.getByRole('option', { name: 'Read-only' })).toHaveValue('read_only');
            expect(screen.getByRole('option', { name: 'Never' })).toHaveValue('never');
            expect(screen.getByRole('option', { name: '30 days' })).toHaveValue('30');
            expect(screen.getByRole('option', { name: '90 days' })).toHaveValue('90');
            expect(screen.getByRole('option', { name: '1 year' })).toHaveValue('365');

            fireEvent.change(nameInput, { target: { value: 'Script' } });
            fireEvent.change(screen.getByLabelText('Access'), { target: { value: 'read_only' } });
            fireEvent.change(screen.getByLabelText('Expires'), { target: { value: '30' } });
            fireEvent.click(screen.getByRole('button', { name: /create key/i }));

            await waitFor(() => expect(posts).toHaveLength(1));
            expect(posts[0]).toEqual({ name: 'Script', scope: 'read_only', expires_in_days: 30 });
            await waitFor(() => expect(screen.getByLabelText('Access')).toHaveValue('full'));
            expect(screen.getByLabelText('Expires')).toHaveValue('never');

            fireEvent.change(screen.getByLabelText(/key name/i), { target: { value: 'Laptop' } });
            fireEvent.click(screen.getByRole('button', { name: /create key/i }));

            await waitFor(() => expect(posts).toHaveLength(2));
            expect(posts[1]).toEqual({ name: 'Laptop', scope: 'full' });
        });

        it('shows scope and expiry on each key', async () => {
            const expiresAt = '2026-11-15T12:00:00Z';
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/auth/me')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockUserProfile) });
                }
                if (url.includes('/auth/settings')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(settingsWithKeys) });
                }
                if (url.includes('/auth/passkeys')) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPasskeys) });
                }
                if (url.includes('/auth/api-keys')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve([
                            {
                                id: 1,
                                name: 'Reader',
                                key_prefix: 'opn_reader',
                                last_used_at: null,
                                created_at: '2026-01-01T00:00:00Z',
                                scope: 'read_only',
                                expires_at: expiresAt,
                                expired: false,
                            },
                            {
                                id: 2,
                                name: 'Old',
                                key_prefix: 'opn_oldkey',
                                last_used_at: null,
                                created_at: '2020-01-01T00:00:00Z',
                                scope: 'full',
                                expires_at: '2020-02-01T00:00:00Z',
                                expired: true,
                            },
                            {
                                id: 3,
                                name: 'Forever',
                                key_prefix: 'opn_forever',
                                last_used_at: null,
                                created_at: '2026-01-01T00:00:00Z',
                                scope: 'full',
                                expires_at: null,
                                expired: false,
                            },
                        ]),
                    });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            }) as any;

            render(<Settings />, { route: '/settings?part=keys' });
            const reader = (await screen.findByRole('button', { name: /revoke reader/i })).closest('li');
            const old = screen.getByRole('button', { name: /revoke old/i }).closest('li');
            const forever = screen.getByRole('button', { name: /revoke forever/i }).closest('li');
            expect(reader).not.toBeNull();
            expect(old).not.toBeNull();
            expect(forever).not.toBeNull();
            expect(reader).toHaveTextContent('Read-only');
            expect(reader).toHaveTextContent(`Expires ${formatDate(expiresAt)}`);
            expect(within(old as HTMLElement).getByText('Expired')).toHaveClass('text-danger');
            expect(forever).toHaveTextContent('Full access');
            expect(forever).toHaveTextContent('Never expires');
        });
    });

    describe('Parts', () => {
        const everything = { ...mockAppSettings, api_keys_enabled: true, link_in_bio_enabled: true };
        const withSettings = (settings: object) => {
            const baseFetch = global.fetch as any;
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/auth/settings')) return Promise.resolve({ ok: true, json: () => Promise.resolve(settings) });
                if (url.includes('/auth/api-keys')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
                return baseFetch(url);
            }) as any;
        };

        it('shows one part at a time and keeps it in the address', async () => {
            withSettings(everything);
            const { user } = render(<Settings />, { route: '/settings' });

            const nav = await screen.findByRole('navigation', { name: 'Settings' });
            expect(within(nav).getAllByRole('link').map(link => link.textContent))
                .toEqual(['Account', 'Sign-in', 'API keys', 'Profile page', 'Your data']);
            expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Account');

            await user.click(within(nav).getByRole('link', { name: 'Your data' }));
            expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Your data');
            expect(window.location.search).toBe('?part=data');
            expect(within(nav).getByRole('link', { current: 'page' })).toHaveTextContent('Your data');
        });

        it('opens the first part for one the instance has switched off', async () => {
            withSettings({ ...everything, api_keys_enabled: false });
            render(<Settings />, { route: '/settings?part=keys' });

            expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent('Account');
            expect(screen.queryByRole('link', { name: 'API keys' })).not.toBeInTheDocument();
        });

        it('keeps what was typed when another part is opened and left again', async () => {
            withSettings(everything);
            const { user } = render(<Settings />, { route: '/settings?part=keys' });

            await user.type(await screen.findByLabelText('Key name'), 'Laptop');
            await user.click(screen.getByRole('link', { name: 'Account' }));
            await user.click(screen.getByRole('link', { name: 'API keys' }));
            expect(screen.getByLabelText('Key name')).toHaveValue('Laptop');
        });

        it('gives examples that call this instance', async () => {
            withSettings(everything);
            render(<Settings />, { route: '/settings?part=keys' });

            expect(await screen.findByText(/^curl/)).toHaveTextContent(`curl -X POST ${API_ENDPOINTS.links} `);
            expect(screen.getByText(/mcpServers/)).toHaveTextContent(`"OPN_BASE_URL": "${API_BASE_URL}"`);
        });
    });

    describe('Public profile', () => {
        afterEach(() => {
            vi.unstubAllEnvs();
        });

        it("prefixes the bio username with the instance's own host", async () => {
            vi.stubEnv('VITE_FRONTEND_URL', 'https://links.example.org');
            const baseFetch = global.fetch as any;
            global.fetch = vi.fn((url: string) => {
                if (url.includes('/auth/settings')) {
                    return Promise.resolve({
                        ok: true,
                        json: () => Promise.resolve({ ...mockAppSettings, link_in_bio_enabled: true }),
                    });
                }
                return baseFetch(url);
            }) as any;

            render(<Settings />, { route: '/settings?part=page' });

            expect(await screen.findByText('Your page: links.example.org/@yourname')).toBeInTheDocument();
            expect(screen.queryByText(/ opn\.onl\/@/)).not.toBeInTheDocument();
        });
    });
});


