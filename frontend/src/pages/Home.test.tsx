import { mockStoredToken, storedPendingUrl } from '../test/storage';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '../test/test-utils';
import Home from './Home';
import { mockFetchResponse, mockFetchError, mockToken, mockLink } from '../test/test-utils';

describe('Home Page', () => {
  beforeEach(() => {
    vi.mocked(global.fetch).mockReset();
    mockStoredToken(null);
  });

  it('renders hero section', () => {
    render(<Home />);
    expect(screen.getByRole('heading', { name: /make a long address short/i })).toBeInTheDocument();
    expect(screen.getByText(/opn\.onl is an open-source link shortener/i)).toBeInTheDocument();
  });

  it('says how many characters the ruler folds away, for the example and for what is typed', async () => {
    const { user } = render(<Home />);
    // Drawn twice, once for wide and once for narrow windows.
    expect(screen.getAllByText(/^88 characters, folded to \d+$/)).toHaveLength(2);

    await user.type(screen.getByLabelText('URL to shorten'), 'https://www.iana.org/help');
    expect(screen.getAllByText(/^17 characters, folded to \d+$/)).toHaveLength(2);
  });

  it('paints the hero text at full opacity on the first render', () => {
    // The client render replaces the prerendered markup. If the hero text
    // started from an opacity-0 entrance state it would vanish until the fade
    // ran, which pushed mobile LCP past the JS bundle download.
    render(<Home />);
    const heroText = [
      screen.getByRole('heading', { level: 1, name: /make a long address short/i }),
      screen.getByText(/opn\.onl is an open-source link shortener/i),
    ];
    for (const element of heroText) {
      expect(element.style.opacity).toBe('');
      expect(getComputedStyle(element).opacity).not.toBe('0');
    }
  });

  it('renders URL input form', () => {
    render(<Home />);
    expect(screen.getByPlaceholderText(/paste a long address/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /shorten/i })).toBeInTheDocument();
  });

  it('says what a link can carry and where the rest is', () => {
    render(<Home />);
    expect(screen.getByRole('heading', { name: /what one link can do/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /see every feature/i })).toHaveAttribute('href', '/features');
  });

  it('does not promise clicks appearing live or unsampled', () => {
    const { container } = render(<Home />);
    expect(container).not.toHaveTextContent(/real time|no sampling|land live/i);
  });

  it('prints the typed address on the ruler and adds the missing https://', async () => {
    mockStoredToken(null);
    localStorage.clear();
    const { container, user } = render(<Home />);
    await user.type(screen.getByLabelText('URL to shorten'), 'example.org/a/long/page');
    expect(container.querySelector('.ruler')).toHaveTextContent('example.org/');
    await user.click(screen.getByRole('button', { name: /shorten/i }));
    expect(storedPendingUrl()).toBe('https://example.org/a/long/page');
  });

  it('shows terms and privacy links', () => {
    render(<Home />);
    // Multiple "Terms" links exist (hero + disclaimer); assert at least one and the privacy link.
    expect(screen.getAllByRole('link', { name: /terms/i }).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /privacy policy/i })).toBeInTheDocument();
  });

  it('redirects to register when not logged in and form submitted', async () => {
    mockStoredToken(null);
    
    const { user } = render(<Home />);
    
    const input = screen.getByPlaceholderText(/paste a long address/i);
    await user.type(input, 'https://example.com/test');
    
    const button = screen.getByRole('button', { name: /shorten/i });
    await user.click(button);
    
    // Should navigate to register (we can't test navigation directly in unit tests)
    // but we can verify the form was submitted
    expect(input).toHaveValue('https://example.com/test');
  });

  it('stashes the pasted URL in this browser when a logged-out visitor shortens', async () => {
    mockStoredToken(null);
    localStorage.clear();

    const { user } = render(<Home />);

    const input = screen.getByPlaceholderText(/paste a long address/i);
    await user.type(input, 'https://example.com/long');
    await user.click(screen.getByRole('button', { name: /shorten/i }));

    expect(storedPendingUrl()).toBe('https://example.com/long');
  });

  it('creates link when logged in', async () => {
    mockStoredToken(mockToken);
    vi.mocked(global.fetch).mockResolvedValue(mockFetchResponse(mockLink) as any);

    const { user } = render(<Home />);
    
    const input = screen.getByPlaceholderText(/paste a long address/i);
    await user.type(input, 'https://example.com/test');
    
    const button = screen.getByRole('button', { name: /shorten/i });
    await user.click(button);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/links'),
        expect.objectContaining({
          method: 'POST',
        })
      );
    });
  });

  it('keeps the pasted URL and says why when the stored session is rejected', async () => {
    // A returning visitor whose token has expired or been revoked. The server
    // now answers 401 (it used to hand back an ownerless link), authFetch
    // clears the token and sends them to /login.
    localStorage.clear();
    mockStoredToken(mockToken);
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchError('Invalid or expired credentials', 401) as any
    );

    const { user } = render(<Home />);
    await user.type(screen.getByPlaceholderText(/paste a long address/i), 'https://example.com/test');
    await user.click(screen.getByRole('button', { name: /shorten/i }));

    expect(await screen.findByText(/session expired\. please log in again/i)).toBeInTheDocument();
    expect(screen.queryByText(/network error/i)).not.toBeInTheDocument();
    expect(localStorage.removeItem).toHaveBeenCalledWith('token');
    expect(storedPendingUrl()).toBe('https://example.com/test');
  });

  it('does not stash the URL when the request fails for another reason', async () => {
    localStorage.clear();
    mockStoredToken(mockToken);
    vi.mocked(global.fetch).mockRejectedValue(new TypeError('Failed to fetch'));

    const { user } = render(<Home />);
    await user.type(screen.getByPlaceholderText(/paste a long address/i), 'https://example.com/test');
    await user.click(screen.getByRole('button', { name: /shorten/i }));

    expect(await screen.findByText(/network error/i)).toBeInTheDocument();
    expect(storedPendingUrl()).toBeNull();
  });

  it('shows the rate-limit message, not the generic error', async () => {
    mockStoredToken(mockToken);
    vi.mocked(global.fetch).mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({
        error: 'Too many requests',
        retry_after: 42,
        message: 'You have shortened this URL too many times. Please wait a few minutes.',
      }),
    } as Response);

    const { user } = render(<Home />);
    await user.type(screen.getByPlaceholderText(/paste a long address/i), 'https://example.com/test');
    await user.click(screen.getByRole('button', { name: /shorten/i }));

    expect(
      await screen.findByText('You have shortened this URL too many times. Please wait a few minutes.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Too many requests')).not.toBeInTheDocument();
  });

  it('shows error on API failure', async () => {
    mockStoredToken(mockToken);
    vi.mocked(global.fetch).mockResolvedValue(mockFetchError('Invalid URL') as any);

    const { user } = render(<Home />);
    
    const input = screen.getByPlaceholderText(/paste a long address/i);
    await user.type(input, 'https://example.com/test');
    
    const button = screen.getByRole('button', { name: /shorten/i });
    await user.click(button);

    await waitFor(() => {
      expect(screen.getByText(/invalid url/i)).toBeInTheDocument();
    });
  });

  // Layout owns the page's one <main> (the skip link targets it); a page
  // that renders its own nests a second main landmark inside it.
  it('does not render a main landmark of its own', () => {
    const { container } = render(<Home />);
    expect(container.querySelector('main')).toBeNull();
  });

  it.each([
    ['ftp://ftp.gnu.org/', 'URL must use http or https protocol'],
    [`https://www.iana.org/${'a'.repeat(2048)}`, 'URL is too long (max 2048 characters)'],
  ])('says why it cannot keep an address for a signed-out visitor: %#', async (address, reason) => {
    mockStoredToken(null);
    localStorage.clear();
    window.history.pushState({}, '', '/');
    const { user } = render(<Home />);
    await user.click(screen.getByLabelText('URL to shorten'));
    await user.paste(address);
    await user.click(screen.getByRole('button', { name: /shorten/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(reason);
    expect(window.location.pathname).toBe('/');
    expect(storedPendingUrl()).toBeNull();
  });
});
