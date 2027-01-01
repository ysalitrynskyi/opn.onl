import { useState } from 'react';
import { Search, SlidersHorizontal, SortAsc, SortDesc } from 'lucide-react';
import OrganizeMenu from './OrganizeMenu';
import { swatchColor, type CatalogItem, type OrgOption } from './linkScope';
import type { LinkSortBy, LinkSortOrder } from './types';

interface LinkFiltersProps {
    searchQuery: string;
    onSearchQueryChange: (value: string) => void;
    sortBy: LinkSortBy;
    onSortByChange: (value: LinkSortBy) => void;
    sortOrder: LinkSortOrder;
    onSortOrderChange: (value: LinkSortOrder) => void;
    orgs: OrgOption[];
    orgId: number | null;
    onOrgChange: (id: number | null) => void;
    folders: CatalogItem[];
    folderId: number | null;
    onFolderChange: (id: number | null) => void;
    tags: CatalogItem[];
    tagId: number | null;
    onTagChange: (id: number | null) => void;
    /** False for a team viewer: the API refuses their folder and tag changes. */
    canManage?: boolean;
    onOrganizeOpened: () => void;
    /** A folder or tag was created, renamed or recoloured. */
    onOrganizeChanged: (kind: 'folder' | 'tag') => void;
    onFolderDeleted: (id: number) => void;
    onTagDeleted: (id: number) => void;
}

const selectClass = 'min-h-11 min-w-0 rounded-lg border border-faint bg-surface px-3 text-ink';

function chipClass(pressed: boolean): string {
    return `inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 font-medium ${
        pressed
            ? 'border-primary-600 bg-primary-50 text-ink'
            : 'border-transparent bg-surface text-muted hover:border-line2 hover:text-ink'
    }`;
}

export default function LinkFilters({
    searchQuery,
    onSearchQueryChange,
    sortBy,
    onSortByChange,
    sortOrder,
    onSortOrderChange,
    orgs,
    orgId,
    onOrgChange,
    folders,
    folderId,
    onFolderChange,
    tags,
    tagId,
    onTagChange,
    canManage = true,
    onOrganizeOpened,
    onOrganizeChanged,
    onFolderDeleted,
    onTagDeleted,
}: LinkFiltersProps) {
    const showContext = orgs.length > 0 || orgId != null;
    const knownOrg = orgId != null && orgs.some(org => org.id === orgId);
    const knownFolder = folderId != null && folders.some(folder => folder.id === folderId);
    const knownTag = tagId != null && tags.some(tag => tag.id === tagId);
    // On a phone the rest waits behind a button, so the links start higher up.
    const [open, setOpen] = useState(folderId != null || tagId != null || orgId != null);
    const phone = open ? '' : 'max-sm:hidden';
    const showTags = tags.length > 0 || (tagId != null && !knownTag);

    return (
        <div className="space-y-2 sm:space-y-3">
            <div className="flex flex-wrap gap-2 sm:flex-nowrap sm:gap-3">
                <div className="relative min-w-0 flex-1">
                    <Search className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden="true" />
                    <input
                        type="search"
                        aria-label="Search links"
                        placeholder="Search links"
                        className="min-h-11 w-full rounded-lg border border-faint bg-surface pl-11 pr-3 text-ink"
                        value={searchQuery}
                        onChange={e => onSearchQueryChange(e.target.value)}
                    />
                </div>
                <button
                    type="button"
                    aria-label="Sort and filter"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border sm:hidden ${open ? 'border-primary-600 bg-primary-50 text-primary-600' : 'border-faint text-ink'}`}
                >
                    <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
                </button>
                <div className={`flex gap-2 max-sm:w-full [&>select]:flex-1 ${phone}`}>
                    <select
                        value={sortBy}
                        onChange={(e) => onSortByChange(e.target.value as LinkSortBy)}
                        aria-label="Sort links by"
                        className={selectClass}
                    >
                        <option value="date">Sort by Date</option>
                        <option value="clicks">Sort by Clicks</option>
                    </select>
                    <button
                        onClick={() => onSortOrderChange(sortOrder === 'asc' ? 'desc' : 'asc')}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-faint bg-surface text-ink hover:border-ink"
                        title={sortOrder === 'asc' ? 'Ascending' : 'Descending'}
                        aria-label={sortOrder === 'asc' ? 'Ascending' : 'Descending'}
                    >
                        {sortOrder === 'asc' ? <SortAsc className="h-5 w-5" /> : <SortDesc className="h-5 w-5" />}
                    </button>
                </div>
            </div>
            <div className={`flex flex-wrap items-center gap-2 ${phone}`}>
                {showContext && (
                    <select
                        aria-label="Link context"
                        value={orgId ?? ''}
                        onChange={(event) => onOrgChange(event.target.value ? Number(event.target.value) : null)}
                        className={selectClass}
                    >
                        <option value="">Personal</option>
                        {orgs.map(org => (
                            <option key={org.id} value={org.id}>{org.name}</option>
                        ))}
                        {orgId != null && !knownOrg && <option value={orgId}>Organization</option>}
                    </select>
                )}
                <select
                    aria-label="Filter by folder"
                    value={folderId ?? ''}
                    onChange={(event) => onFolderChange(event.target.value ? Number(event.target.value) : null)}
                    className={selectClass}
                >
                    <option value="">All folders</option>
                    {folders.map(folder => (
                        <option key={folder.id} value={folder.id}>{folder.name}</option>
                    ))}
                    {folderId != null && !knownFolder && <option value={folderId}>Folder</option>}
                </select>
                {showTags && (
                    <div role="group" aria-label="Filter by tag" className="flex flex-wrap items-center gap-1.5">
                        <button
                            type="button"
                            aria-pressed={tagId == null}
                            onClick={() => onTagChange(null)}
                            className={chipClass(tagId == null)}
                        >
                            All
                        </button>
                        {tags.map(tag => {
                            const pressed = tagId === tag.id;
                            const color = swatchColor(tag.color);
                            return (
                                <button
                                    key={tag.id}
                                    type="button"
                                    aria-pressed={pressed}
                                    onClick={() => onTagChange(pressed ? null : tag.id)}
                                    className={chipClass(pressed)}
                                >
                                    {color && (
                                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                                    )}
                                    {tag.name}
                                </button>
                            );
                        })}
                        {tagId != null && !knownTag && (
                            <button
                                type="button"
                                aria-pressed
                                onClick={() => onTagChange(null)}
                                className={chipClass(true)}
                            >
                                Tag
                            </button>
                        )}
                    </div>
                )}
                {canManage && (
                    <div className="ml-auto">
                        <OrganizeMenu
                            orgId={orgId}
                            folders={folders}
                            tags={tags}
                            onOpened={onOrganizeOpened}
                            onChanged={onOrganizeChanged}
                            onFolderDeleted={onFolderDeleted}
                            onTagDeleted={onTagDeleted}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}
