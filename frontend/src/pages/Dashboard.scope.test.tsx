import { rowAction } from '../test/rowMenu';
import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '../test/test-utils';
import Dashboard from './Dashboard';

const SETTINGS = {
    custom_aliases_enabled: false,
    min_alias_length: 4,
    max_alias_length: 50,
    qr_branding_enabled: false,
    burn_after_reading_enabled: false,
    safe_link_interstitial_enabled: false,
    conditional_routing_enabled: false,
    link_in_bio_enabled: false,
};

const ORGS: { id: number; name: string; slug: string; role?: string }[] = [
    { id: 2, name: 'Acme', slug: 'acme' },
    { id: 9, name: 'Beta', slug: 'beta' },
];

const FOLDERS = [{ id: 3, name: 'Campaigns', color: '#2563eb', link_count: 1 }];
const TAGS = [{ id: 4, name: 'launch', color: '#e11d48', link_count: 1 }];

function makeLink(n: number) {
    return {
        id: n,
        code: `code${n}`,
        original_url: `https://example.com/${n}`,
        short_url: `http://localhost:3000/code${n}`,
        title: `Link ${n}`,
        click_count: 1,
        created_at: '2026-01-01T00:00:00Z',
        expires_at: null,
        has_password: false,
        notes: null,
        is_active: true,
        is_pinned: false,
        tags: [] as { id: number; name: string; color?: string }[],
        folder_id: null as number | null,
    };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
    });
}

function serve(
    links: ReturnType<typeof makeLink>[],
    options: { total?: number; orgs?: typeof ORGS; folders?: typeof FOLDERS; tags?: typeof TAGS } = {},
) {
    const orgs = options.orgs ?? [];
    const folders = options.folders ?? [];
    const tags = options.tags ?? [];
    const total = options.total ?? links.length;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        if (url.pathname === '/auth/settings') return json(SETTINGS);
        if (url.pathname === '/auth/me') return json({ total_clicks: 0 });
        if (url.pathname === '/links/sparklines') return json({ sparklines: [] });
        if (url.pathname === '/orgs') return json(orgs);
        if (url.pathname === '/folders') return json(folders);
        if (url.pathname === '/tags') return json(tags);
        if (url.pathname === '/links/bulk' && method === 'POST') return json({ links: [{}], errors: [] });
        if (url.pathname === '/links/bulk/update' && method === 'POST') {
            const ids = (JSON.parse(String(init?.body)) as { ids: number[] }).ids;
            return json({ updated: ids.length });
        }
        if (url.pathname === '/links' && method === 'GET') {
            const limit = Number(url.searchParams.get('limit') ?? 1000);
            const offset = Number(url.searchParams.get('offset') ?? 0);
            return json(links.slice(offset, offset + limit), 200, { 'X-Total-Count': String(total) });
        }
        if (url.pathname === '/links' && method === 'POST') return json(makeLink(99), 201);
        return json({});
    });
}

function listRequests() {
    return vi.mocked(fetch).mock.calls
        .map(([input, init]) => ({ url: new URL(String(input)), method: init?.method ?? 'GET' }))
        .filter(call => call.url.pathname === '/links' && call.method === 'GET')
        .map(call => call.url.searchParams);
}

function callsTo(path: string) {
    return vi.mocked(fetch).mock.calls
        .map(([input]) => new URL(String(input)))
        .filter(url => url.pathname === path);
}

function bulkUpdates() {
    return vi.mocked(fetch).mock.calls
        .filter(([input, init]) => new URL(String(input)).pathname === '/links/bulk/update' && (init?.method ?? 'GET') === 'POST')
        .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
}

describe('Dashboard folder, tag and team filters', () => {
    beforeEach(() => {
        localStorage.setItem('token', 'test-token');
    });

    it('asks for the personal list and hides the team switcher when there are no teams', async () => {
        serve([makeLink(1)]);
        render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        expect(screen.queryByRole('combobox', { name: 'Link context' })).not.toBeInTheDocument();
        expect(listRequests().some(params => params.has('org_id') || params.has('folder_id') || params.has('tag_id'))).toBe(false);
        expect(callsTo('/folders').some(url => url.searchParams.has('org_id'))).toBe(false);
        expect(callsTo('/tags').some(url => url.searchParams.has('org_id'))).toBe(false);
    });

    it('turns org, folder and tag in the URL into the link query, scoped to that team', async () => {
        serve([makeLink(1)], { orgs: ORGS, folders: FOLDERS, tags: TAGS });
        render(<Dashboard />, { route: '/dashboard?org=2&folder=3&tag=4' });
        await screen.findByRole('combobox', { name: 'Link context' });
        await waitFor(() => {
            const params = listRequests().at(-1);
            expect(params?.get('org_id')).toBe('2');
            expect(params?.get('folder_id')).toBe('3');
            expect(params?.get('tag_id')).toBe('4');
            expect(params?.get('limit')).toBe('100');
        });
        expect(callsTo('/folders').some(url => url.searchParams.get('org_id') === '2')).toBe(true);
        expect(callsTo('/tags').some(url => url.searchParams.get('org_id') === '2')).toBe(true);
        expect(callsTo('/orgs').some(url => url.searchParams.has('org_id'))).toBe(false);
    });

    it('drops a non-id in the URL instead of sending it', async () => {
        serve([makeLink(1)]);
        render(<Dashboard />, { route: '/dashboard?org=0&folder=no&tag=-2' });
        await screen.findByRole('searchbox', { name: 'Search links' });
        await waitFor(() => expect(listRequests().length).toBeGreaterThan(0));
        const params = listRequests().at(-1)!;
        expect(params.has('org_id')).toBe(false);
        expect(params.has('folder_id')).toBe(false);
        expect(params.has('tag_id')).toBe(false);
    });

    it('sends search and folder together, and resets to page 1 when the folder changes', async () => {
        const links = Array.from({ length: 25 }, (_, i) => makeLink(i + 1));
        serve(links, { folders: FOLDERS, total: 40 });
        render(<Dashboard />, { route: '/dashboard?folder=3' });
        await screen.findByRole('button', { name: 'Next page' });
        await waitFor(() => expect(listRequests().at(-1)?.get('folder_id')).toBe('3'));
        // The pointer path through animated rows is slow; the control is a button.
        fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
        expect(screen.getByText('2 / 2')).toBeInTheDocument();

        const folderFilter = screen.getByRole('combobox', { name: 'Filter by folder' });
        fireEvent.change(folderFilter, { target: { value: '' } });
        await waitFor(() => {
            expect(screen.getByText('1 / 2')).toBeInTheDocument();
            expect(listRequests().at(-1)?.has('folder_id')).toBe(false);
        });

        fireEvent.change(folderFilter, { target: { value: '3' } });
        await waitFor(() => expect(listRequests().at(-1)?.get('folder_id')).toBe('3'));
        fireEvent.change(screen.getByRole('searchbox', { name: 'Search links' }), { target: { value: 'needle' } });
        await waitFor(() => {
            const params = listRequests().at(-1);
            expect(params?.get('search')).toBe('needle');
            expect(params?.get('folder_id')).toBe('3');
        });
        // Two folder reloads of animated rows, then a debounced search.
    }, 15_000);

    it('clears folder and tag when the team changes', async () => {
        serve([makeLink(1)], { orgs: ORGS, folders: FOLDERS, tags: TAGS });
        const { user } = render(<Dashboard />, { route: '/dashboard?org=2&folder=3&tag=4' });
        await screen.findByRole('combobox', { name: 'Link context' });
        await waitFor(() => expect(listRequests().at(-1)?.get('folder_id')).toBe('3'));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Link context' }), '9');
        await waitFor(() => {
            const params = listRequests().at(-1);
            expect(params?.get('org_id')).toBe('9');
            expect(params?.has('folder_id')).toBe(false);
            expect(params?.has('tag_id')).toBe(false);
        });
        expect(window.location.search).toContain('org=9');
        expect(window.location.search).not.toContain('folder');
        expect(window.location.search).not.toContain('tag');
    });

    it('moves the selection into a folder and can take it back out', async () => {
        serve([makeLink(1)], { folders: FOLDERS });
        const { user } = render(<Dashboard />);
        await user.click(await screen.findByRole('checkbox', { name: 'Select link code1' }));
        await user.click(screen.getByRole('button', { name: 'Move to folder' }));
        const dialog = screen.getByRole('dialog', { name: 'Move to folder' });
        await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Folder' }), '3');
        await user.click(within(dialog).getByRole('button', { name: /^Move$/ }));
        await waitFor(() => expect(bulkUpdates()).toContainEqual({ ids: [1], folder_id: 3 }));

        await user.click(await screen.findByRole('checkbox', { name: 'Select link code1' }));
        await user.click(screen.getByRole('button', { name: 'Move to folder' }));
        const again = screen.getByRole('dialog', { name: 'Move to folder' });
        await user.click(within(again).getByRole('button', { name: /^Move$/ }));
        await waitFor(() => expect(bulkUpdates()).toContainEqual({ ids: [1], remove_folder: true }));
    });

    it('keeps a late list for another team out of the one on screen', async () => {
        let releaseAcme: (() => void) | undefined;
        const acmeHeld = new Promise<void>(resolve => {
            releaseAcme = resolve;
        });
        serve([makeLink(1)], { orgs: ORGS });
        const personal = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            const url = new URL(String(input));
            if (url.pathname === '/links' && (init?.method ?? 'GET') === 'GET') {
                const org = url.searchParams.get('org_id');
                if (org === '2') {
                    await acmeHeld;
                    return json([makeLink(20)], 200, { 'X-Total-Count': '1' });
                }
                if (org === '9') return json([makeLink(90)], 200, { 'X-Total-Count': '1' });
            }
            return personal(input, init);
        });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });

        await user.selectOptions(screen.getByRole('combobox', { name: 'Link context' }), '2');
        await waitFor(() => expect(listRequests().some(params => params.get('org_id') === '2')).toBe(true));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Link context' }), '9');
        expect(await screen.findByRole('checkbox', { name: 'Select link code90' })).toBeInTheDocument();

        // Acme answers last. A pin or delete meanwhile would make it look
        // like a stale copy of this list; it is another team's.
        await act(async () => {
            releaseAcme?.();
        });
        expect(screen.queryByRole('checkbox', { name: 'Select link code20' })).not.toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Select link code90' })).toBeInTheDocument();
    });

    it('does not offer the last team\'s folders while the next team\'s load', async () => {
        let releaseBeta: (() => void) | undefined;
        const betaHeld = new Promise<void>(resolve => {
            releaseBeta = resolve;
        });
        serve([makeLink(1)], { orgs: ORGS, folders: FOLDERS });
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            const url = new URL(String(input));
            if (url.pathname === '/folders' && url.searchParams.get('org_id') === '9') {
                await betaHeld;
                return json([]);
            }
            return base(input, init);
        });
        const { user } = render(<Dashboard />, { route: '/dashboard?org=2' });
        const folderFilter = await screen.findByRole('combobox', { name: 'Filter by folder' });
        await waitFor(() => expect(within(folderFilter).getByRole('option', { name: 'Campaigns' })).toBeInTheDocument());

        await user.selectOptions(screen.getByRole('combobox', { name: 'Link context' }), '9');

        await waitFor(() => {
            expect(within(folderFilter).queryByRole('option', { name: 'Campaigns' })).not.toBeInTheDocument();
        });
        await act(async () => {
            releaseBeta?.();
        });
    });

    it('drops a folder list whose body is still being read when the team changes', async () => {
        let releaseAcme: (() => void) | undefined;
        const acmeBody = new Promise<void>(resolve => {
            releaseAcme = resolve;
        });
        serve([makeLink(1)], { orgs: ORGS });
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            const url = new URL(String(input));
            if (url.pathname === '/folders' && url.searchParams.get('org_id') === '2') {
                // The answer arrives now, its body after the switch.
                return {
                    ok: true,
                    status: 200,
                    json: async () => {
                        await acmeBody;
                        return FOLDERS;
                    },
                } as Response;
            }
            return base(input, init);
        });
        const { user } = render(<Dashboard />, { route: '/dashboard?org=2' });
        const folderFilter = await screen.findByRole('combobox', { name: 'Filter by folder' });

        await user.selectOptions(screen.getByRole('combobox', { name: 'Link context' }), '9');
        await waitFor(() => expect(callsTo('/folders').some(url => url.searchParams.get('org_id') === '9')).toBe(true));
        await act(async () => {
            releaseAcme?.();
        });

        expect(within(folderFilter).queryByRole('option', { name: 'Campaigns' })).not.toBeInTheDocument();
    });

    it('goes back to the personal links when the URL names a team the user is not in', async () => {
        serve([makeLink(1)], { orgs: ORGS });
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            const url = new URL(String(input));
            if ((url.pathname === '/folders' || url.pathname === '/tags') && url.searchParams.get('org_id') === '5') {
                return json({ error: 'Not a member of this organization' }, 403);
            }
            return base(input, init);
        });
        render(<Dashboard />, { route: '/dashboard?org=5&folder=3' });

        // The team's folder list may refuse first; the page then says what it did about it.
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(
            'You are not a member of that team. Showing your personal links.',
        ));
        await waitFor(() => expect(window.location.search).toBe(''));
        await waitFor(() => {
            const params = listRequests().at(-1);
            expect(params?.has('org_id')).toBe(false);
            expect(params?.has('folder_id')).toBe(false);
        });
        expect(screen.queryByText(/Creating in/)).not.toBeInTheDocument();
        expect(screen.getByRole('alert')).not.toHaveTextContent('Not a member of this organization');
    });

    it('stays on a team when the team list could not be read', async () => {
        serve([makeLink(1)], { orgs: ORGS });
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            if (new URL(String(input)).pathname === '/orgs') return json({ error: 'Database error' }, 500);
            return base(input, init);
        });
        render(<Dashboard />, { route: '/dashboard?org=2' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        await waitFor(() => expect(callsTo('/orgs')).toHaveLength(1));

        expect(window.location.search).toBe('?org=2');
        expect(listRequests().at(-1)?.get('org_id')).toBe('2');
    });

    it('shows a team viewer the links without the actions the API refuses them', async () => {
        serve([makeLink(1)], { orgs: [{ id: 2, name: 'Acme', slug: 'acme', role: 'viewer' }], folders: FOLDERS });
        render(<Dashboard />, { route: '/dashboard?org=2' });

        expect(await screen.findByText('You can view the links in Acme. Editors and admins can add and change them.')).toBeInTheDocument();
        expect(screen.getByText('Link 1')).toBeInTheDocument();
        expect(screen.queryByLabelText('Destination URL')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Manage' })).not.toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: 'Select all on this page' })).not.toBeInTheDocument();
        // Reading stays: filters, export, and the row's own read-only actions.
        expect(screen.getByRole('combobox', { name: 'Filter by folder' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
        expect(rowAction('Show QR code for code1')).toBeInTheDocument();
        // With the menu open, so what is missing is missing.
        expect(screen.queryByRole('menuitem', { name: /^(edit|delete|clone|pin) link/i })).not.toBeInTheDocument();
    });

    it('keeps every control for a team editor', async () => {
        serve([makeLink(1)], { orgs: [{ id: 2, name: 'Acme', slug: 'acme', role: 'editor' }] });
        render(<Dashboard />, { route: '/dashboard?org=2' });

        expect(await screen.findByText('Creating in Acme')).toBeInTheDocument();
        expect(screen.getByLabelText('Destination URL')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Manage' })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Select link code1' })).toBeInTheDocument();
        expect(rowAction('Edit link code1')).toBeInTheDocument();
    });

    it('creates imported links in the open team', async () => {
        serve([makeLink(1)], { orgs: ORGS });
        const { user } = render(<Dashboard />, { route: '/dashboard?org=2' });
        await user.click(await screen.findByRole('button', { name: 'Import' }));
        const dialog = screen.getByRole('dialog');
        fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'https://example.com/imported' } });
        await user.click(within(dialog).getByRole('button', { name: 'Import All' }));
        await waitFor(() => {
            const post = vi.mocked(fetch).mock.calls.find(([input, init]) => (
                new URL(String(input)).pathname === '/links/bulk' && (init?.method ?? 'GET') === 'POST'
            ));
            expect(JSON.parse(String(post?.[1]?.body))).toEqual({
                urls: ['https://example.com/imported'],
                org_id: 2,
            });
        });
    });

    /** The caller's own list, with a link made in the team Acme, and that team's own folders and tags. */
    function servePersonalWithTeamLink(role = 'editor') {
        const teamLink = { ...makeLink(7), org_id: 2 };
        serve([makeLink(1), teamLink], { orgs: [{ id: 2, name: 'Acme', slug: 'acme', role }], folders: FOLDERS, tags: TAGS });
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            const url = new URL(String(input));
            const team = url.searchParams.get('org_id') === '2';
            if (team && url.pathname === '/folders') return json([{ id: 30, name: 'Team folder', color: null, link_count: 0 }]);
            if (team && url.pathname === '/tags') return json([{ id: 40, name: 'team tag', color: null, link_count: 0 }]);
            return base(input, init);
        });
    }

    it('offers a team link that team\'s folders and tags in the personal list', async () => {
        servePersonalWithTeamLink();
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code7' });
        await user.click(rowAction('Edit link code7'));

        const dialog = screen.getByRole('dialog', { name: 'Edit link' });
        expect(await within(dialog).findByRole('option', { name: 'Team folder' })).toBeInTheDocument();
        expect(await within(dialog).findByRole('checkbox', { name: 'team tag' })).toBeInTheDocument();
        expect(within(dialog).queryByRole('option', { name: 'Campaigns' })).not.toBeInTheDocument();
        expect(within(dialog).queryByRole('checkbox', { name: 'launch' })).not.toBeInTheDocument();
        // The lists behind the dialog are still the personal ones.
        const filter = screen.getByLabelText('Filter by folder');
        expect(within(filter).getByText('Campaigns')).toBeInTheDocument();
        expect(within(filter).queryByText('Team folder')).not.toBeInTheDocument();
    });

    it('says so when the team\'s folders and tags cannot be read', async () => {
        servePersonalWithTeamLink();
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => (
            new URL(String(input)).searchParams.get('org_id') === '2' ? json({ error: 'Database error' }, 500) : base(input, init)
        ));
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code7' });
        await user.click(rowAction('Edit link code7'));

        const dialog = screen.getByRole('dialog', { name: 'Edit link' });
        expect(await within(dialog).findByText('Could not load this team\u2019s folders and tags.')).toBeInTheDocument();
        expect(within(dialog).queryByText('No tags yet')).not.toBeInTheDocument();
    });

    it('moves selected team links into a folder of their team', async () => {
        servePersonalWithTeamLink();
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await user.click(await screen.findByRole('checkbox', { name: 'Select link code7' }));
        await user.click(screen.getByRole('button', { name: 'Move to folder' }));

        const dialog = screen.getByRole('dialog', { name: 'Move to folder' });
        await within(dialog).findByRole('option', { name: 'Team folder' });
        expect(within(dialog).queryByRole('option', { name: 'Campaigns' })).not.toBeInTheDocument();
        await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Folder' }), '30');
        await user.click(within(dialog).getByRole('button', { name: /^Move$/ }));
        await waitFor(() => expect(bulkUpdates()).toContainEqual({ ids: [7], folder_id: 30 }));
    });

    it('offers no folder for links that do not belong together', async () => {
        servePersonalWithTeamLink();
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await user.click(await screen.findByRole('checkbox', { name: 'Select link code7' }));
        await user.click(screen.getByRole('checkbox', { name: 'Select link code1' }));
        await user.click(screen.getByRole('button', { name: 'Move to folder' }));

        const dialog = screen.getByRole('dialog', { name: 'Move to folder' });
        expect(within(dialog).getAllByRole('option').map(option => option.textContent)).toEqual(['No folder']);
        expect(within(dialog).getByText(/belong to different teams/)).toBeInTheDocument();
    });

    it('does not offer changes on a link of a team where the user only views', async () => {
        servePersonalWithTeamLink('viewer');
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select link code7' })).not.toBeInTheDocument());

        expect(rowAction('Show QR code for code7')).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: /^(edit|delete|duplicate) link/i })).not.toBeInTheDocument();
        // Everything that can be ticked is ticked.
        const all = screen.getByRole('checkbox', { name: 'Select all on this page' });
        await user.click(all);
        expect(screen.getByText('1 link selected')).toBeInTheDocument();
        expect(all).toBeChecked();
    });

    it('asks again when a pin is answered before the list of a new folder', async () => {
        serve([makeLink(1), makeLink(2)], { folders: FOLDERS });
        const base = vi.mocked(fetch).getMockImplementation()!;
        let answerPin: () => void = () => {};
        const answerFolder: (() => void)[] = [];
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            const url = new URL(String(input));
            if (url.pathname === '/links/1/pin') {
                await new Promise<void>(resolve => { answerPin = resolve; });
                return json({ is_pinned: true, message: 'Link pinned' });
            }
            if (url.pathname === '/links' && url.searchParams.get('folder_id') === '3') {
                await new Promise<void>(resolve => { answerFolder.push(resolve); });
                return json([makeLink(2)], 200, { 'X-Total-Count': '1' });
            }
            return base(input, init);
        });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        await user.click(rowAction('Keep on top: link code1'));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by folder' }), '3');
        await waitFor(() => expect(answerFolder).toHaveLength(1));

        await act(async () => answerPin());
        await waitFor(() => expect(answerFolder).toHaveLength(2));
        await act(async () => answerFolder.forEach(answer => answer()));

        await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select link code1' })).not.toBeInTheDocument());
        expect(screen.getByRole('checkbox', { name: 'Select link code2' })).toBeInTheDocument();
    });

    it('asks how many links a folder holds when Manage is opened', async () => {
        serve([makeLink(1)], { folders: FOLDERS, tags: TAGS });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => (
            new URL(String(input)).pathname === '/folders' ? json([{ ...FOLDERS[0], link_count: 5 }]) : base(input, init)
        ));

        await user.click(screen.getByRole('button', { name: 'Manage' }));
        await user.click(screen.getByRole('button', { name: 'Delete folder Campaigns' }));
        expect(await screen.findByText(/5 links stay/)).toBeInTheDocument();
    });

    it('keeps the folders it has when that question fails', async () => {
        serve([makeLink(1)], { folders: FOLDERS, tags: TAGS });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => (
            new URL(String(input)).pathname === '/folders' ? json({ error: 'Database error' }, 500) : base(input, init)
        ));

        await user.click(screen.getByRole('button', { name: 'Manage' }));
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Delete folder Campaigns' })).toBeInTheDocument();
    });

    /** From now on GET `path` answers `status`; everything else as before. */
    function failReload(path: string, status = 500, error = 'Database error') {
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => (
            new URL(String(input)).pathname === path && (init?.method ?? 'GET') === 'GET'
                ? json({ error }, status)
                : base(input, init)
        ));
        return () => { vi.mocked(fetch).mockImplementation(base); };
    }

    it('files the new link as picked when the lists could not be read again after a change in Manage', async () => {
        const folders = [...FOLDERS, { id: 6, name: 'Old', color: '#2563eb', link_count: 0 }];
        const tags = [...TAGS, { id: 5, name: 'press', color: '#2563eb', link_count: 0 }];
        serve([makeLink(1)], { folders, tags });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        fireEvent.change(screen.getByLabelText('Destination URL'), { target: { value: 'https://example.com/new' } });
        await user.click(screen.getByRole('button', { name: 'Password, dates and more' }));
        await user.selectOptions(screen.getByLabelText('Folder'), '3');
        await user.click(screen.getByRole('checkbox', { name: 'launch' }));

        await user.click(screen.getByRole('button', { name: 'Manage' }));
        await waitFor(() => expect(callsTo('/tags')).toHaveLength(2));
        failReload('/folders');
        failReload('/tags');
        await user.click(await screen.findByRole('button', { name: 'Rename folder Campaigns' }));
        await user.click(screen.getByRole('button', { name: 'Save folder' }));
        await screen.findByRole('alert');
        await user.click(screen.getByRole('button', { name: 'Rename tag launch' }));
        await user.click(screen.getByRole('button', { name: 'Save tag' }));
        await waitFor(() => expect(callsTo('/tags')).toHaveLength(3));

        // What was deleted is gone all the same.
        await user.click(await screen.findByRole('button', { name: 'Delete folder Old' }));
        await user.click(screen.getByRole('button', { name: 'Delete folder' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete folder Old' })).not.toBeInTheDocument());
        await user.click(screen.getByRole('button', { name: 'Delete tag press' }));
        await user.click(screen.getByRole('button', { name: 'Delete tag' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete tag press' })).not.toBeInTheDocument());

        await user.click(screen.getByRole('button', { name: /^Shorten$/ }));
        const created = () => vi.mocked(fetch).mock.calls
            .filter(([input, init]) => new URL(String(input)).pathname === '/links' && init?.method === 'POST')
            .map(([, init]) => JSON.parse(String(init?.body)));
        await waitFor(() => expect(created()).toHaveLength(1));
        expect(created()[0]).toMatchObject({ folder_id: 3, tag_ids: [4] });
    });

    it('takes back the error about the folders once they are read', async () => {
        serve([makeLink(1)], { folders: FOLDERS, tags: TAGS });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        const works = failReload('/folders', 500, 'Folders are away');
        await user.click(screen.getByRole('button', { name: 'Manage' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Folders are away');

        works();
        await user.click(screen.getByRole('button', { name: 'Manage' }));
        await user.click(screen.getByRole('button', { name: 'Manage' }));

        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });

    it('keeps the error about the tags when only the folders are read again', async () => {
        serve([makeLink(1)], { folders: FOLDERS, tags: TAGS });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        failReload('/tags');
        const foldersWork = failReload('/folders');
        await user.click(screen.getByRole('button', { name: 'Manage' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Database error');
        await waitFor(() => expect(callsTo('/folders')).toHaveLength(2));

        foldersWork();
        await user.click(screen.getByRole('button', { name: 'Rename folder Campaigns' }));
        await user.click(screen.getByRole('button', { name: 'Save folder' }));
        await waitFor(() => expect(callsTo('/folders')).toHaveLength(3));
        await act(async () => {});

        expect(screen.getByRole('alert')).toHaveTextContent('Database error');
    });

    it('leaves another error alone when the folders are read', async () => {
        serve([makeLink(1)], { folders: FOLDERS, tags: TAGS });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        await screen.findByRole('checkbox', { name: 'Select link code1' });
        failReload('/links/export', 500, 'Export failed');
        await user.click(screen.getByRole('button', { name: /export/i }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Export failed');

        await user.click(screen.getByRole('button', { name: 'Manage' }));
        await waitFor(() => expect(callsTo('/folders')).toHaveLength(2));
        await act(async () => {});

        expect(screen.getByRole('alert')).toHaveTextContent('Export failed');
    });

    it('takes a tag deleted or renamed in Manage off the rows', async () => {
        const link = { ...makeLink(1), tags: [{ id: 4, name: 'launch', color: '#e11d48' }, { id: 5, name: 'press', color: '#2563eb' }] };
        let tags = [...TAGS, { id: 5, name: 'press', color: '#2563eb', link_count: 1 }];
        serve([link]);
        const base = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            const { pathname } = new URL(String(input));
            if (pathname === '/tags/4' && init?.method === 'DELETE') {
                tags = tags.filter(tag => tag.id !== 4);
                return json({});
            }
            if (pathname === '/tags/5' && init?.method === 'PUT') {
                tags = tags.map(tag => ({ ...tag, name: 'media' }));
                return json({});
            }
            if (pathname === '/tags') return json(tags);
            return base(input, init);
        });
        const { user } = render(<Dashboard />, { route: '/dashboard' });
        const row = (await screen.findByRole('checkbox', { name: 'Select link code1' })).closest<HTMLElement>('.link-row')!;
        expect(within(row).getByText('launch')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Manage' }));
        await user.click(await screen.findByRole('button', { name: 'Delete tag launch' }));
        await user.click(screen.getByRole('button', { name: 'Delete tag' }));
        await waitFor(() => expect(within(row).queryByText('launch')).not.toBeInTheDocument());

        await user.click(screen.getByRole('button', { name: 'Rename tag press' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Tag name' }), { target: { value: 'media' } });
        await user.click(screen.getByRole('button', { name: 'Save tag' }));
        expect(await within(row).findByText('media')).toBeInTheDocument();
        expect(within(row).queryByText('press')).not.toBeInTheDocument();
        // The search in the browser goes by the new name as well.
        await user.type(screen.getByRole('searchbox', { name: 'Search links' }), 'media');
        expect(screen.getByRole('checkbox', { name: 'Select link code1' })).toBeInTheDocument();
        expect(listRequests()).toHaveLength(1);
    });
});
