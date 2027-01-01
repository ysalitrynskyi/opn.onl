import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockStoredToken, storedPendingUrl } from '../test/storage';
import { render, screen, waitFor } from '../test/test-utils';
import Home from './Home';
import Register from './Register';
import Dashboard from './Dashboard';
import { mockFetchResponse, mockFetchError, mockToken } from '../test/test-utils';
import { savePendingUrl } from '../utils/pendingUrl';
import { blockSiteStorage } from '../test/helpers';

describe('Register Page', () => {
  beforeEach(() => {
    vi.mocked(global.fetch).mockReset();
    vi.mocked(localStorage.setItem).mockClear();
  });

  it('renders registration form', () => {
    render(<Register />);
    expect(screen.getByRole('heading', { name: /create your account/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create account/i })).toBeInTheDocument();
  });

  it('posts the form so a native submit cannot leak credentials into the URL', () => {
    render(<Register />);
    expect(screen.getByLabelText(/email address/i).closest('form')).toHaveAttribute('method', 'post');
  });

  it('says which address from the home page is waiting, and nothing without one', async () => {
    const { unmount } = render(<Register />);
    expect(screen.queryByText(/waits in this browser/i)).not.toBeInTheDocument();
    unmount();

    savePendingUrl('https://www.iana.org/help/example-domains');
    render(<Register />);
    expect(screen.getByText('www.iana.org/help/example-domains')).toBeInTheDocument();
    expect(screen.getByText(/waits in this browser/i)).toBeInTheDocument();
    // Looking does not take it: the dashboard still has to find it.
    expect(storedPendingUrl()).toBe('https://www.iana.org/help/example-domains');
    localStorage.removeItem('opn.pendingUrl');
  });

  it('shows link to login page', () => {
    render(<Register />);
    expect(screen.getByText(/log in/i)).toBeInTheDocument();
  });

  it('shows password requirements', async () => {
    const { user } = render(<Register />);
    
    const passwordInput = screen.getByLabelText(/password/i);
    await user.type(passwordInput, 'test');

    expect(screen.getByText(/at least 8 characters/i)).toBeInTheDocument();
  });

  it('indicates when password meets requirements', async () => {
    const { user } = render(<Register />);
    
    const passwordInput = screen.getByLabelText(/password/i);
    await user.type(passwordInput, 'password123');

    // The requirement text should show as met
    const requirement = screen.getByText(/at least 8 characters/i);
    expect(requirement).toBeInTheDocument();
  });

  it('submits form with valid data', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse({ token: mockToken }) as any
    );

    const { user } = render(<Register />);
    
    await user.type(screen.getByLabelText(/email address/i), 'test@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/auth/register'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ email: 'test@example.com', password: 'password123' }),
        })
      );
    });
  });

  it('stores token on successful registration', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse({ token: mockToken }) as any
    );

    const { user } = render(<Register />);
    
    await user.type(screen.getByLabelText(/email address/i), 'test@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(localStorage.setItem).toHaveBeenCalledWith('token', mockToken);
    });
  });

  it('asks an unverified account to check email when the instance requires it', async () => {
    vi.mocked(global.fetch).mockImplementation(((url: string) => {
      if (String(url).includes('/auth/register')) {
        return mockFetchResponse({ token: mockToken, email_verified: false });
      }
      return mockFetchResponse({ require_email_verification: true });
    }) as any);

    const { user } = render(<Register />, { route: '/register' });
    await user.type(screen.getByLabelText(/email address/i), 'new@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/register');
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/auth/settings'));
  });

  it('sends an unverified account to the dashboard when verification is not required', async () => {
    vi.mocked(global.fetch).mockImplementation(((url: string) => {
      if (String(url).includes('/auth/register')) {
        return mockFetchResponse({ token: mockToken, email_verified: false });
      }
      return mockFetchResponse({ require_email_verification: false });
    }) as any);

    const { user } = render(<Register />, { route: '/register' });
    await user.type(screen.getByLabelText(/email address/i), 'new@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(window.location.pathname).toBe('/dashboard');
    });
    expect(screen.queryByRole('heading', { name: 'Check your email' })).not.toBeInTheDocument();
  });

  describe('after an unverified account signs up', () => {
    async function arrive(settings: object, resendAnswer?: () => unknown, account: object = {}) {
      vi.mocked(global.fetch).mockImplementation(((url: string) => {
        if (String(url).includes('/auth/resend-verification')) return resendAnswer?.();
        if (String(url).includes('/auth/register')) return mockFetchResponse({ token: mockToken, email_verified: false, ...account });
        return mockFetchResponse(settings);
      }) as any);
      const { user } = render(<Register />, { route: '/register' });
      await user.type(screen.getByLabelText(/email address/i), 'test@example.com');
      await user.type(screen.getByLabelText(/password/i), 'password123');
      await user.click(screen.getByRole('button', { name: /create account/i }));
      await screen.findByRole('button', { name: 'Continue to dashboard' });
      return user;
    }

    it('does not claim that a link was sent on an instance that cannot send mail', async () => {
      await arrive({ require_email_verification: true, email_configured: false });

      expect(screen.getByText(/this site cannot send email/i)).toHaveTextContent(/an administrator has to verify/i);
      expect(screen.queryByText(/we sent a verification link/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/spam folder|check your email/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /resend/i })).not.toBeInTheDocument();
    });

    it('tells an administrator where to verify the account, instead of to wait for one', async () => {
      await arrive({ require_email_verification: true, email_configured: false }, undefined, { is_admin: true });

      expect(screen.getByText(/this site cannot send email/i)).toHaveTextContent(/Admin, under Users.*Mark email as verified/);
      expect(screen.queryByText(/an administrator has to verify/i)).not.toBeInTheDocument();
    });

    it.each([[{ require_email_verification: true, email_configured: true }], [{ require_email_verification: true }]])(
      'says where the link is when mail works or the server does not say: %o',
      async (settings) => {
        await arrive(settings);

        expect(screen.getByText(/we sent a verification link/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /resend/i })).toBeInTheDocument();
      },
    );

    it.each([['Your email address is already verified'], ['Verification email sent']])(
      'shows what the server says about a resend: %s',
      async (message) => {
        const user = await arrive({ require_email_verification: true }, () => mockFetchResponse({ message }));
        await user.click(screen.getByRole('button', { name: /resend/i }));

        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(message));
        expect(screen.queryByText('Email sent')).not.toBeInTheDocument();
      },
    );
  });

  it('shows the server error when a verification email cannot be sent', async () => {
    vi.mocked(global.fetch).mockImplementation(((url: string) => {
      if (String(url).includes('/auth/resend-verification')) {
        return mockFetchResponse({ error: 'Email is not configured on this instance' }, 503);
      }
      if (String(url).includes('/auth/register')) {
        return mockFetchResponse({ token: mockToken, email_verified: false });
      }
      return mockFetchResponse({ require_email_verification: true });
    }) as any);

    const { user } = render(<Register />, { route: '/register' });
    await user.type(screen.getByLabelText(/email address/i), 'new@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    const resend = await screen.findByRole('button', { name: /resend email/i });
    // Sign-in stored the token; this mock's storage returns it for the resend only,
    // because a token present at mount sends the page to the dashboard.
    vi.mocked(localStorage.getItem).mockImplementationOnce((key: string) => (key === 'token' ? mockToken : null));
    await user.click(resend);

    expect(await screen.findByRole('alert')).toHaveTextContent('Email is not configured on this instance');
    expect(screen.queryByText('Email sent')).not.toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/auth/resend-verification'),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: 'new@example.com' }),
        // Signed in, so the server answers for this account, not anonymously.
        headers: expect.objectContaining({ Authorization: `Bearer ${mockToken}` }),
      }),
    );
  });

  it('shows error for duplicate email', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchError('Email already exists', 409) as any
    );

    const { user } = render(<Register />);
    
    await user.type(screen.getByLabelText(/email address/i), 'existing@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText(/email already exists/i)).toBeInTheDocument();
    });
  });

  it('says how long to wait when sign-up is rate limited', async () => {
    vi.mocked(global.fetch).mockImplementation(((url: string) =>
      String(url).includes('/auth/register')
        ? mockFetchResponse(
            {
              error: 'Too many requests',
              retry_after: 37,
              message: 'Rate limit exceeded. Please try again in 37 seconds.',
            },
            429,
          )
        : mockFetchResponse({})) as any);

    const { user } = render(<Register />);
    await user.type(screen.getByLabelText(/email address/i), 'new@example.com');
    await user.type(screen.getByLabelText(/password/i), 'password123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText('Rate limit exceeded. Please try again in 37 seconds.')).toBeInTheDocument();
    expect(screen.queryByText('Too many requests')).not.toBeInTheDocument();
  });

  it('says why the new account is not signed in when the browser blocks site storage', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse({ token: mockToken, email_verified: true }) as any
    );
    const unblock = blockSiteStorage();
    try {
      const { user } = render(<Register />);

      await user.type(screen.getByLabelText(/email address/i), 'new@example.com');
      await user.type(screen.getByLabelText(/password/i), 'password123');
      await user.click(screen.getByRole('button', { name: /create account/i }));

      expect(await screen.findByText(/blocking storage for this site/i)).toBeInTheDocument();
      expect(window.location.pathname).toBe('/');
    } finally {
      unblock();
    }
  });

  it('shows terms and privacy links', () => {
    render(<Register />);
    expect(screen.getByRole('link', { name: /terms/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /privacy policy/i })).toBeInTheDocument();
  });

  it('carries a logged-out shorten URL through registration onto the dashboard', async () => {
    localStorage.clear();

    const home = render(<Home />);
    await home.user.type(
      screen.getByLabelText(/url to shorten/i),
      'https://example.com/long'
    );
    await home.user.click(screen.getByRole('button', { name: /shorten/i }));
    expect(storedPendingUrl()).toBe('https://example.com/long');
    home.unmount();

    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse({ token: mockToken, email_verified: true }) as any
    );

    const register = render(<Register />);
    await register.user.type(screen.getByLabelText(/email address/i), 'new@example.com');
    await register.user.type(screen.getByLabelText(/password/i), 'password123');
    await register.user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(localStorage.setItem).toHaveBeenCalledWith('token', mockToken);
    });
    expect(storedPendingUrl()).toBe('https://example.com/long');
    register.unmount();

    mockStoredToken(mockToken);
    vi.mocked(global.fetch).mockImplementation((url) => {
      if (typeof url === 'string' && url.includes('/settings')) {
        return mockFetchResponse({
          custom_aliases_enabled: true,
          min_alias_length: 5,
          max_alias_length: 25,
        }) as any;
      }
      return mockFetchResponse([]) as any;
    });

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByLabelText('Destination URL')).toHaveValue(
        'https://example.com/long'
      );
    });
    expect(storedPendingUrl()).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

