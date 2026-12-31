import { Loader2, Upload } from 'lucide-react';
import { pluralize } from '../../utils/plural';
import { splitBulkLines, type BulkFailure } from './bulkImport';
import { field, label, mainButton, quietButton } from './controls';
import DialogFrame from './DialogFrame';

export interface BulkReport {
    message: string;
    failures: BulkFailure[];
}

interface BulkImportModalProps {
    urls: string;
    onUrlsChange: (urls: string) => void;
    importing: boolean;
    report: BulkReport | null;
    onImport: () => void;
    onClose: () => void;
}

export default function BulkImportModal({
    urls,
    onUrlsChange,
    importing,
    report,
    onImport,
    onClose,
}: BulkImportModalProps) {
    const validCount = splitBulkLines(urls).urls.length;

    return (
        <DialogFrame
            title="Bulk import URLs"
            wide
            busy={importing}
            onClose={onClose}
            footer={(
                <>
                    <span className="mr-auto text-muted">
                        {validCount} valid {pluralize(validCount, 'URL')}
                    </span>
                    <button type="button" onClick={onClose} disabled={importing} className={quietButton}>Cancel</button>
                    <button type="button" onClick={onImport} disabled={importing} className={mainButton}>
                        {importing
                            ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                            : <Upload className="h-5 w-5" aria-hidden="true" />}
                        Import All
                    </button>
                </>
            )}
        >
            <label htmlFor="bulk-urls" className={label}>Long addresses, one on each line</label>
            <textarea
                id="bulk-urls"
                value={urls}
                onChange={(e) => onUrlsChange(e.target.value)}
                readOnly={importing}
                className={`${field} h-48 py-2.5 font-mono`}
                placeholder="https://example.com/page1&#10;https://example.com/page2&#10;https://example.com/page3"
            />
            {report && (
                <div role="alert" className="mt-4 text-danger">
                    <p className="font-semibold">{report.message}</p>
                    {report.failures.length > 0 && (
                        <>
                            <ul
                                tabIndex={0}
                                aria-label="Failed URLs"
                                className="mt-2 max-h-40 divide-y divide-line2 overflow-y-auto border-y border-line2"
                            >
                                {report.failures.map((failure, index) => (
                                    <li key={index} className="break-all py-2">
                                        {failure.url && <span className="font-mono">{failure.url}</span>}
                                        {failure.url && ' '}
                                        <span>{failure.reason}</span>
                                    </li>
                                ))}
                            </ul>
                            {report.failures.some((failure) => failure.url) && (
                                <p className="mt-2">
                                    The URLs that failed are left in the box so you can fix them and import again.
                                </p>
                            )}
                        </>
                    )}
                </div>
            )}
        </DialogFrame>
    );
}
