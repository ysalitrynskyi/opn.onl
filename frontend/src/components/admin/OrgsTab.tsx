import { API_ENDPOINTS } from '../../config/api';
import { pluralize } from '../../utils/plural';
import { formatDate, listClass, pageOf, PER_PAGE, usePagedList } from './lib';
import { ListHead, NotLoaded, Pager, SearchField } from './parts';
import type { AdminOrg, AdminTools } from './types';

export default function OrgsTab({ tools }: { tools: AdminTools }) {
    const search = (tools.params.get('q') ?? '').trim();
    const query = new URLSearchParams({ page: String(pageOf(tools.params)), per_page: String(PER_PAGE) });
    if (search) query.set('search', search);
    const list = usePagedList<AdminOrg>(`${API_ENDPOINTS.adminOrgs}?${query}`, 'orgs', 'Failed to load organizations', tools);

    return (
        <div>
            <ListHead list={list} noun="organization" />
            <div className="mt-3 flex">
                <SearchField label="Search organizations" placeholder="Search name or slug" tools={tools} />
            </div>
            {!list.loaded ? (
                <NotLoaded failed={list.failed} retry={list.load} />
            ) : list.rows.length === 0 ? (
                <p className="py-8 text-lg text-muted">No organizations found.</p>
            ) : (
                <ul className={`mt-4 ${listClass}`}>
                    {list.rows.map((org) => (
                        <li key={org.id} className="grid gap-x-6 gap-y-1 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                            <p className="min-w-0">
                                <span className="block text-lg font-bold text-ink [overflow-wrap:anywhere]">{org.name}</span>
                                <span className="font-mono text-sm text-muted [overflow-wrap:anywhere]">{org.slug}</span>
                            </p>
                            <p className="min-w-0 text-muted">
                                <span className="block">Owner</span>
                                <span className="text-ink [overflow-wrap:anywhere]">{org.owner_email ?? `user #${org.owner_id}`}</span>
                            </p>
                            <p className="text-muted lg:text-right">
                                {org.member_count.toLocaleString()} {pluralize(org.member_count, 'member')} · {org.links_count.toLocaleString()} {pluralize(org.links_count, 'link')}
                                <span className="block">made {formatDate(org.created_at)} · id {org.id}</span>
                            </p>
                        </li>
                    ))}
                </ul>
            )}
            <Pager page={list.page} pages={list.pages} tools={tools} />
        </div>
    );
}
