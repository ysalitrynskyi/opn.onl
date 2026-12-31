import { useEffect, useRef, useState } from 'react';
import { CalendarClock, Clock, FolderInput, Trash2 } from 'lucide-react';
import { pluralize } from '../../utils/plural';
import { localIsoDate } from '../../utils/localIsoDate';
import { endOfLocalDayIso } from './bulkActions';
import { checkbox, dangerButton, field, hint, label, mainButton, quietButton } from './controls';
import DialogFrame from './DialogFrame';
import type { CatalogItem } from './linkScope';
import { CATALOG_FAILED, useTeamCatalog } from './useTeamCatalog';

interface BulkActionBarProps {
    count: number;
    busy: boolean;
    /** Resolves true when the selection was cleared and focus should leave the bar. */
    onDelete: () => Promise<boolean>;
    onSetExpiry: (expiresAt: string) => Promise<boolean>;
    onRemoveExpiry: () => Promise<boolean>;
    /** `null` clears the folder (`remove_folder`). A number files the links there. */
    onMoveToFolder: (folderId: number | null) => Promise<boolean>;
    folders?: CatalogItem[];
    /**
     * Whose folders the selected links can go into when that is not the open
     * team: one team (null: personal), or 'mixed' when they have none in common.
     */
    otherTeam?: number | null | 'mixed';
}

type BulkDialog = 'delete' | 'expiry' | 'move';

/**
 * Selection actions. Fixed to the bottom of the screen on a narrow viewport,
 * in normal flow on a wide one. Dialogs live here so closing one returns
 * focus to the button that opened it.
 */
export default function BulkActionBar({
    count,
    busy,
    onDelete,
    onSetExpiry,
    onRemoveExpiry,
    onMoveToFolder,
    folders = [],
    otherTeam,
}: BulkActionBarProps) {
    const [dialog, setDialog] = useState<BulkDialog | null>(null);
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
        };
    }, []);

    const run = async (task: () => Promise<boolean>) => {
        await task();
        // The bar unmounts when the selection is cleared, and the dialog goes
        // with it. Setting state then would update a component that is gone.
        if (alive.current) setDialog(null);
    };

    return (
        <>
            <div
                role="toolbar"
                aria-label="Bulk actions"
                aria-busy={busy}
                className="fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center gap-2 border-t border-faint bg-surface px-4 py-3 shadow-lift sm:static sm:z-auto sm:mb-4 sm:border-t-0 sm:bg-primary-50 sm:shadow-none"
            >
                <span className="mr-2 w-full font-semibold text-ink sm:w-auto" aria-live="polite">
                    {count.toLocaleString()} {pluralize(count, 'link')} selected
                </span>
                <button
                    type="button"
                    onClick={() => setDialog('delete')}
                    disabled={busy}
                    className={`${quietButton} !text-danger`}
                >
                    <Trash2 className="h-5 w-5" aria-hidden="true" />
                    Delete
                </button>
                <button type="button" onClick={() => setDialog('expiry')} disabled={busy} className={quietButton}>
                    <CalendarClock className="h-5 w-5" aria-hidden="true" />
                    Set expiry
                </button>
                <button type="button" onClick={() => { void run(onRemoveExpiry); }} disabled={busy} className={quietButton}>
                    <Clock className="h-5 w-5" aria-hidden="true" />
                    Remove expiry
                </button>
                <button type="button" onClick={() => setDialog('move')} disabled={busy} className={quietButton}>
                    <FolderInput className="h-5 w-5" aria-hidden="true" />
                    Move to folder
                </button>
            </div>
            {dialog === 'delete' && (
                <ConfirmDeleteDialog
                    count={count}
                    busy={busy}
                    onCancel={() => setDialog(null)}
                    onConfirm={() => { void run(onDelete); }}
                />
            )}
            {dialog === 'expiry' && (
                <SetExpiryDialog
                    count={count}
                    busy={busy}
                    onCancel={() => setDialog(null)}
                    onConfirm={(ymd) => { void run(() => onSetExpiry(endOfLocalDayIso(ymd))); }}
                />
            )}
            {dialog === 'move' && (
                <MoveFolderDialog
                    folders={folders}
                    otherTeam={otherTeam}
                    busy={busy}
                    onCancel={() => setDialog(null)}
                    onConfirm={(folderId) => { void run(() => onMoveToFolder(folderId)); }}
                />
            )}
        </>
    );
}

interface SelectAllCheckboxProps {
    checked: boolean;
    indeterminate: boolean;
    onChange: () => void;
}

/** The box and the words beside it, which are its label: either one toggles the page. */
export function SelectAllCheckbox({ checked, indeterminate, onChange }: SelectAllCheckboxProps) {
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (ref.current) ref.current.indeterminate = indeterminate;
    }, [indeterminate]);

    return (
        <>
            <input
                ref={ref}
                id="link-select-all"
                type="checkbox"
                checked={checked}
                onChange={onChange}
                className={checkbox}
            />
            <label htmlFor="link-select-all" className="flex min-h-11 cursor-pointer items-center text-ink">
                Select all on this page
            </label>
        </>
    );
}

function ConfirmDeleteDialog({
    count,
    busy,
    onCancel,
    onConfirm,
}: {
    count: number;
    busy: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    const noun = pluralize(count, 'link');
    return (
        <DialogFrame title={`Delete ${count.toLocaleString()} ${noun}?`} busy={busy} onClose={onCancel}>
            <p className="text-ink">They stop redirecting immediately.</p>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={onCancel} disabled={busy} className={quietButton}>Cancel</button>
                <button
                    type="button"
                    onClick={onConfirm}
                    disabled={busy}
                    className={dangerButton}
                >
                    Delete
                </button>
            </div>
        </DialogFrame>
    );
}

function SetExpiryDialog({
    count,
    busy,
    onCancel,
    onConfirm,
}: {
    count: number;
    busy: boolean;
    onCancel: () => void;
    onConfirm: (ymd: string) => void;
}) {
    const [ymd, setYmd] = useState('');
    const noun = pluralize(count, 'link');
    return (
        <DialogFrame title="Set expiry" busy={busy} onClose={onCancel}>
            <p className="mb-4 text-ink">
                {count.toLocaleString()} {noun} stop redirecting at the end of this day.
            </p>
            <label htmlFor="bulk-expires" className={label}>
                Expiration
            </label>
            <input
                id="bulk-expires"
                type="date"
                value={ymd}
                min={localIsoDate()}
                onChange={(event) => setYmd(event.target.value)}
                className={field}
            />
            <div className="mt-6 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={onCancel} disabled={busy} className={quietButton}>Cancel</button>
                <button
                    type="button"
                    onClick={() => onConfirm(ymd)}
                    disabled={busy || !ymd}
                    className={mainButton}
                >
                    Set expiry
                </button>
            </div>
        </DialogFrame>
    );
}

function MoveFolderDialog({
    folders: openFolders,
    otherTeam,
    busy,
    onCancel,
    onConfirm,
}: {
    folders: CatalogItem[];
    otherTeam?: number | null | 'mixed';
    busy: boolean;
    onCancel: () => void;
    onConfirm: (folderId: number | null) => void;
}) {
    const [choice, setChoice] = useState('');
    const mixed = otherTeam === 'mixed';
    const { folders, state } = useTeamCatalog(mixed ? undefined : otherTeam, { folders: mixed ? [] : openFolders, tags: [] });
    return (
        <DialogFrame title="Move to folder" busy={busy} onClose={onCancel}>
            <label htmlFor="bulk-folder" className={label}>
                Folder
            </label>
            <select
                id="bulk-folder"
                value={choice}
                onChange={(event) => setChoice(event.target.value)}
                className={field}
            >
                <option value="">No folder</option>
                {folders.map(folder => (
                    <option key={folder.id} value={String(folder.id)}>{folder.name}</option>
                ))}
            </select>
            {mixed && <p className={hint}>These links belong to different teams, and a folder belongs to one. Select the links of one team to file them.</p>}
            {state === 'loading' && <p className={hint}>Loading folders…</p>}
            {state === 'failed' && <p className={hint}>{CATALOG_FAILED}</p>}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={onCancel} disabled={busy} className={quietButton}>Cancel</button>
                <button
                    type="button"
                    onClick={() => onConfirm(choice ? Number(choice) : null)}
                    disabled={busy}
                    className={mainButton}
                >
                    Move
                </button>
            </div>
        </DialogFrame>
    );
}
