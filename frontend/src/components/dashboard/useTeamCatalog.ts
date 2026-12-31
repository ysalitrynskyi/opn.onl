import { useEffect, useState } from 'react';
import { API_ENDPOINTS, authFetch } from '../../config/api';
import { catalogItems, type CatalogItem } from './linkScope';

export interface TeamCatalog {
    folders: CatalogItem[];
    tags: CatalogItem[];
    state: 'loading' | 'ready' | 'failed';
}

export const CATALOG_FAILED = 'Could not load this team\u2019s folders and tags.';

const NOTHING_YET: TeamCatalog = { folders: [], tags: [], state: 'loading' };

async function load(url: string): Promise<CatalogItem[]> {
    const res = await authFetch(url);
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return catalogItems(await res.json());
}

/**
 * The folders and tags a link can have. They belong to the link's own team
 * (null: the caller's personal ones), which is not always the one that is
 * open: the personal list also shows the links the caller made in teams.
 * `foreign` names that other team; undefined means the open one, whose lists
 * the page already holds.
 */
export function useTeamCatalog(foreign: number | null | undefined, open: { folders: CatalogItem[]; tags: CatalogItem[] }): TeamCatalog {
    const [loaded, setLoaded] = useState<{ team: number | null; catalog: TeamCatalog } | null>(null);

    useEffect(() => {
        if (foreign === undefined) return;
        let cancelled = false;
        const query = foreign === null ? '' : `?org_id=${foreign}`;
        Promise.all([load(`${API_ENDPOINTS.folders}${query}`), load(`${API_ENDPOINTS.tags}${query}`)]).then(
            ([folders, tags]) => { if (!cancelled) setLoaded({ team: foreign, catalog: { folders, tags, state: 'ready' } }); },
            () => { if (!cancelled) setLoaded({ team: foreign, catalog: { ...NOTHING_YET, state: 'failed' } }); },
        );
        return () => { cancelled = true; };
    }, [foreign]);

    if (foreign === undefined) return { ...open, state: 'ready' };
    return loaded?.team === foreign ? loaded.catalog : NOTHING_YET;
}
