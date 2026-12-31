import { rowAction, findRowAction } from '../test/rowMenu';
import { StrictMode } from 'react';
import { mockStoredToken, storedPendingUrl } from '../test/storage';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { fireEvent, render, screen, wait, waitFor, within } from '../test/test-utils';
import Dashboard from './Dashboard';
import { mockFetchError, mockFetchResponse, mockToken, mockLink } from '../test/test-utils';
import { ToastContainer } from '../components/Toast';

// The list is asked for a page at a time (`/links?limit=100`), so match on the
// path and not on how the URL ends.
const isLinkList = (url: string) => url.split('?')[0].endsWith('/links');

describe('Dashboard Page', () => {
  beforeEach(() => {
    vi.mocked(global.fetch).mockReset();
    mockStoredToken(mockToken);
  });

  it('redirects to login if not authenticated', async () => {
    mockStoredToken(null);
    render(<Dashboard />);

    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining('/links?'), expect.anything());
  });

  it('shows no list and no form while the links load', () => {
    vi.mocked(global.fetch).mockImplementation(() =>
      new Promise(() => {}) // Never resolves
    );

    const { container } = render(<Dashboard />);
    expect(container.querySelector('.animate-pulse')).toBeInTheDocument();
    expect(screen.queryByLabelText('Destination URL')).not.toBeInTheDocument();
  });

  it('fetches and displays links', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse([mockLink]) as any
    );

    render(<Dashboard />);

    await waitFor(() => {
      // Link code should appear (may be multiple times - in URL display)
      expect(screen.getAllByText(/abc123/i).length).toBeGreaterThan(0);
    });
  });

  it('shows empty state when no links', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse([]) as any
    );

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText(/no links yet/i)).toBeInTheDocument();
    });
  });

  it('displays click count for links', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse([mockLink]) as any
    );

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText(/42 clicks/i)).toBeInTheDocument();
    });
  });

  it('renders create link form', async () => {
    // Mock both links and settings API calls
    vi.mocked(global.fetch).mockImplementation((url) => {
      if (typeof url === 'string' && url.includes('/settings')) {
        return Promise.resolve(mockFetchResponse({
          custom_aliases_enabled: true,
          min_alias_length: 5,
          max_alias_length: 25,
          account_deletion_enabled: false,
        })) as any;
      }
      return Promise.resolve(mockFetchResponse([])) as any;
    });

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByLabelText('Destination URL')).toBeInTheDocument();
    });
  });

  it('prefills the create field from a pending homepage URL and then forgets it', async () => {
    localStorage.setItem('opn.pendingUrl', JSON.stringify({ url: 'https://example.com/long', savedAt: Date.now() }));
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

    render(
      <StrictMode>
        <Dashboard />
      </StrictMode>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Destination URL')).toHaveValue(
        'https://example.com/long'
      );
    });
    expect(storedPendingUrl()).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('drops an invalid pending URL without showing an error', async () => {
    localStorage.setItem('opn.pendingUrl', JSON.stringify({ url: 'javascript:alert(1)', savedAt: Date.now() }));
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
      expect(screen.getByLabelText('Destination URL')).toHaveValue('');
    });
    expect(storedPendingUrl()).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('creates new link on form submission', async () => {
    // Folders, tags and teams are fetched beside the link list, so a
    // once-chain would be spent before the create request.
    vi.mocked(global.fetch).mockImplementation((url, init) => {
      const href = String(url);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST' && href.split('?')[0].endsWith('/links')) {
        return mockFetchResponse(mockLink) as any;
      }
      return mockFetchResponse([]) as any;
    });

    const { user } = render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByLabelText('Destination URL')).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText('Destination URL'), 'https://test.com');
    await user.click(screen.getByRole('button', { name: 'Shorten' }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/links'),
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  it('keeps the URL being created when the session ended while the page was open', async () => {
    localStorage.clear();
    vi.mocked(global.fetch).mockImplementation((_url, init) => {
      if (init?.method === 'POST') {
        return mockFetchError('Invalid or expired credentials', 401) as any;
      }
      return mockFetchResponse([]) as any;
    });

    const { user } = render(<Dashboard />);
    await user.type(await screen.findByLabelText('Destination URL'), 'https://test.com/long');
    await user.click(screen.getByRole('button', { name: 'Shorten' }));

    expect(await screen.findByText(/session expired\. please log in again/i)).toBeInTheDocument();
    expect(screen.queryByText(/network error/i)).not.toBeInTheDocument();
    expect(localStorage.removeItem).toHaveBeenCalledWith('token');
    expect(storedPendingUrl()).toBe('https://test.com/long');
  });

  it('uses the local calendar date as the create expiration minimum, not UTC', async () => {
    vi.mocked(global.fetch).mockResolvedValue(mockFetchResponse([]) as any);
    const year = vi.spyOn(Date.prototype, 'getFullYear').mockReturnValue(2026);
    const month = vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(8);
    const day = vi.spyOn(Date.prototype, 'getDate').mockReturnValue(17);
    const iso = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-09-18T03:00:00.000Z');

    try {
      const { user } = render(<Dashboard />);
      await user.type(await screen.findByLabelText('Destination URL'), 'https://test.com');
      await user.click(screen.getByText(/password, dates and more/i));
      expect(screen.getByLabelText(/^expiration$/i)).toHaveAttribute('min', '2026-09-17');
    } finally {
      year.mockRestore();
      month.mockRestore();
      day.mockRestore();
      iso.mockRestore();
    }
  });

  it('shows advanced options when toggled', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse([]) as any
    );

    const { user } = render(<Dashboard />);

    const url = await screen.findByLabelText('Destination URL');
    // Nothing but the one field until there is an address to do it with.
    expect(screen.queryByText(/password, dates and more/i)).not.toBeInTheDocument();
    await user.type(url, 'https://test.com');
    await user.click(screen.getByText(/password, dates and more/i));

    await waitFor(() => {
      expect(screen.getByText(/password protection/i)).toBeInTheDocument();
      // Label is "Expiration" not "Expiration Date" in create form
      expect(screen.getByText(/expiration/i)).toBeInTheDocument();
    });
  });

  it('has search input when links exist', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse([mockLink]) as any
    );

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/search links/i)).toBeInTheDocument();
    });
  });

  it('shows total clicks statistic', async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      mockFetchResponse([mockLink]) as any
    );

    render(<Dashboard />);

    await waitFor(() => {
      // Should show link count and click count in header
      expect(screen.getByText(/1 link/i)).toBeInTheDocument();
    });
  });

  it('counts one link and one click in the singular', async () => {
    mockDashboardFetch((requestUrl) => {
      if (isLinkList(requestUrl)) {
        return mockFetchResponse([{ ...mockLink, click_count: 1 }]);
      }
      return mockFetchResponse([]);
    });

    render(<Dashboard />);

    expect(await screen.findByText('1 link')).toBeInTheDocument();
    expect(screen.getByText('1 click in all')).toBeInTheDocument();
    expect(screen.queryByText('1 links')).not.toBeInTheDocument();
    expect(screen.queryByText('1 clicks in all')).not.toBeInTheDocument();
  });

  it('counts a single valid URL and a single imported link in the singular', async () => {
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'POST' && requestUrl.includes('/links/bulk')) {
        return mockFetchResponse({ links: [mockLink], errors: ['ftp://example.com: invalid URL'] });
      }
      return mockFetchResponse([]);
    });

    const { user } = render(<Dashboard />);
    await user.click(await screen.findByRole('button', { name: /^import( a list)?$/i }));
    await user.type(screen.getByPlaceholderText(/page1/i), 'https://example.com/a');
    expect(screen.getByText('1 valid URL')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /import all/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Created 1 link\. 1 failed/);
  });

  it('keeps the edit modal open when the update endpoint rejects the save', async () => {
    vi.mocked(global.fetch).mockImplementation((url, options) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/settings')) {
        return mockFetchResponse({
          custom_aliases_enabled: true,
          min_alias_length: 5,
          max_alias_length: 50,
          conditional_routing_enabled: false,
        }) as any;
      }
      if (requestUrl.endsWith('/links/1') && options?.method === 'PUT') {
        return mockFetchError('Update rejected', 422) as any;
      }
      if (requestUrl.includes('/links/sparklines')) {
        return mockFetchResponse({ sparklines: [] }) as any;
      }
      return mockFetchResponse([mockLink]) as any;
    });

    const { user } = render(<Dashboard />);
    await user.click(await findRowAction(/edit link/i));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /edit link/i })).toBeInTheDocument();
      expect(screen.getAllByText('Update rejected').length).toBeGreaterThan(0);
    });
  });

  /** Open the edit dialog of the only link and save, with the update endpoint refusing it. */
  async function saveRefusedWith(status: number, message: string) {
    vi.mocked(global.fetch).mockImplementation((url, options) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/settings')) {
        return mockFetchResponse({
          custom_aliases_enabled: true,
          min_alias_length: 5,
          max_alias_length: 50,
          conditional_routing_enabled: false,
        }) as any;
      }
      if (requestUrl.endsWith('/links/1') && options?.method === 'PUT') {
        return mockFetchError(message, status) as any;
      }
      if (requestUrl.includes('/links/sparklines')) {
        return mockFetchResponse({ sparklines: [] }) as any;
      }
      return mockFetchResponse([mockLink]) as any;
    });

    const { user } = render(<Dashboard />);
    await user.click(await findRowAction(/edit link/i));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    return within(await screen.findByRole('dialog')).findByRole('alert');
  }

  it('tells the user a link deleted elsewhere is gone when the save is refused as a permission error', async () => {
    const alert = await saveRefusedWith(403, "You don't have permission to modify this link");

    expect(alert).toHaveTextContent('This link no longer exists or you no longer have access to it.');
    expect(alert).not.toHaveTextContent(/permission/i);
  });

  it('keeps the message of any other refused save, including another 403', async () => {
    const alert = await saveRefusedWith(403, 'This domain is blocked');

    expect(alert).toHaveTextContent('This domain is blocked');
  });

  const linkA = {
    ...mockLink,
    id: 1,
    code: 'aaa111',
    is_active: true,
    is_pinned: false,
  };
  const linkB = {
    ...mockLink,
    id: 2,
    code: 'bbb222',
    original_url: 'https://example.com/other',
    short_url: 'http://localhost:3000/bbb222',
    is_active: true,
    is_pinned: false,
  };

  function mockDashboardFetch(handler: (url: string, options?: RequestInit) => Promise<unknown> | unknown) {
    vi.mocked(global.fetch).mockImplementation((url, options) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/settings')) {
        return mockFetchResponse({
          custom_aliases_enabled: true,
          min_alias_length: 5,
          max_alias_length: 50,
        }) as any;
      }
      if (requestUrl.includes('/links/sparklines')) {
        return mockFetchResponse({ sparklines: [] }) as any;
      }
      return handler(requestUrl, options as RequestInit) as any;
    });
  }

  it('names every row control after its link, so each one is unique', async () => {
    mockDashboardFetch(() => mockFetchResponse([linkA, linkB]));

    render(<Dashboard />);
    await screen.findByRole('button', { name: 'More for aaa111' });

    for (const code of ['aaa111', 'bbb222']) {
      for (const name of [
        `Copy short URL for ${code}`,
        `Copy source URL for ${code}`,
        `More for ${code}`,
      ]) {
        expect(screen.getByRole('button', { name })).toBeInTheDocument();
      }
      for (const name of [
        `Preview destination for ${code}`,
        `Keep on top: link ${code}`,
        `Duplicate link ${code}`,
        `Share link ${code}`,
        `Show QR code for ${code}`,
        `Edit link ${code}`,
        `Delete link ${code}`,
      ]) {
        expect(rowAction(name)).toBeInTheDocument();
      }
      expect(screen.getByRole('link', { name: new RegExp(`^42 clicks in all ?, analytics for ${code}$`) })).toBeInTheDocument();
    }
  });

  it('keeps both links removed when two deletes finish out of order', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const deleteResolvers: Array<() => void> = [];
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'DELETE') {
        return new Promise((resolve) => {
          deleteResolvers.push(() =>
            resolve({
              ok: true,
              status: 200,
              json: () => Promise.resolve({}),
            }),
          );
        });
      }
      return mockFetchResponse([linkA, linkB]);
    });

    const { user } = render(<Dashboard />);
    expect((await screen.findAllByText(/aaa111/i)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/bbb222/i).length).toBeGreaterThan(0);

    await user.click(rowAction('Delete link aaa111'));
    await user.click(rowAction('Delete link bbb222'));
    expect(deleteResolvers.length).toBe(2);
    deleteResolvers.forEach((resolve) => resolve());

    await waitFor(() => {
      expect(screen.queryAllByText(/aaa111/i)).toHaveLength(0);
      expect(screen.queryAllByText(/bbb222/i)).toHaveLength(0);
    });
  });

  it('does not resurrect a deleted link when a slower fetchLinks resolves', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    let resolveSecondFetch: (value: unknown) => void = () => {};
    const secondFetch = new Promise((resolve) => {
      resolveSecondFetch = resolve;
    });
    let linksGets = 0;
    let staleResponseDelivered = false;
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'POST' && requestUrl.endsWith('/links')) {
        return mockFetchResponse({ ...linkB, id: 3, code: 'ccc333' });
      }
      if (options?.method === 'DELETE') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
        });
      }
      if (isLinkList(requestUrl) && options?.method !== 'POST') {
        linksGets += 1;
        if (linksGets === 1) {
          return mockFetchResponse([linkA, linkB]);
        }
        return secondFetch.then(() => {
          staleResponseDelivered = true;
          return {
            ok: true,
            status: 200,
            json: () => Promise.resolve([linkA, linkB, { ...linkA, id: 3, code: 'ccc333' }]),
          };
        });
      }
      return mockFetchResponse([linkA, linkB]);
    });

    const { user } = render(<Dashboard />);
    expect((await screen.findAllByText(/aaa111/i)).length).toBeGreaterThan(0);

    await user.type(screen.getByLabelText('Destination URL'), 'https://created.example');
    await user.click(screen.getByRole('button', { name: 'Shorten' }));

    await waitFor(() => {
      expect(linksGets).toBe(2);
    });

    await user.click(rowAction(/delete link/i));
    await waitFor(() => {
      expect(screen.queryAllByText(/aaa111/i)).toHaveLength(0);
    });

    resolveSecondFetch(undefined);

    await waitFor(() => {
      expect(staleResponseDelivered).toBe(true);
    });
    expect(screen.queryAllByText(/aaa111/i)).toHaveLength(0);
    expect(screen.getAllByText(/bbb222/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ccc333/i).length).toBeGreaterThan(0);
  });

  it('fetches sparklines in bounded id batches', async () => {
    const many = Array.from({ length: 150 }, (_, i) => ({
      ...mockLink,
      id: i + 1,
      code: `c${String(i + 1).padStart(3, '0')}`,
      is_active: true,
      is_pinned: false,
    }));
    mockDashboardFetch((requestUrl) => {
      if (requestUrl.includes('/links/sparklines')) {
        return mockFetchResponse({ sparklines: [] });
      }
      if (isLinkList(requestUrl)) {
        return mockFetchResponse(many);
      }
      return mockFetchResponse([]);
    });

    render(<Dashboard />);
    expect(await screen.findByText(/150 links/i)).toBeInTheDocument();

    await waitFor(() => {
      const sparkCalls = vi.mocked(global.fetch).mock.calls.filter(([url]) =>
        String(url).includes('/links/sparklines'),
      );
      expect(sparkCalls.length).toBeGreaterThan(1);
      for (const [url] of sparkCalls) {
        const ids = new URL(String(url)).searchParams.get('ids')?.split(',') ?? [];
        expect(ids.length).toBeLessThanOrEqual(80);
      }
    });
  });

  /**
   * A dashboard whose sparkline endpoint answers with a chart for every id it
   * is asked about, except where `failSparklines` says to refuse. `clone`
   * adds a link to the account, as the real endpoint does.
   */
  function mockSparklineDashboard(
    initial: typeof linkA[],
    failSparklines: (ids: number[]) => boolean = () => false,
  ) {
    let account = [...initial];
    vi.mocked(global.fetch).mockImplementation((url, options) => {
      const requestUrl = String(url);
      if (requestUrl.endsWith('/auth/settings')) {
        return mockFetchResponse({
          custom_aliases_enabled: true,
          min_alias_length: 5,
          max_alias_length: 50,
        }) as any;
      }
      if (requestUrl.includes('/links/sparklines')) {
        const ids = (new URL(requestUrl).searchParams.get('ids') ?? '').split(',').map(Number);
        if (failSparklines(ids)) {
          return mockFetchError('sparklines unavailable', 500) as any;
        }
        return mockFetchResponse({
          sparklines: ids.map((id) => ({
            link_id: id,
            data: [1, 2, 3],
            labels: ['a', 'b', 'c'],
            last_30_days: 6,
            previous_30_days: 4,
          })),
        }) as any;
      }
      if (options?.method === 'POST' && requestUrl.endsWith('/pin')) {
        return mockFetchResponse({ is_pinned: true, message: 'Pinned' }) as any;
      }
      if (options?.method === 'POST' && requestUrl.endsWith('/clone')) {
        const id = Math.max(...account.map((l) => l.id)) + 1;
        account = [...account, { ...linkA, id, code: `clone${id}` }];
        return mockFetchResponse({ code: `clone${id}` }) as any;
      }
      if (options?.method === 'PUT') {
        return mockFetchResponse({}) as any;
      }
      if (options?.method === 'DELETE') {
        const id = Number(requestUrl.split('/').pop());
        account = account.filter((l) => l.id !== id);
        return mockFetchResponse({}) as any;
      }
      if (isLinkList(requestUrl)) {
        return mockFetchResponse(account) as any;
      }
      return mockFetchResponse([]) as any;
    });
  }

  /** The ids of every sparkline request made so far, one list per request. */
  const sparklineRequests = () =>
    vi.mocked(global.fetch).mock.calls
      .filter(([url]) => String(url).includes('/links/sparklines'))
      .map(([url]) => (new URL(String(url)).searchParams.get('ids') ?? '').split(',').map(Number));

  /** How many times the link list itself has been loaded. */
  const linkListLoads = () =>
    vi.mocked(global.fetch).mock.calls.filter(
      ([url, options]) => isLinkList(String(url)) && !(options as RequestInit | undefined)?.method,
    ).length;

  /** The rows that show their clicks beside those of the 30 days before. */
  const comparisons = () => screen.queryAllByText('before: 4');

  /** Let any request an effect would fire after the last interaction go out. */
  const settle = () => act(() => wait(50));

  it('does not ask for sparklines again when a link is pinned, edited or deleted', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockSparklineDashboard([linkA, linkB]);

    const { user } = render(<Dashboard />);
    await waitFor(() => expect(comparisons()).toHaveLength(2));
    expect(sparklineRequests()).toEqual([[1, 2]]);

    // Pinning replaces the links array without changing which links there are.
    await user.click(rowAction('Keep on top: link aaa111'));
    await findRowAction('Unpin link aaa111');
    await settle();
    expect(sparklineRequests()).toEqual([[1, 2]]);
    expect(comparisons()).toHaveLength(2);

    // Saving an edit reloads the list into the same links.
    const loadsBeforeEdit = linkListLoads();
    await user.click(rowAction('Edit link aaa111'));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(linkListLoads()).toBe(loadsBeforeEdit + 1));
    await settle();
    expect(sparklineRequests()).toEqual([[1, 2]]);

    // Deleting removes a chart and needs no request for the others.
    await user.click(rowAction('Delete link bbb222'));
    await waitFor(() => expect(screen.queryAllByText(/bbb222/i)).toHaveLength(0));
    await settle();
    expect(sparklineRequests()).toEqual([[1, 2]]);
    expect(comparisons()).toHaveLength(1);
  });

  it('asks only for the new link after a clone', async () => {
    mockSparklineDashboard([linkA, linkB]);

    const { user } = render(<Dashboard />);
    await waitFor(() => expect(comparisons()).toHaveLength(2));

    await user.click(rowAction('Duplicate link aaa111'));
    await waitFor(() => expect(comparisons()).toHaveLength(3));
    expect(sparklineRequests()).toEqual([[1, 2], [3]]);
  });

  it('keeps the charts it has when the request for a new link fails', async () => {
    mockSparklineDashboard([linkA, linkB], (ids) => ids.includes(3));

    const { user } = render(<Dashboard />);
    await waitFor(() => expect(comparisons()).toHaveLength(2));

    await user.click(rowAction('Duplicate link aaa111'));
    await waitFor(() => expect(sparklineRequests()).toEqual([[1, 2], [3]]));
    expect(await screen.findAllByText(/clone3/i)).not.toHaveLength(0);
    await settle();
    expect(comparisons()).toHaveLength(2);
  });

  it('shows bulk-import API errors from the errors array', async () => {
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'POST' && requestUrl.includes('/links/bulk')) {
        return Promise.resolve({
          ok: false,
          status: 403,
          json: () => Promise.resolve({
            links: [],
            errors: ['Please verify your email before creating links'],
          }),
        });
      }
      return mockFetchResponse([]);
    });

    const { user } = render(<Dashboard />);
    await user.click(await screen.findByRole('button', { name: /^import( a list)?$/i }));
    await user.type(screen.getByPlaceholderText(/page1/i), 'https://example.com/a');
    await user.click(screen.getByRole('button', { name: /import all/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/please verify your email/i);
  });

  it('does not treat a failed links fetch as an empty account', async () => {
    mockDashboardFetch((requestUrl) => {
      if (isLinkList(requestUrl)) {
        return mockFetchError('Database down', 500);
      }
      return mockFetchResponse([]);
    });

    render(<Dashboard />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/database down/i);
    expect(screen.queryByText(/no links yet/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/create your first shortened link/i)).not.toBeInTheDocument();
  });

  it('does not clear search when Escape closes the edit modal', async () => {
    mockDashboardFetch(() => mockFetchResponse([linkA, linkB]));
    const { user } = render(<Dashboard />);
    const search = await screen.findByPlaceholderText(/search links/i);
    await user.type(search, 'aaa111');
    expect(search).toHaveValue('aaa111');

    await user.click(rowAction(/edit link/i));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByPlaceholderText(/search links/i)).toHaveValue('aaa111');
  });

  it('keeps both pin updates when two pins finish out of order', async () => {
    const pinResolvers: Array<() => void> = [];
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'POST' && requestUrl.includes('/pin')) {
        return new Promise((resolve) => {
          pinResolvers.push(() =>
            resolve({
              ok: true,
              status: 200,
              json: () => Promise.resolve({ is_pinned: true, message: 'Pinned' }),
            }),
          );
        });
      }
      return mockFetchResponse([linkA, linkB]);
    });

    const { user } = render(<Dashboard />);
    await user.click(await findRowAction('Keep on top: link aaa111'));
    await user.click(rowAction('Keep on top: link bbb222'));
    expect(pinResolvers.length).toBe(2);
    pinResolvers.forEach((resolve) => resolve());

    await waitFor(() => {
      expect(screen.getAllByRole('img', { name: 'Pinned' })).toHaveLength(2);
    });
  });

  it('clones a link via POST /clone and shows the new code', async () => {
    const cloned = {
      ...linkA,
      id: 3,
      code: 'cloned9',
      short_url: 'http://localhost:3000/cloned9',
    };
    let currentLinks = [linkA];
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'POST' && requestUrl.includes('/clone')) {
        currentLinks = [linkA, cloned];
        return mockFetchResponse(cloned);
      }
      if (isLinkList(requestUrl)) {
        return mockFetchResponse(currentLinks);
      }
      return mockFetchResponse(currentLinks);
    });

    const { user } = render(
      <>
        <Dashboard />
        <ToastContainer />
      </>,
    );
    await user.click(await findRowAction(/duplicate link/i));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/links/1/clone'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(await screen.findByText(/link cloned! new code: cloned9/i)).toBeInTheDocument();
    expect(screen.getAllByText(/cloned9/i).length).toBeGreaterThan(0);
  });

  it('shows an error toast when clone fails and does not add a link', async () => {
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'POST' && requestUrl.includes('/clone')) {
        return mockFetchError('Clone failed', 500);
      }
      return mockFetchResponse([linkA]);
    });

    const { user } = render(
      <>
        <Dashboard />
        <ToastContainer />
      </>,
    );
    await user.click(await findRowAction(/duplicate link/i));

    expect(await screen.findByText(/clone failed/i)).toBeInTheDocument();
    expect(screen.queryAllByText(/cloned9/i)).toHaveLength(0);
  });

  it('unpins a pinned link via POST /pin', async () => {
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'POST' && requestUrl.includes('/pin')) {
        return mockFetchResponse({ is_pinned: false, message: 'Link unpinned' });
      }
      return mockFetchResponse([{ ...linkA, is_pinned: true }]);
    });

    const { user } = render(<Dashboard />);
    await user.click(await findRowAction(/^unpin link /i));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/links/1/pin'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(await findRowAction(/^keep on top: link /i)).toBeInTheDocument();
  });

  it('lists pinned links before unpinned links even when the pinned one is older', async () => {
    const olderPinned = {
      ...linkA,
      id: 1,
      code: 'oldpin',
      is_pinned: true,
      created_at: '2024-01-01T00:00:00Z',
    };
    const newerUnpinned = {
      ...linkB,
      id: 2,
      code: 'newunp',
      is_pinned: false,
      created_at: '2024-12-01T00:00:00Z',
    };
    mockDashboardFetch(() => mockFetchResponse([newerUnpinned, olderPinned]));

    render(<Dashboard />);
    await findRowAction(/^unpin link /i);

    const hrefs = screen.getAllByRole('link')
      .map((el) => el.getAttribute('href') || '')
      .filter((href) => href.endsWith('/oldpin') || href.endsWith('/newunp'));
    expect(hrefs[0]).toMatch(/\/oldpin$/);
    expect(hrefs[1]).toMatch(/\/newunp$/);
    expect(screen.getByLabelText('Pinned')).toBeInTheDocument();
  });

  it('keeps newer pinned links above older pinned links', async () => {
    const pinOld = {
      ...linkA,
      id: 1,
      code: 'pinold',
      is_pinned: true,
      created_at: '2024-01-01T00:00:00Z',
    };
    const pinNew = {
      ...linkB,
      id: 2,
      code: 'pinnew',
      is_pinned: true,
      created_at: '2024-06-01T00:00:00Z',
    };
    mockDashboardFetch(() => mockFetchResponse([pinOld, pinNew]));

    render(<Dashboard />);
    expect(await screen.findAllByRole('img', { name: 'Pinned' })).toHaveLength(2);

    const hrefs = screen.getAllByRole('link')
      .map((el) => el.getAttribute('href') || '')
      .filter((href) => href.endsWith('/pinold') || href.endsWith('/pinnew'));
    expect(hrefs[0]).toMatch(/\/pinnew$/);
    expect(hrefs[1]).toMatch(/\/pinold$/);
  });

  it('rejects an alias shorter than the configured minimum without POSTing', async () => {
    mockDashboardFetch(() => mockFetchResponse([]));

    const { user } = render(<Dashboard />);
    await waitFor(() => {
      expect(screen.getByLabelText('Destination URL')).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText('Destination URL'), 'https://test.com');
    await user.type(screen.getByLabelText(/custom alias/i), 'abc');
    await user.click(screen.getByRole('button', { name: 'Shorten' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 5 characters/i);
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/links'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('rejects an alias longer than the configured maximum without POSTing', async () => {
    mockDashboardFetch(() => mockFetchResponse([]));

    const { user } = render(<Dashboard />);
    await user.type(await screen.findByLabelText('Destination URL'), 'https://test.com');
    fireEvent.change(screen.getByLabelText(/custom alias/i), {
      target: { value: 'a'.repeat(51) },
    });
    await user.click(screen.getByRole('button', { name: 'Shorten' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/at most 50 characters/i);
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/links'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('strips invalid characters from the alias as the user types', async () => {
    mockDashboardFetch(() => mockFetchResponse([]));

    const { user } = render(<Dashboard />);
    await user.type(await screen.findByLabelText('Destination URL'), 'https://test.com');
    const aliasInput = screen.getByLabelText(/custom alias/i);
    await user.type(aliasInput, 'my link!');
    expect(aliasInput).toHaveValue('mylink');
  });

  it('rejects an alias that starts with a hyphen without POSTing', async () => {
    mockDashboardFetch(() => mockFetchResponse([]));

    const { user } = render(<Dashboard />);
    await user.type(await screen.findByLabelText('Destination URL'), 'https://test.com');
    await user.type(screen.getByLabelText(/custom alias/i), '-mylink');
    await user.click(screen.getByRole('button', { name: 'Shorten' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /cannot start or end with hyphen or underscore/i,
    );
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/links'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('rejects an alias that ends with an underscore without POSTing', async () => {
    mockDashboardFetch(() => mockFetchResponse([]));

    const { user } = render(<Dashboard />);
    await user.type(await screen.findByLabelText('Destination URL'), 'https://test.com');
    await user.type(screen.getByLabelText(/custom alias/i), 'mylink_');
    await user.click(screen.getByRole('button', { name: 'Shorten' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /cannot start or end with hyphen or underscore/i,
    );
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/links'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('posts a valid custom alias when creating a link', async () => {
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'POST' && requestUrl.endsWith('/links')) {
        return mockFetchResponse({ ...linkA, code: 'my-link-123' });
      }
      return mockFetchResponse([]);
    });

    const { user } = render(<Dashboard />);
    await user.type(await screen.findByLabelText('Destination URL'), 'https://test.com');
    await user.type(screen.getByLabelText(/custom alias/i), 'my-link-123');
    await user.click(screen.getByRole('button', { name: 'Shorten' }));

    await waitFor(() => {
      const createCall = vi.mocked(global.fetch).mock.calls.find(
        ([url, options]) =>
          String(url).endsWith('/links') && (options as RequestInit | undefined)?.method === 'POST',
      );
      expect(createCall).toBeDefined();
      expect(JSON.parse((createCall![1] as RequestInit).body as string)).toEqual(
        expect.objectContaining({
          original_url: 'https://test.com',
          custom_alias: 'my-link-123',
        }),
      );
    });
  });

  it('leaves no error on the page once a refused edit was corrected and saved', async () => {
    let refused = false;
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'PUT') {
        if (refused) return mockFetchResponse(linkA);
        refused = true;
        return mockFetchError('Invalid URL format', 400);
      }
      return mockFetchResponse(isLinkList(requestUrl) ? [linkA] : []);
    });
    const { user } = render(<Dashboard />);
    await user.click(await findRowAction('Edit link aaa111'));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Invalid URL format');

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    [403, { error: "You don't have permission to delete this link" }, "You don't have permission to delete this link"],
    [429, { error: 'Too many requests', message: 'Rate limit exceeded. Please try again in 12 seconds.' }, 'Please try again in 12 seconds.'],
  ])('says why a delete was refused (%s)', async (status, body, text) => {
    mockDashboardFetch((requestUrl, options) => {
      if (options?.method === 'DELETE') {
        return Promise.resolve({ ok: false, status, json: () => Promise.resolve(body) });
      }
      return mockFetchResponse(isLinkList(requestUrl) ? [linkA] : []);
    });
    const { user } = render(<Dashboard />);
    await user.click(await findRowAction('Delete link aaa111'));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('says why a pin was refused', async () => {
    mockDashboardFetch((requestUrl) => {
      if (requestUrl.endsWith('/pin')) return mockFetchError("You don't have permission to modify this link", 403);
      return mockFetchResponse(isLinkList(requestUrl) ? [linkA] : []);
    });
    const { user } = render(<><Dashboard /><ToastContainer /></>);
    await user.click(await findRowAction('Keep on top: link aaa111'));
    expect(await screen.findByText("You don't have permission to modify this link")).toBeInTheDocument();
  });

  it.each([
    ['AbortError', false],
    ['NotAllowedError', true],
  ])('after the share sheet of a phone ends with %s, its own share dialog opens: %s', async (name, opens) => {
    const share = vi.fn().mockRejectedValue(new DOMException('', name));
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
    try {
      mockDashboardFetch((requestUrl) => mockFetchResponse(isLinkList(requestUrl) ? [linkA] : []));
      const { user } = render(<Dashboard />);
      await user.click(await findRowAction('Share link aaa111'));
      expect(share).toHaveBeenCalledOnce();
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(screen.queryByRole('dialog', { name: 'Share link' }) !== null).toBe(opens);
    } finally {
      agent.mockRestore();
      Reflect.deleteProperty(navigator, 'share');
    }
  });
});
