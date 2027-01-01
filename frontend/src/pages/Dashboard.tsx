import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Download, Upload, X } from 'lucide-react';
import { API_ENDPOINTS, SessionExpiredError, authFetch, errorText, failureMessage, responseError, shortLinkBase, totalCount } from '../config/api';
import SEO from '../components/SEO';
import logger from '../utils/logger';
import { toast } from '../components/Toast';
import ShareModal from '../components/ShareModal';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import LiveClickIndicator from '../components/dashboard/LiveClickIndicator';
import { useLiveClicks } from '../hooks/useLiveClicks';
import EditModal from '../components/dashboard/EditModal';
import QRModal from '../components/dashboard/QRModal';
import PreviewModal from '../components/dashboard/PreviewModal';
import BulkImportModal, { type BulkReport } from '../components/dashboard/BulkImportModal';
import { readBulkErrors, splitBulkLines } from '../components/dashboard/bulkImport';
import Skeleton from '../components/dashboard/Skeleton';
import CreateLinkForm from '../components/dashboard/CreateLinkForm';
import LinkFilters from '../components/dashboard/LinkFilters';
import LinkRow from '../components/dashboard/LinkRow';
import BulkActionBar, { SelectAllCheckbox } from '../components/dashboard/BulkActionBar';
import { BULK_IDS_PER_REQUEST, bulkAffectedCount, bulkResultMessage, bulkStoppedMessage, runBulkChunks } from '../components/dashboard/bulkActions';
import type { AppSettings, LinkData, LinkSortBy, LinkSortOrder, LinkUpdatePayload, SparklineSeries } from '../components/dashboard/types';
import { takePendingUrl } from '../utils/pendingUrl';
import { safeLocalStorage } from '../utils/storage';
import { pluralize } from '../utils/plural';
import {
    EMPTY_SCOPE,
    catalogItems,
    isUnfilteredAccount,
    linksQuery,
    orgOptions,
    parsePositiveId,
    readOnlyIn,
    sameScope,
    type CatalogItem,
    type LinkListScope,
    type LinkSort,
    type OrgOption,
} from '../components/dashboard/linkScope';

const LINKS_PER_PAGE = 20;
const SPARKLINE_BATCH_SIZE = 80;
// Links are loaded from the server a page at a time; LINKS_PER_PAGE is how many
// of the loaded ones show at once. MAX_PAGE_SIZE is the server's own cap.
const PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 1000;
const SEARCH_DEBOUNCE_MS = 300;

// A link that was deleted elsewhere is refused with the same 403 as one the
// user may not edit, so link ids cannot be probed. Either way the link is no
// longer theirs to edit, and that is what the dialog says. The other 403s on
// an update (a blocked destination, a folder out of reach, the bio page) keep
// their own messages.
const EDIT_DENIED_MESSAGE = "You don't have permission to modify this link";
const LINK_GONE_MESSAGE = 'This link no longer exists or you no longer have access to it.';

function updateFailureMessage(status: number, message: string) {
    if (status === 403 && message === EDIT_DENIED_MESSAGE) return LINK_GONE_MESSAGE;
    return message;
}

/** The link's team (null: personal) when it is not the one that is open, else undefined. */
function otherTeam(link: LinkData, openOrg: number | null): number | null | undefined {
    return link.org_id === undefined || link.org_id === openOrg ? undefined : link.org_id;
}

function pickLabel(item: CatalogItem | undefined) {
    return item && { name: item.name, color: item.color };
}

export default function Dashboard() {
    const [links, setLinks] = useState<LinkData[]>([]);
    // How many links match what `links` was fetched with (all of the account's,
    // or those matching `activeSearch`). More than `links.length` means the
    // server holds the rest.
    const [total, setTotal] = useState(0);
    const [activeSearch, setActiveSearch] = useState('');
    // How many links the account has, searched or not. Unknown while the only
    // list that has arrived is a search or a filter.
    const [accountTotal, setAccountTotal] = useState<number | null>(null);
    const [accountClicks, setAccountClicks] = useState<number | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [loading, setLoading] = useState(true);
    // Homepage shorten hands the URL over before the create form mounts.
    const [createInitialUrl, setCreateInitialUrl] = useState('');
    const [editingLink, setEditingLink] = useState<LinkData | null>(null);
    const [qrLink, setQrLink] = useState<LinkData | null>(null);
    const [shareLink, setShareLink] = useState<LinkData | null>(null);
    const [copiedId, setCopiedId] = useState<number | null>(null);
    const [copiedSourceId, setCopiedSourceId] = useState<number | null>(null);
    const [error, setError] = useState('');
    // No list has arrived yet, so there is nothing to say about it.
    const [listLoaded, setListLoaded] = useState(false);
    const [currentPage, setCurrentPage] = useState(1);
    const [appSettings, setAppSettings] = useState<AppSettings>({
        custom_aliases_enabled: true,
        min_alias_length: 5,
        max_alias_length: 50,
        qr_branding_enabled: true,
        burn_after_reading_enabled: false,
        safe_link_interstitial_enabled: false,
        conditional_routing_enabled: false,
        link_in_bio_enabled: false
    });
    const [sparklineData, setSparklineData] = useState<Record<number, SparklineSeries>>({});
    const [previewLink, setPreviewLink] = useState<LinkData | null>(null);
    const [showBulkImport, setShowBulkImport] = useState(false);
    const [bulkUrls, setBulkUrls] = useState('');
    const [bulkImporting, setBulkImporting] = useState(false);
    const [cloningIds, setCloningIds] = useState<ReadonlySet<number>>(new Set());
    const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
    const [bulkBusy, setBulkBusy] = useState(false);
    // Shown inside the modal: the page's own error banner sits behind its backdrop.
    const [bulkReport, setBulkReport] = useState<BulkReport | null>(null);
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const orgId = parsePositiveId(searchParams.get('org'));
    const folderId = parsePositiveId(searchParams.get('folder'));
    const tagId = parsePositiveId(searchParams.get('tag'));
    // Search and order start from the address and are written back to it, so a
    // reload, a bookmark and the way back from a link's page keep them.
    const [searchQuery, setSearchQuery] = useState(() => searchParams.get('q') ?? '');
    const firstSearch = useRef(searchQuery.trim());
    const [sortBy, setSortBy] = useState<LinkSortBy>(() => (searchParams.get('sort') === 'clicks' ? 'clicks' : 'date'));
    const [sortOrder, setSortOrder] = useState<LinkSortOrder>(() => (searchParams.get('order') === 'asc' ? 'asc' : 'desc'));
    const sort: LinkSort = `${sortBy === 'clicks' ? 'clicks' : 'created'}_${sortOrder}`;
    const [orgs, setOrgs] = useState<OrgOption[]>([]);
    // True once GET /orgs has answered, so an empty list means "no teams".
    const [orgsLoaded, setOrgsLoaded] = useState(false);
    const [folders, setFolders] = useState<CatalogItem[]>([]);
    const [tags, setTags] = useState<CatalogItem[]>([]);
    // The folder/tag/org the rows on screen were fetched with. The URL can
    // move ahead of that while a request is in flight.
    const [listedFilters, setListedFilters] = useState({ orgId: null as number | null, folderId: null as number | null, tagId: null as number | null });
    const linksFetchId = useRef(0);
    const sparklineFetchId = useRef(0);
    const bulkInFlight = useRef(false);
    const accountClicksRequested = useRef(false);
    // The list as it is now, for requests that finish after a later render.
    // `scope` is the last fetch that landed, not the URL, so a new filter
    // starts from the first page instead of asking for every row already shown.
    const listRef = useRef({ loaded: 0, scope: EMPTY_SCOPE });
    const urlScopeRef = useRef({ orgId, folderId, tagId, sort });
    urlScopeRef.current = { orgId, folderId, tagId, sort };
    const folderReq = useRef(0);
    const tagReq = useRef(0);
    // IDs removed locally while a fetchLinks was in flight. Stale responses
    // must not fold these back in when they merge newly created rows.
    const droppedLinkIds = useRef(new Set<number>());
    // Links whose clone request has not been answered yet.
    const cloningInFlight = useRef(new Set<number>());

    useEffect(() => {
        const token = safeLocalStorage.getItem('token');
        if (!token) {
            navigate('/login');
            return;
        }
        const pending = takePendingUrl();
        if (pending) setCreateInitialUrl(pending);
        fetchLinks(firstSearch.current);
        fetchSettings();
    }, [navigate]);

    const fetchSettings = async () => {
        try {
            const res = await fetch(API_ENDPOINTS.appSettings);
            if (res.ok) {
                const data = await res.json();
                setAppSettings(data);
            }
        } catch (err) {
            logger.error('Failed to fetch settings', err);
        }
    };

    // Keyboard shortcuts
    useKeyboardShortcuts([
        {
            key: 'n',
            handler: () => {
                const input = document.getElementById('create-url');
                if (input) input.focus();
            },
            description: 'Focus new link input',
        },
        {
            key: '/',
            handler: () => {
                const input = document.querySelector('input[placeholder*="Search"]') as HTMLInputElement;
                if (input) input.focus();
            },
            description: 'Focus search',
        },
        {
            key: 'Escape',
            handler: () => {
                // One modal per press, topmost first: the bulk-import modal
                // renders after the rest, so it paints over any of them.
                if (showBulkImport) {
                    if (!bulkImporting) setShowBulkImport(false);
                } else if (previewLink) {
                    setPreviewLink(null);
                } else if (shareLink) {
                    setShareLink(null);
                } else if (qrLink) {
                    setQrLink(null);
                } else if (editingLink) {
                    setEditingLink(null);
                } else {
                    setSearchQuery('');
                }
            },
            description: 'Close modal / Clear search',
        },
    ]);

    // Bulk import handler
    const handleBulkImport = async () => {
        const { urls, rejected } = splitBulkLines(bulkUrls);

        if (urls.length === 0) {
            setBulkReport({
                message: 'No web address found. Put one on each line, like example.org/page.',
                failures: rejected,
            });
            return;
        }

        setBulkImporting(true);
        setBulkReport(null);

        try {
            const importBody: { urls: string[]; org_id?: number } = { urls };
            if (orgId != null) importBody.org_id = orgId;
            const res = await authFetch(API_ENDPOINTS.bulkLinks, {
                method: 'POST',
                body: JSON.stringify(importBody),
            });

            if (res.ok) {
                const data = await res.json();
                fetchLinks();

                const errors: string[] = Array.isArray(data.errors) ? data.errors : [];
                if (errors.length === 0 && rejected.length === 0) {
                    setShowBulkImport(false);
                    setBulkUrls('');
                    return;
                }

                // Partly done: keep the modal open with only what failed in the
                // box, so nothing has to be pasted again.
                const created = Array.isArray(data.links) ? data.links.length : 0;
                const { failures, remaining } = readBulkErrors(
                    urls,
                    errors,
                    Array.isArray(data.failed) ? data.failed : undefined,
                );
                const failed = [...failures, ...rejected];
                setBulkUrls([...remaining, ...rejected.map(line => line.url)].join('\n'));
                setBulkReport({
                    message: `Created ${created} ${pluralize(created, 'link')}. ${failed.length} failed.`,
                    failures: failed,
                });
            } else {
                const data = await res.json().catch(() => null);
                const fromList = Array.isArray(data?.errors) && data.errors.length > 0
                    ? data.errors.join(', ')
                    : null;
                setBulkReport({ message: fromList || errorText(res.status, data, 'Failed to import links'), failures: [] });
            }
        } catch {
            setBulkReport({ message: 'Network error during import', failures: [] });
        } finally {
            setBulkImporting(false);
        }
    };

    // The term the server is asked for; it ignores surrounding spaces, so the
    // filter below must too or the two would disagree on what matches.
    const searchTerm = searchQuery.trim();

    // The rows came with their tags' names and colours at the time. A tag
    // renamed in Manage since then is drawn, and found, by its current ones.
    const taggedLinks = useMemo(() => {
        const current = new Map(tags.map(tag => [tag.id, tag]));
        return links.map(link => (
            link.tags?.some(tag => current.has(tag.id))
                ? { ...link, tags: link.tags.map(tag => ({ ...tag, ...pickLabel(current.get(tag.id)) })) }
                : link
        ));
    }, [links, tags]);

    // Filter and sort links
    const filteredLinks = useMemo(() => {
        let result = [...taggedLinks];

        // Search filter
        if (searchTerm) {
            const query = searchTerm.toLowerCase();
            result = result.filter(link =>
                link.code.toLowerCase().includes(query) ||
                link.original_url.toLowerCase().includes(query) ||
                link.title?.toLowerCase().includes(query) ||
                link.notes?.toLowerCase().includes(query) ||
                link.tags.some(t => t.name.toLowerCase().includes(query))
            );
        }

        // Sort - pinned items first, then by selected sort
        result.sort((a, b) => {
            // Pinned items always first
            if (a.is_pinned && !b.is_pinned) return -1;
            if (!a.is_pinned && b.is_pinned) return 1;

            let comparison = 0;
            if (sortBy === 'date') {
                comparison = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
            } else {
                comparison = a.click_count - b.click_count;
            }
            return sortOrder === 'asc' ? comparison : -comparison;
        });

        return result;
    }, [taggedLinks, searchTerm, sortBy, sortOrder]);

    // Pagination
    const totalPages = Math.ceil(filteredLinks.length / LINKS_PER_PAGE);
    const paginatedLinks = useMemo(() => {
        const start = (currentPage - 1) * LINKS_PER_PAGE;
        return filteredLinks.slice(start, start + LINKS_PER_PAGE);
    }, [filteredLinks, currentPage]);

    // Reset to page 1 when the list being asked for changes.
    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, orgId, folderId, tagId]);

    // A selection is the rows on the page the user is looking at. A new page
    // or a new search shows different rows, so the old ticks would lie.
    useEffect(() => {
        setSelectedIds(prev => (prev.size === 0 ? prev : new Set()));
    }, [currentPage, searchQuery, orgId, folderId, tagId]);

    // Sorting, a pin, a create or a delete can move a ticked row off this page
    // while the page number stays. Its tick goes with it, or the row would
    // come back ticked when a later sort brings it into view.
    const pageIds = paginatedLinks.map(link => link.id);
    const pageIdsKey = pageIds.join(',');
    useEffect(() => {
        const onPage = new Set(pageIdsKey ? pageIdsKey.split(',').map(Number) : []);
        setSelectedIds(prev => {
            const kept = [...prev].filter(id => onPage.has(id));
            return kept.length === prev.size ? prev : new Set(kept);
        });
    }, [pageIdsKey]);

    // Clamp the current page when the list shrinks (e.g. deleting the last link
    // on the final page) so the user is never stranded on an empty page.
    useEffect(() => {
        if (totalPages > 0 && currentPage > totalPages) {
            setCurrentPage(totalPages);
        }
    }, [totalPages, currentPage]);

    // Reload the list, keeping the search it was fetched with unless `search`
    // names another one. A reload of the same folder, tag and team asks for
    // as many links as are showing, so saving an edit does not fold away
    // pages the user loaded. A new search or filter starts from the first page.
    // A failure goes to `report`; a caller with its own news for the user
    // passes another so the page alert keeps that news.
    const fetchLinks = async (
        search = listRef.current.scope.search,
        report: (message: string) => void = setError,
    ) => {
        const requestId = ++linksFetchId.current;
        const scope: LinkListScope = { search, ...urlScopeRef.current };
        const showing = sameScope(scope, listRef.current.scope) ? listRef.current.loaded : 0;
        const limit = Math.min(MAX_PAGE_SIZE, Math.max(PAGE_SIZE, showing));
        try {
            const res = await authFetch(`${API_ENDPOINTS.links}?${linksQuery(scope, limit, 0)}`);
            if (res.ok) {
                const data: LinkData[] = await res.json();
                if (requestId !== linksFetchId.current) {
                    // Delete/pin bumped the generation so this snapshot must
                    // not replace the optimistic list (that would resurrect a
                    // deleted row). Still fold in ids we do not have, or a
                    // create that raced the mutation never appears. Only into
                    // the list it was asked for: after a quick switch of team,
                    // folder, tag or search, its rows belong to another view.
                    if (!sameScope(scope, listRef.current.scope)) return;
                    setLinks(prev => {
                        const have = new Set(prev.map(l => l.id));
                        const extras = data.filter(
                            l => !have.has(l.id) && !droppedLinkIds.current.has(l.id),
                        );
                        return extras.length === 0 ? prev : [...extras, ...prev];
                    });
                    return;
                }
                const count = totalCount(res) ?? data.length;
                // A bulk delete can leave some of its links in place. One that
                // the server still lists must not be held back later.
                for (const link of data) droppedLinkIds.current.delete(link.id);
                setLinks(data);
                setListLoaded(true);
                setTotal(count);
                setActiveSearch(search);
                setListedFilters({ orgId: scope.orgId, folderId: scope.folderId, tagId: scope.tagId });
                listRef.current = { loaded: data.length, scope };
                if (isUnfilteredAccount(scope)) setAccountTotal(count);
            } else {
                const message = await responseError(res, 'Failed to load links. Please try again.');
                if (requestId !== linksFetchId.current) return;
                report(message);
            }
        } catch (error) {
            if (requestId !== linksFetchId.current) return;
            logger.error('Failed to fetch links', error);
            report('Failed to load links. Please try again.');
        } finally {
            if (requestId === linksFetchId.current) {
                setLoading(false);
            }
        }
    };

    // Append the next page of the list being shown.
    const loadMore = async () => {
        if (loadingMore) return;
        setLoadingMore(true);
        const requestId = linksFetchId.current;
        const scope = listRef.current.scope;
        const wasOnLastPage = currentPage === totalPages;
        try {
            const res = await authFetch(`${API_ENDPOINTS.links}?${linksQuery(scope, PAGE_SIZE, links.length)}`);
            if (!res.ok) {
                setError(await responseError(res, 'Failed to load more links. Please try again.'));
                return;
            }
            const data: LinkData[] = await res.json();
            // A reload, delete or pin that ran meanwhile changed the list this
            // page was cut for; appending it could repeat or skip links. The
            // id alone does not tell: a new filter's request may have been on
            // its way when this one left, and its list is the one shown now.
            if (requestId !== linksFetchId.current || !sameScope(scope, listRef.current.scope)) return;
            setLinks(prev => {
                // Links created since the first page push the later ones down,
                // so the page can start with rows that are already here.
                const have = new Set(prev.map(l => l.id));
                const fresh = data.filter(l => !have.has(l.id) && !droppedLinkIds.current.has(l.id));
                return fresh.length === 0 ? prev : [...prev, ...fresh];
            });
            const count = totalCount(res) ?? links.length + data.length;
            setTotal(count);
            if (isUnfilteredAccount(scope)) setAccountTotal(count);
            // Land on the first of the new links instead of looking unchanged.
            if (wasOnLastPage) setCurrentPage(p => p + 1);
        } catch (error) {
            logger.error('Failed to load more links', error);
            setError('Failed to load more links. Please try again.');
        } finally {
            setLoadingMore(false);
        }
    };

    useEffect(() => {
        listRef.current.loaded = links.length;
    }, [links.length]);

    // With every link loaded the search box filters them as the user types.
    // With more on the server it asks the server (after a pause, not on each
    // key), or the links that are not loaded could never be found.
    useEffect(() => {
        if (loading || searchTerm === activeSearch) return;
        if (searchTerm && !activeSearch && links.length >= total) return;
        const timer = setTimeout(() => fetchLinks(searchTerm), SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [loading, searchTerm, activeSearch, links.length, total]);

    // Folder, tag and team live in the URL. A change asks for that list from
    // the first page. Typing in the search box does not: the ids still match
    // the list on screen, and the effect above owns the search request.
    // Failure leaves `loading` as it is, so a 500 cannot re-run this forever.
    useEffect(() => {
        if (loading) return;
        const current = listRef.current.scope;
        // With every link loaded a new order is a matter for this page alone.
        const sameOrder = current.sort === sort || listRef.current.loaded >= total;
        if (current.orgId === orgId && current.folderId === folderId && current.tagId === tagId && sameOrder) {
            // Remember it all the same, or the next reload takes the new order
            // for a new list and folds away the pages that are open.
            listRef.current.scope = { ...current, sort };
            return;
        }
        const timer = window.setTimeout(() => { void fetchLinks(searchTerm); }, 0);
        return () => window.clearTimeout(timer);
    }, [loading, orgId, folderId, tagId, searchTerm, sort, total]);

    // Fetch sparkline data for the given links. Batch ids so a large account
    // cannot blow typical request-line limits (~8KB) with one query string.
    const fetchSparklines = useCallback(async (linkIds: number[]) => {
        if (linkIds.length === 0) return;
        const requestId = ++sparklineFetchId.current;
        const merged: Record<number, SparklineSeries> = {};
        try {
            for (let i = 0; i < linkIds.length; i += SPARKLINE_BATCH_SIZE) {
                if (requestId !== sparklineFetchId.current) return;
                const batch = linkIds.slice(i, i + SPARKLINE_BATCH_SIZE);
                const res = await authFetch(`${API_ENDPOINTS.sparklines}?ids=${batch.join(',')}`);
                if (requestId !== sparklineFetchId.current) return;
                if (res.ok) {
                    const data = await res.json();
                    for (const item of data.sparklines) {
                        merged[item.link_id] = {
                            data: item.data,
                            labels: item.labels,
                            recent: item.last_30_days,
                            previous: item.previous_30_days,
                        };
                    }
                }
            }
            if (requestId !== sparklineFetchId.current) return;
            // A failed batch is skipped above, so `merged` can be a subset.
            // Fold into the previous cache instead of replacing it, or a
            // later batch failure wipes sparklines we already had.
            setSparklineData(prev => ({ ...prev, ...merged }));
        } catch (error) {
            if (requestId !== sparklineFetchId.current) return;
            logger.error('Failed to fetch sparklines', error);
        }
    }, []);

    // The ids of the links on the page as one stable string. Pinning, editing
    // or refreshing into the same links gives a new `links` array but leaves
    // this unchanged, so none of those asks the server for charts again.
    const linkIdsKey = useMemo(
        () => links.map(l => l.id).sort((a, b) => a - b).join(','),
        [links],
    );
    // The charts held so far, readable from the effect below without every
    // arriving batch re-running it.
    const sparklineDataRef = useRef(sparklineData);
    useEffect(() => {
        sparklineDataRef.current = sparklineData;
    }, [sparklineData]);

    // When the set of links changes, fetch the ones without a chart and drop
    // the charts of links that are gone (a delete needs no request at all).
    useEffect(() => {
        const ids = linkIdsKey ? linkIdsKey.split(',').map(Number) : [];
        const shown = new Set(ids);
        setSparklineData(prev => {
            const kept = Object.entries(prev).filter(([id]) => shown.has(Number(id)));
            return kept.length === Object.keys(prev).length ? prev : Object.fromEntries(kept);
        });
        fetchSparklines(ids.filter(id => !(id in sparklineDataRef.current)));
    }, [linkIdsKey, fetchSparklines]);

    // The rows on hand are the whole account only when the server has nothing
    // more to give. Then their totals are exact. Otherwise they say nothing
    // about the account: the link count is the server's, the click count is the
    // one Settings shows, and "active" is unknown, so it is left out.
    const shownTotal = Math.max(total, links.length);
    const hasMore = links.length < shownTotal;
    // For a pin that is answered after a later render.
    const wantedRef = useRef({ searchTerm, hasMore });
    wantedRef.current = { searchTerm, hasMore };
    // A folder, tag or team is not the whole account. Its count is the
    // filtered total, and the account's click total must not stand in for it.
    const scopeFiltered = listedFilters.orgId != null || listedFilters.folderId != null || listedFilters.tagId != null;
    const accountLoaded = !activeSearch && !scopeFiltered && !hasMore;
    const filteredComplete = scopeFiltered && !hasMore;
    const linkCount = scopeFiltered
        ? (hasMore ? total : links.length)
        : (accountLoaded ? links.length : accountTotal);
    const totalClicks = accountLoaded || filteredComplete
        ? links.reduce((sum, link) => sum + link.click_count, 0)
        : (scopeFiltered ? null : accountClicks);
    const activeLinks = accountLoaded || filteredComplete ? links.filter(l => l.is_active).length : null;

    const needsAccountClicks = !loading && !accountLoaded && !scopeFiltered;
    useEffect(() => {
        if (!needsAccountClicks || accountClicksRequested.current) return;
        accountClicksRequested.current = true;
        (async () => {
            try {
                const res = await authFetch(API_ENDPOINTS.userProfile);
                if (!res.ok) return;
                const profile = await res.json();
                if (typeof profile?.total_clicks === 'number') setAccountClicks(profile.total_clicks);
                if (typeof profile?.link_count === 'number') setAccountTotal(known => known ?? profile.link_count);
            } catch (error) {
                logger.error('Failed to fetch account totals', error);
            }
        })();
    }, [needsAccountClicks]);

    // A click on this page moves the row. The header total is the sum of the
    // loaded rows when they are the whole account, and the profile total
    // otherwise, so that one is moved too. Clicks on other pages are ignored.
    const onLiveClick = useCallback((linkId: number) => {
        setLinks(prev => prev.map(link => (
            link.id === linkId ? { ...link, click_count: link.click_count + 1 } : link
        )));
        setSparklineData(prev => {
            const series = prev[linkId];
            return series?.recent === undefined ? prev : { ...prev, [linkId]: { ...series, recent: series.recent + 1 } };
        });
        setAccountClicks(prev => (prev == null ? prev : prev + 1));
    }, []);
    const live = useLiveClicks(pageIds, onLiveClick);
    // What the bar counts and a bulk action sends: the ticked rows on this
    // page, read at this render. The effect above trims the rest a render
    // later; an action must never reach a link whose box is out of sight.
    // A link of a team where the caller only views has no box to tick.
    const viewOnlyIds = new Set(paginatedLinks
        .filter(link => link.org_id != null && readOnlyIn(orgs.find(org => org.id === link.org_id)))
        .map(link => link.id));
    const selectableIds = pageIds.filter(id => !viewOnlyIds.has(id));
    const selectedOnPage = [...selectedIds].filter(id => selectableIds.includes(id));
    const allOnPage = selectableIds.length > 0 && selectedOnPage.length === selectableIds.length;

    const toggleSelected = (id: number) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const toggleSelectPage = () => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (allOnPage) {
                for (const id of selectableIds) next.delete(id);
            } else {
                for (const id of selectableIds) next.add(id);
            }
            return next;
        });
    };

    const clearSelection = () => {
        setSelectedIds(new Set());
        // The bar unmounts with the selection, so the trigger it would return
        // focus to is gone. The select-all box is the control that remains.
        requestAnimationFrame(() => {
            document.getElementById('link-select-all')?.focus();
        });
    };

    // Bulk routes answer with a count, not a list of failures. Ids the caller
    // may not change are skipped, and a shortfall against `ids` is that fact.
    // Click caps are not on POST /links/bulk/update, so they are not offered.
    // Resolves true when the selection was cleared.
    const applyBulk = async (
        action: 'delete' | 'update',
        extra: Record<string, unknown>,
    ): Promise<boolean> => {
        const ids = selectedOnPage;
        if (ids.length === 0 || bulkInFlight.current) return false;
        bulkInFlight.current = true;
        setBulkBusy(true);
        const field = action === 'delete' ? 'deleted' : 'updated';
        const endpoint = action === 'delete' ? API_ENDPOINTS.bulkDeleteLinks : API_ENDPOINTS.bulkUpdateLinks;
        const fallback = action === 'delete' ? 'Failed to delete links' : 'Failed to update links';
        // Only a refusal (4xx) is known to have changed nothing. A 5xx can
        // come after the commit (the bulk routes answer 500 when the rows
        // changed but the redirect cache could not be cleared), and so can a
        // lost answer or an unreadable one.
        let mayHaveChanged = false;
        try {
            const run = await runBulkChunks(ids, async (chunk) => {
                try {
                    const res = await authFetch(endpoint, {
                        method: 'POST',
                        body: JSON.stringify({ ids: [...chunk], ...extra }),
                    });
                    if (!res.ok) {
                        if (res.status >= 500) mayHaveChanged = true;
                        return { ok: false as const, error: await responseError(res, fallback) };
                    }
                    const affected = bulkAffectedCount(await res.json().catch(() => null), field);
                    if (affected === null) {
                        mayHaveChanged = true;
                        return { ok: false as const, error: 'The server response could not be read.' };
                    }
                    return { ok: true as const, affected };
                } catch (error) {
                    if (!(error instanceof SessionExpiredError)) mayHaveChanged = true;
                    return { ok: false as const, error: failureMessage(error, 'Network error. Please try again.') };
                }
            }, BULK_IDS_PER_REQUEST);

            const confirmed = run.sent > 0;
            if (run.error && !confirmed && !mayHaveChanged) {
                setError(run.error);
                return false;
            }
            let notice: string;
            if (run.error) {
                notice = confirmed ? bulkStoppedMessage(action, run.affected, run.error) : run.error;
                setError(notice);
            } else {
                const result = bulkResultMessage(action, run.affected, run.sent);
                notice = result.message;
                if (result.complete) {
                    setError('');
                    toast(result.message, 'success');
                } else {
                    setError(result.message);
                }
            }

            // A delete that the server accepted must not be written back by a
            // list request that left before the delete. The same set is what
            // a single-link delete records.
            if (action === 'delete') {
                for (const id of ids) droppedLinkIds.current.add(id);
            }
            // The answer is a count, not which rows changed, so the list is
            // read again. If that fails, the alert still says what was done.
            let reloadFailed = false;
            await fetchLinks(undefined, () => { reloadFailed = true; });
            if (reloadFailed) setError(`${notice} The list could not be refreshed.`);
            // With nothing confirmed the ticks stay for a retry. Rows that are
            // gone after the reload lose theirs with the page.
            if (confirmed) clearSelection();
            return confirmed;
        } finally {
            bulkInFlight.current = false;
            setBulkBusy(false);
        }
    };

    const handleDelete = async (id: number) => {
        if (!confirm('Are you sure you want to delete this link?')) return;

        try {
            const res = await authFetch(API_ENDPOINTS.linkDelete(id), {
                method: 'DELETE',
            });
            if (res.ok) {
                // Drop any in-flight fetchLinks so it cannot write a snapshot
                // that still contains this id over the optimistic list.
                droppedLinkIds.current.add(id);
                linksFetchId.current += 1;
                setLinks(prev => prev.filter(l => l.id !== id));
                setTotal(t => Math.max(0, t - 1));
                setAccountTotal(t => t === null ? null : Math.max(0, t - 1));
            } else {
                setError(await responseError(res, 'Failed to delete link'));
            }
        } catch (error) {
            logger.error('Failed to delete link', error);
            setError('Network error. Please try again.');
        }
    };

    const handleUpdate = async (id: number, data: LinkUpdatePayload) => {
        try {
            const res = await authFetch(API_ENDPOINTS.linkUpdate(id), {
                method: 'PUT',
                body: JSON.stringify(data),
            });
            if (!res.ok) {
                throw new Error(updateFailureMessage(res.status, await responseError(res, 'Failed to update link')));
            }

            await fetchLinks();
        } catch (error) {
            logger.error('Failed to update link', error);
            const updateError = error instanceof Error
                ? error
                : new Error('Network error. Please try again.');
            // The dialog stays open and shows it.
            throw updateError;
        }
    };

    const handleCopy = async (link: LinkData) => {
        try {
            const mainUrl = `${shortLinkBase()}/${link.code}`;
            await navigator.clipboard.writeText(mainUrl);
            setCopiedId(link.id);
            toast('Short link copied!', 'success');
            setTimeout(() => setCopiedId(null), 2000);
        } catch {
            toast('Failed to copy link', 'error');
        }
    };

    const handleCopySource = async (link: LinkData) => {
        try {
            await navigator.clipboard.writeText(link.original_url);
            setCopiedSourceId(link.id);
            toast('Source URL copied!', 'success');
            setTimeout(() => setCopiedSourceId(null), 2000);
        } catch {
            toast('Failed to copy source URL', 'error');
        }
    };

    const handlePin = async (link: LinkData) => {
        try {
            const res = await authFetch(API_ENDPOINTS.linkPin(link.id), {
                method: 'POST',
            });
            if (res.ok) {
                const data = await res.json();
                linksFetchId.current += 1;
                setLinks(prev => prev.map(l => l.id === link.id ? { ...l, is_pinned: data.is_pinned } : l));
                toast(data.message, 'success');
                // The server lists pinned links first, and Load more asks for
                // the rows after the ones held here. A pin moves a link into or
                // out of that first stretch, so while links are left on the
                // server the list is read again; otherwise the next page skips
                // a link and the count is never reached.
                // The new number also drops a request for another folder, tag,
                // team or search that is still on its way; it is made again.
                const { searchTerm: search, hasMore: more } = wantedRef.current;
                const { scope } = listRef.current;
                const wanted = urlScopeRef.current;
                const otherList = scope.orgId !== wanted.orgId || scope.folderId !== wanted.folderId || scope.tagId !== wanted.tagId
                    || (scope.search !== '' && scope.search !== search);
                if (more || otherList) void fetchLinks(search);
            } else {
                toast(await responseError(res, 'Failed to update pin status'), 'error');
            }
        } catch {
            toast('Network error', 'error');
        }
    };

    const handleClone = async (link: LinkData) => {
        // A second click before the first answer would make a second copy (and
        // spend a second creation token). The ref answers at once; the state
        // is what disables the button.
        if (cloningInFlight.current.has(link.id)) return;
        cloningInFlight.current.add(link.id);
        setCloningIds(new Set(cloningInFlight.current));
        try {
            const res = await authFetch(API_ENDPOINTS.linkClone(link.id), {
                method: 'POST',
            });
            if (res.ok) {
                const data = await res.json();
                toast(`Link cloned! New code: ${data.code}`, 'success');
                fetchLinks();
            } else {
                toast(await responseError(res, 'Failed to clone link'), 'error');
            }
        } catch {
            toast('Network error', 'error');
        } finally {
            cloningInFlight.current.delete(link.id);
            setCloningIds(new Set(cloningInFlight.current));
        }
    };

    const handleExport = async () => {
        try {
            const exportUrl = orgId != null
                ? `${API_ENDPOINTS.exportLinks}?${new URLSearchParams({ org_id: String(orgId) })}`
                : API_ENDPOINTS.exportLinks;
            const response = await authFetch(exportUrl);

            if (!response.ok) throw new Error(await responseError(response, 'Failed to export links'));

            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'opn_onl_links.csv';
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to export links');
        }
    };

    const handleShare = (link: LinkData) => {
        // On mobile, try native share first
        if (navigator.share && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
            const mainUrl = `${shortLinkBase()}/${link.code}`;
            navigator.share({
                title: link.title || 'Check out this link',
                url: mainUrl,
            }).catch((error: unknown) => {
                // Closing the phone's own sheet is an answer, not a failure.
                if (error instanceof DOMException && error.name === 'AbortError') return;
                setShareLink(link);
            });
        } else {
            // On desktop, show share modal
            setShareLink(link);
        }
    };

    // Teams, folders and tags load separately, and a change in the Manage panel
    // reloads only the list it changed. One page load already sends most of the
    // per-second request budget; reloading all three after every edit pushed a
    // quick sequence of edits over it (429).
    const loadOrgs = useCallback(async () => {
        try {
            const res = await authFetch(API_ENDPOINTS.orgs);
            if (res.ok) {
                setOrgs(orgOptions(await res.json()));
                setOrgsLoaded(true);
            } else {
                setOrgs([]);
            }
        } catch (error) {
            if (error instanceof SessionExpiredError) return;
            logger.error('Failed to load teams', error);
            setOrgs([]);
        }
    }, []);

    // What each list's last failed load told the page, until that list is read.
    const listErrors = useRef({ folder: '', tag: '' });

    // A refresh that fails keeps the list it was to replace. A load that works
    // takes back what the last failure said, and nothing else: the other list
    // may still be missing, and the alert may be about something different.
    const loadScopedList = useCallback(async (kind: 'folder' | 'tag', org: number | null, refresh = false) => {
        const req = kind === 'folder' ? folderReq : tagReq;
        const requestId = ++req.current;
        const query = org != null ? `?${new URLSearchParams({ org_id: String(org) })}` : '';
        const setItems = kind === 'folder' ? setFolders : setTags;
        const failed = kind === 'folder' ? 'Failed to load folders' : 'Failed to load tags';
        const report = (message: string) => {
            const before = listErrors.current[kind];
            const other = listErrors.current[kind === 'folder' ? 'tag' : 'folder'];
            listErrors.current[kind] = message;
            if (message) setError(message);
            else if (before) setError(shown => (shown === before ? other : shown));
        };
        try {
            const res = await authFetch(`${kind === 'folder' ? API_ENDPOINTS.folders : API_ENDPOINTS.tags}${query}`);
            const items = res.ok ? catalogItems(await res.json()) : [];
            const message = res.ok ? '' : await responseError(res, failed);
            // Checked after the body is read: a team switch meanwhile owns the list now.
            if (requestId !== req.current) return;
            if (res.ok || !refresh) setItems(items);
            report(message);
        } catch (error) {
            if (requestId !== req.current) return;
            if (error instanceof SessionExpiredError) return;
            logger.error(failed, error);
            if (!refresh) setItems([]);
            report(failed);
        }
    }, []);

    useEffect(() => {
        if (!safeLocalStorage.getItem('token')) return;
        void loadOrgs();
    }, [loadOrgs]);

    useEffect(() => {
        if (!safeLocalStorage.getItem('token')) return;
        // The previous team's folders and tags are not offered while this
        // team's load: picking one would filter, or file a link, across teams.
        setFolders(prev => (prev.length === 0 ? prev : []));
        setTags(prev => (prev.length === 0 ? prev : []));
        void loadScopedList('folder', orgId);
        void loadScopedList('tag', orgId);
    }, [orgId, loadScopedList]);

    // A team the user is not (or no longer) a member of, from an old link or
    // a bookmark: its list is empty, its folders and tags are refused, and a
    // create would be too. Show the personal links and say why.
    useEffect(() => {
        if (!orgsLoaded || orgId == null || orgs.some(org => org.id === orgId)) return;
        setSearchParams(prev => {
            const next = new URLSearchParams(prev);
            next.delete('org');
            next.delete('folder');
            next.delete('tag');
            return next;
        }, { replace: true });
        setError('You are not a member of that team. Showing your personal links.');
    }, [orgsLoaded, orgs, orgId, setSearchParams]);

    const replaceParams = (mutate: (next: URLSearchParams) => void) => {
        const next = new URLSearchParams(searchParams);
        mutate(next);
        setSearchParams(next, { replace: true });
    };

    useEffect(() => {
        const next = new URLSearchParams(searchParams);
        const keep = (name: string, value: string, usual: string) => {
            if (value === usual) next.delete(name);
            else next.set(name, value);
        };
        keep('q', searchTerm, '');
        keep('sort', sortBy, 'date');
        keep('order', sortOrder, 'desc');
        if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
    }, [searchTerm, sortBy, sortOrder, searchParams, setSearchParams]);

    const folderById = new Map(folders.map(folder => [folder.id, folder]));
    const activeOrg = orgId != null ? orgs.find(org => org.id === orgId) ?? null : null;
    const activeOrgName = activeOrg?.name ?? null;
    // A viewer can read a team's links and nothing more: create, import,
    // edit, pin, clone, delete, bulk actions and folder or tag changes all
    // answer 403, so they are not offered. Until GET /orgs says the role, the
    // controls stay and the server decides.
    const readOnly = readOnlyIn(activeOrg);
    // Links the caller made in a team are in the personal list as well.
    const editingTeam = editingLink ? otherTeam(editingLink, orgId) : undefined;
    const selectedTeams = new Set(links.filter(link => selectedOnPage.includes(link.id)).map(link => otherTeam(link, orgId)));
    const moveTeam = selectedTeams.size > 1 ? 'mixed' : [...selectedTeams][0];
    // Nothing here to search, sort, filter or export.
    const firstRun = links.length === 0 && accountTotal === 0 && !scopeFiltered && !searchQuery
        && orgs.length === 0 && folders.length === 0 && tags.length === 0;
    const showBulkBar = selectedOnPage.length > 0 && !readOnly;

    if (!loading && !listLoaded) {
        return (
            <div className="page-frame py-12 lg:py-20">
                <SEO title="Dashboard" noIndex />
                <h1 className="section-title">Your links did not load</h1>
                <p role="alert" className="mt-4 max-w-[34em] text-lg text-muted">{error}</p>
                <button
                    type="button"
                    className="button-main mt-7"
                    onClick={() => {
                        setError('');
                        setLoading(true);
                        void fetchLinks(searchTerm);
                    }}
                >
                    Try again
                </button>
            </div>
        );
    }

    if (loading) {
        return (
            <div className="page-frame py-6 lg:py-10">
                <SEO title="Dashboard" noIndex />
                <div className="mb-8">
                    <div className="h-9 w-48 rounded bg-line2/70 animate-pulse" />
                </div>
                <Skeleton />
            </div>
        );
    }

    return (
        <div className="page-frame py-6 lg:py-10">
            <SEO title="Dashboard" noIndex />

            {editingLink && (
                <EditModal
                    link={editingLink}
                    onClose={() => setEditingLink(null)}
                    onSave={handleUpdate}
                    onTagsSaved={() => fetchLinks()}
                    burnEnabled={appSettings.burn_after_reading_enabled}
                    interstitialEnabled={appSettings.safe_link_interstitial_enabled}
                    routingEnabled={appSettings.conditional_routing_enabled}
                    bioEnabled={appSettings.link_in_bio_enabled}
                    folders={folders}
                    tags={tags}
                    otherTeam={editingTeam}
                />
            )}
            {qrLink && (
                <QRModal link={qrLink} onClose={() => setQrLink(null)} brandingEnabled={appSettings.qr_branding_enabled} />
            )}
            {shareLink && (
                <ShareModal
                    url={`${shortLinkBase()}/${shareLink.code}`}
                    title={shareLink.title || `Check out this link`}
                    onClose={() => setShareLink(null)}
                />
            )}
            {previewLink && (
                <PreviewModal
                    link={previewLink}
                    sparkline={sparklineData[previewLink.id]}
                    onClose={() => setPreviewLink(null)}
                />
            )}

            {/* Bulk Import Modal */}
            {showBulkImport && (
                <BulkImportModal
                    urls={bulkUrls}
                    onUrlsChange={setBulkUrls}
                    importing={bulkImporting}
                    report={bulkReport}
                    onImport={handleBulkImport}
                    onClose={() => setShowBulkImport(false)}
                />
            )}

            {error && (
                <div
                    role="alert"
                    className="animate-fade-in mb-4 flex items-center justify-between gap-3 rounded-lg border border-danger bg-surface py-1 pl-4 pr-1 font-medium text-danger"
                >
                    {error}
                    <button onClick={() => setError('')} aria-label="Dismiss error" className="inline-flex h-11 w-11 shrink-0 items-center justify-center">
                        <X className="h-5 w-5" />
                    </button>
                </div>
            )}

            {/* Create Link Form */}
            {readOnly ? (
                <p className="text-lg text-muted">
                    You can view the links in {activeOrgName}. Editors and admins can add and change them.
                </p>
            ) : (
                <CreateLinkForm
                    appSettings={appSettings}
                    initialUrl={createInitialUrl}
                    onCreated={() => { fetchLinks(); }}
                    onError={setError}
                    folders={folders}
                    tags={tags}
                    orgId={orgId}
                    orgName={activeOrgName}
                />
            )}

            {!firstRun && (
                <>
                    <div className="mb-4 mt-8 flex flex-wrap items-center gap-x-6 gap-y-1 lg:mt-10">
                        <div className="mr-auto">
                            <h1 className="text-3xl leading-tight lg:text-[2.75rem]">
                                {linkCount === null ? 'Your links' : `${linkCount.toLocaleString()} ${pluralize(linkCount, 'link')}`}
                            </h1>
                            <p className="flex flex-wrap items-center gap-x-4 text-muted">
                                {totalClicks !== null && (
                                    <span>{totalClicks.toLocaleString()} {pluralize(totalClicks, 'click')} in all</span>
                                )}
                                {activeLinks !== null && <span>{activeLinks} active</span>}
                                <LiveClickIndicator status={live.status} />
                            </p>
                        </div>
                        <div className="flex gap-x-5">
                            {!readOnly && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setBulkReport(null);
                                        setShowBulkImport(true);
                                    }}
                                    className="inline-flex min-h-11 items-center gap-2 font-semibold text-ink underline-offset-4 hover:underline"
                                >
                                    <Upload className="h-5 w-5" aria-hidden="true" />
                                    Import
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={handleExport}
                                className="inline-flex min-h-11 items-center gap-2 font-semibold text-ink underline-offset-4 hover:underline"
                            >
                                <Download className="h-5 w-5" aria-hidden="true" />
                                Export
                            </button>
                        </div>
                    </div>

                    <LinkFilters
                        searchQuery={searchQuery}
                        onSearchQueryChange={setSearchQuery}
                        sortBy={sortBy}
                        onSortByChange={setSortBy}
                        sortOrder={sortOrder}
                        onSortOrderChange={setSortOrder}
                        orgs={orgs}
                        orgId={orgId}
                        onOrgChange={(id) => {
                            replaceParams((next) => {
                                if (id == null) next.delete('org');
                                else next.set('org', String(id));
                                next.delete('folder');
                                next.delete('tag');
                            });
                        }}
                        folders={folders}
                        folderId={folderId}
                        onFolderChange={(id) => {
                            replaceParams((next) => {
                                if (id == null) next.delete('folder');
                                else next.set('folder', String(id));
                            });
                        }}
                        tags={tags}
                        tagId={tagId}
                        onTagChange={(id) => {
                            replaceParams((next) => {
                                if (id == null) next.delete('tag');
                                else next.set('tag', String(id));
                            });
                        }}
                        canManage={!readOnly}
                        onOrganizeOpened={() => {
                            void loadScopedList('folder', orgId, true);
                            void loadScopedList('tag', orgId, true);
                        }}
                        onOrganizeChanged={(kind) => { void loadScopedList(kind, orgId, true); }}
                        onFolderDeleted={(id) => {
                            if (folderId === id) {
                                replaceParams((next) => { next.delete('folder'); });
                            }
                            setLinks(prev => prev.map(link => (link.folder_id === id ? { ...link, folder_id: null } : link)));
                            setFolders(prev => prev.filter(folder => folder.id !== id));
                            void loadScopedList('folder', orgId, true);
                        }}
                        onTagDeleted={(id) => {
                            if (tagId === id) {
                                replaceParams((next) => { next.delete('tag'); });
                            }
                            setLinks(prev => prev.map(link => (
                                link.tags?.some(tag => tag.id === id) ? { ...link, tags: link.tags.filter(tag => tag.id !== id) } : link
                            )));
                            setTags(prev => prev.filter(tag => tag.id !== id));
                            void loadScopedList('tag', orgId, true);
                        }}
                    />
                </>
            )}

            {/* Links List */}
            <div className={showBulkBar ? 'pb-24 sm:pb-0' : undefined}>
                {paginatedLinks.length > 0 && (
                    <div className="mt-4 flex min-h-11 items-center justify-between gap-4 text-muted">
                        {!readOnly && selectableIds.length > 0 && (
                            <SelectAllCheckbox
                                checked={allOnPage}
                                indeterminate={selectedOnPage.length > 0 && !allOnPage}
                                onChange={toggleSelectPage}
                            />
                        )}
                        <p className="ml-auto text-right text-[0.95rem]">
                            Clicks in 30 days
                            <span className="max-sm:hidden">{sortBy === 'clicks' ? ', and in all' : ', and in the 30 before'}</span>
                        </p>
                    </div>
                )}
                {showBulkBar && (
                    <BulkActionBar
                        count={selectedOnPage.length}
                        busy={bulkBusy}
                        onDelete={() => applyBulk('delete', {})}
                        onSetExpiry={(expiresAt) => applyBulk('update', { expires_at: expiresAt })}
                        onRemoveExpiry={() => applyBulk('update', { remove_expiration: true })}
                        onMoveToFolder={(id) => applyBulk('update', id == null ? { remove_folder: true } : { folder_id: id })}
                        folders={folders}
                        otherTeam={moveTeam}
                    />
                )}
                <div className={paginatedLinks.length > 0 ? 'divide-y divide-line2 border-y border-faint' : undefined}>
                    {paginatedLinks.map(link => {
                        return (
                            <LinkRow
                                key={link.id}
                                link={link}
                                sparkline={sparklineData[link.id]}
                                showAll={sortBy === 'clicks'}
                                copied={copiedId === link.id}
                                sourceCopied={copiedSourceId === link.id}
                                cloning={cloningIds.has(link.id)}
                                selected={selectedIds.has(link.id) && !viewOnlyIds.has(link.id)}
                                clickFlash={live.flashNonce(link.id)}
                                onToggleSelect={toggleSelected}
                                onCopy={handleCopy}
                                onCopySource={handleCopySource}
                                onPreview={setPreviewLink}
                                onPin={handlePin}
                                onClone={handleClone}
                                onShare={handleShare}
                                onQr={setQrLink}
                                onEdit={setEditingLink}
                                onDelete={handleDelete}
                                folder={link.folder_id != null ? folderById.get(link.folder_id) ?? null : null}
                                readOnly={readOnly || viewOnlyIds.has(link.id)}
                            />
                        );
                    })}
                </div>

                {/* Pagination */}
                {(totalPages > 1 || hasMore) && (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-5 mt-1">
                        <p className="text-sm text-faint" aria-live="polite">
                            {hasMore ? (
                                <>Showing {links.length.toLocaleString()} of {shownTotal.toLocaleString()} links</>
                            ) : (
                                <>
                                    Showing {((currentPage - 1) * LINKS_PER_PAGE) + 1}-{Math.min(currentPage * LINKS_PER_PAGE, filteredLinks.length)} of {filteredLinks.length}
                                </>
                            )}
                        </p>
                        <div className="flex items-center gap-2">
                            {totalPages > 1 && (
                                <>
                                    <button
                                        onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                                        disabled={currentPage === 1}
                                        aria-label="Previous page"
                                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-faint bg-surface text-ink hover:border-ink disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        <ChevronLeft className="h-4 w-4" />
                                    </button>
                                    <span className="px-3 py-1 font-mono text-sm font-medium text-ink tabular-nums">
                                        {currentPage} / {totalPages}
                                    </span>
                                    <button
                                        onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                                        disabled={currentPage === totalPages}
                                        aria-label="Next page"
                                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-faint bg-surface text-ink hover:border-ink disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        <ChevronRight className="h-4 w-4" />
                                    </button>
                                </>
                            )}
                            {hasMore && (
                                <button
                                    onClick={loadMore}
                                    disabled={loadingMore}
                                    className="min-h-11 rounded-lg border border-faint bg-surface px-5 font-semibold text-ink hover:border-ink disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {loadingMore ? 'Loading…' : 'Load more'}
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {filteredLinks.length === 0 && searchQuery && (
                    <div className="py-12 text-lg text-muted">
                        No link matches “{searchQuery}”.
                    </div>
                )}

                {filteredLinks.length === 0 && !searchQuery && scopeFiltered && !error && (
                    <div className="py-12 text-lg text-muted">
                        No links in this view.
                    </div>
                )}

                {links.length === 0 && accountTotal === 0 && !scopeFiltered && !searchQuery && (
                    <div
                        className="animate-fade-in py-12"
                    >
                        {firstRun ? <h1 className="text-2xl">No links yet</h1> : <h2 className="text-2xl">No links yet</h2>}
                        <p className="mt-2 max-w-[34em] text-lg text-muted">
                            Paste a long address at the top and press Shorten. The short link then waits here with its QR code and its clicks.
                        </p>
                        <p className="mt-3 flex flex-wrap gap-x-7">
                            <button type="button" onClick={() => document.getElementById('create-url')?.focus()} className="text-link text-primary-600">
                                Make the first one
                            </button>
                            {firstRun && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setBulkReport(null);
                                        setShowBulkImport(true);
                                    }}
                                    className="text-link text-primary-600"
                                >
                                    Import a list
                                </button>
                            )}
                        </p>
                    </div>
                )}
            </div>
        </div>
    );
}
