import type { ReactNode, Ref } from 'react';
import { Link } from 'react-router-dom';
import {
    ArrowDownRight, ArrowUpRight, Ban, CalendarDays, Check, Clock, Copy, CopyPlus, Edit2, Eye,
    Link2, Lock, MousePointerClick, Pin, QrCode, Share2, Trash2,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { shortLinkBase } from '../../config/api';
import RowMenu, { type RowMenuItem } from './RowMenu';
import { pluralize } from '../../utils/plural';
import { swatchColor } from './linkScope';
import { clickCapReached, clickLimitLabel, formatBadgeDay, rowStatus, type RowStatus } from './linkStatus';
import type { LinkData, SparklineSeries } from './types';

interface LinkRowProps {
    link: LinkData;
    sparkline?: SparklineSeries;
    copied: boolean;
    sourceCopied: boolean;
    cloning: boolean;
    selected: boolean;
    /** Non-zero while a live click should flash the count. A new value restarts it. */
    clickFlash?: number;
    onToggleSelect: (id: number) => void;
    onCopy: (link: LinkData) => void;
    onCopySource: (link: LinkData) => void;
    onPreview: (link: LinkData) => void;
    onPin: (link: LinkData) => void;
    onClone: (link: LinkData) => void;
    onShare: (link: LinkData) => void;
    onQr: (link: LinkData) => void;
    onEdit: (link: LinkData) => void;
    onDelete: (id: number) => void;
    /** Folder name for `link.folder_id`, when the current list includes that folder. */
    folder?: { name: string; color?: string | null } | null;
    /** A team viewer's row: no selection, pin, clone, edit or delete, which the API refuses them. */
    readOnly?: boolean;
    // AnimatePresence mode="popLayout" measures the row by cloning it with a ref.
    ref?: Ref<HTMLDivElement>;
}

export default function LinkRow({
    link,
    sparkline,
    copied,
    sourceCopied,
    cloning,
    selected,
    clickFlash = 0,
    onToggleSelect,
    onCopy,
    onCopySource,
    onPreview,
    onPin,
    onClone,
    onShare,
    onQr,
    onEdit,
    onDelete,
    folder = null,
    readOnly = false,
    ref,
}: LinkRowProps) {
    const mainUrl = `${shortLinkBase()}/${link.code}`;
    // Read at every render, so a reload of the list moves the states on.
    const status = rowStatus(link);
    const states = rowStates(link, status);
    const recent = sparkline?.recent;
    const previous = sparkline?.previous;
    const compared = recent !== undefined && previous !== undefined;
    const destination = link.original_url.replace(/^https?:\/\//, '');
    const name = link.code;

    const actions: RowMenuItem[] = [
        { text: 'QR code', label: `Show QR code for ${name}`, icon: <QrCode aria-hidden="true" />, onSelect: () => onQr(link) },
        ...(readOnly ? [] : [
            { text: 'Edit', label: `Edit link ${name}`, icon: <Edit2 aria-hidden="true" />, onSelect: () => onEdit(link), editId: link.id },
        ]),
        { text: 'Share', label: `Share link ${name}`, icon: <Share2 aria-hidden="true" />, onSelect: () => onShare(link) },
        { text: 'Preview the page', label: `Preview destination for ${name}`, icon: <Eye aria-hidden="true" />, onSelect: () => onPreview(link) },
        ...(readOnly ? [] : [
            { text: link.is_pinned ? 'Unpin' : 'Keep on top', label: `${link.is_pinned ? 'Unpin' : 'Pin'} link ${name}`, icon: <Pin aria-hidden="true" />, onSelect: () => onPin(link) },
            { text: 'Duplicate', label: `Clone link ${name}`, icon: <CopyPlus aria-hidden="true" />, onSelect: () => onClone(link), disabled: cloning },
            { text: 'Delete', label: `Delete link ${name}`, icon: <Trash2 aria-hidden="true" />, onSelect: () => onDelete(link.id), danger: true },
        ]),
    ];

    return (
        <motion.div
            ref={ref}
            layout="position"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={`link-row pb-2 pt-4 lg:py-5 ${selected ? 'bg-primary-50' : ''}`}
        >
            {!readOnly && (
                <label className="flex h-11 w-7 cursor-pointer items-center [grid-area:pick]">
                    <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => onToggleSelect(link.id)}
                        aria-label={`Select link ${name}`}
                        className="h-5 w-5 accent-primary-600"
                    />
                </label>
            )}

            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3.5 self-start pt-2 [grid-area:name]">
                <a
                    href={mainUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-display text-xl font-extrabold tracking-tight text-ink [font-stretch:92%] [overflow-wrap:anywhere] underline-offset-4 hover:text-primary-600 hover:underline"
                    aria-label={mainUrl.replace(/^https?:\/\//, '')}
                >
                    /{name}
                </a>
                {link.title && <span className="order-last min-w-0 truncate font-medium text-ink max-lg:basis-full lg:order-none">{link.title}</span>}
                {link.is_pinned && <Pin className="h-4 w-4 self-center fill-current text-primary-600" aria-label="Pinned" role="img" />}
            </div>

            <div className="min-w-0 [grid-area:about]">
                <div className="flex min-w-0 items-center gap-1">
                    <a
                        href={link.original_url}
                        target="_blank"
                        rel="noreferrer"
                        className="min-w-0 truncate text-muted underline-offset-4 hover:text-ink hover:underline"
                        title={link.original_url}
                    >
                        {destination}
                    </a>
                    <button
                        type="button"
                        onClick={() => onCopySource(link)}
                        className="-my-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-faint hover:bg-primary-50 hover:text-primary-600"
                        title="Copy source URL"
                        aria-label={`Copy source URL for ${name}`}
                    >
                        {sourceCopied ? <Check className="h-4 w-4 text-success" /> : <Link2 className="h-4 w-4" />}
                    </button>
                </div>
                {(folder || (link.tags?.length ?? 0) > 0) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                        {folder && <LabelChip name={folder.name} color={folder.color} />}
                        {(link.tags ?? []).slice(0, VISIBLE_TAGS).map(tag => (
                            <LabelChip key={tag.id} name={tag.name} color={tag.color} />
                        ))}
                        {(link.tags?.length ?? 0) > VISIBLE_TAGS && (
                            <span
                                className="text-sm text-muted"
                                title={(link.tags ?? []).slice(VISIBLE_TAGS).map(tag => tag.name).join(', ')}
                            >
                                +{(link.tags?.length ?? 0) - VISIBLE_TAGS}
                            </span>
                        )}
                    </div>
                )}
            </div>

            {states.length > 0 && (
                <ul className="flex flex-wrap gap-x-5 gap-y-1 self-center [grid-area:state] lg:block lg:space-y-1 lg:self-start lg:pt-2.5">
                    {states.map(state => (
                        <li key={state.text} title={state.title} className={`flex items-center gap-2 text-[0.95rem] font-semibold [&>svg]:h-[1.15rem] [&>svg]:w-[1.15rem] [&>svg]:shrink-0 ${state.stopped ? 'text-danger' : 'text-ink'}`}>
                            {state.icon}
                            {state.text}
                        </li>
                    ))}
                </ul>
            )}

            <Link
                to={`/analytics/${link.id}`}
                aria-label={compared
                    ? `${recent.toLocaleString()} ${pluralize(recent, 'click')} in 30 days, ${previous.toLocaleString()} in the 30 days before, ${link.click_count.toLocaleString()} in all. Analytics for ${name}`
                    : `${link.click_count.toLocaleString()} ${pluralize(link.click_count, 'click')}, analytics for ${name}`}
                className="group flex min-h-11 items-center gap-2 self-start tabular-nums [grid-area:clicks] lg:block lg:pt-1.5 lg:text-right"
            >
                <span
                    key={clickFlash}
                    className={`text-lg font-bold underline-offset-4 group-hover:text-primary-600 group-hover:underline lg:text-xl ${clickFlash ? 'animate-live-click text-primary-600' : 'text-ink'}`}
                >
                    {compared && <Trend recent={recent} previous={previous} />}
                    {(compared ? recent : link.click_count).toLocaleString()}
                </span>
                <span className="text-[0.95rem] text-muted lg:block">
                    {compared ? `before: ${previous.toLocaleString()}` : pluralize(link.click_count, 'click')}
                </span>
            </Link>

            <div className="flex justify-end [grid-area:act]">
                <button
                    type="button"
                    onClick={() => onCopy(link)}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-ink hover:bg-primary-50 hover:text-primary-600"
                    title="Copy short URL"
                    aria-label={`Copy short URL for ${name}`}
                >
                    {copied ? <Check className="h-[1.4rem] w-[1.4rem] text-success" /> : <Copy className="h-[1.4rem] w-[1.4rem]" />}
                </button>
                <RowMenu label={`More for ${name}`} items={actions} />
            </div>
        </motion.div>
    );
}

/** The direction is said in words on the link itself; the arrow is for the eye. */
function Trend({ recent, previous }: { recent: number; previous: number }) {
    if (recent === previous) return null;
    const Icon = recent > previous ? ArrowUpRight : ArrowDownRight;
    return <Icon className={`mr-1 inline h-5 w-5 align-[-0.15em] ${recent > previous ? 'text-primary-600' : 'text-muted'}`} strokeWidth={2.5} aria-hidden="true" />;
}

interface RowState {
    text: string;
    icon: ReactNode;
    title?: string;
    /** The link does not open at the moment. */
    stopped?: boolean;
}

/** What is special about a link, in words. An ordinary open link has nothing to say. */
function rowStates(link: LinkData, status: RowStatus): RowState[] {
    const states: RowState[] = [];
    if (status.badge) {
        const Icon = status.badge.label === 'Not started' ? Clock : Ban;
        states.push({ text: status.badge.label, icon: <Icon aria-hidden="true" />, title: status.badge.reason, stopped: status.badge.label !== 'Not started' });
    } else if (status.inactiveUnexplained) {
        states.push({ text: 'Inactive', icon: <Ban aria-hidden="true" />, stopped: true });
    }
    if (status.startsLater && link.starts_at) {
        states.push({ text: `Starts ${formatBadgeDay(link.starts_at)}`, icon: <CalendarDays aria-hidden="true" /> });
    }
    if (link.expires_at) {
        const past = status.badge?.label === 'Expired';
        states.push({ text: `${past ? 'Ended' : 'Ends'} ${new Date(link.expires_at).toLocaleDateString()}`, icon: <CalendarDays aria-hidden="true" /> });
    }
    if (link.max_clicks != null) {
        states.push({ text: clickLimitLabel(link.click_count, link.max_clicks), icon: <MousePointerClick aria-hidden="true" />, stopped: clickCapReached(link) });
    }
    if (link.has_password) {
        states.push({ text: 'Asks for a password', icon: <Lock aria-hidden="true" /> });
    }
    return states;
}

// A row shows two tags and a count of the rest, so a heavily tagged link
// keeps the same height as any other.
const VISIBLE_TAGS = 2;

function LabelChip({ name, color }: { name: string; color?: string | null }) {
    const swatch = swatchColor(color);
    return (
        <span className="inline-flex items-center gap-1.5 text-sm text-muted">
            {swatch && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: swatch }} aria-hidden="true" />}
            {name}
        </span>
    );
}
