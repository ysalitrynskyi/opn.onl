import { useEffect, useRef, useState } from 'react';
import { Check, Download, TriangleAlert } from 'lucide-react';
import { API_ENDPOINTS, authFetch, shortLinkHost } from '../../config/api';
import { checkRow, checkbox, field, hint, label, mainButton } from './controls';
import DialogFrame from './DialogFrame';
import { contrastOnWhite, MIN_QR_CONTRAST } from './qrContrast';
import type { LinkData } from './types';

const COLOR_PRESETS = [
    { name: 'Cobalt', value: '#2f37d8' },
    { name: 'Ink', value: '#0f1115' },
    { name: 'Emerald', value: '#059669' },
    { name: 'Rose', value: '#e11d48' },
    { name: 'Amber', value: '#d97706' },
];

/** PNG sizes the server draws. It accepts 256 to 1024 pixels. */
const SIZES = [
    { value: 512, name: 'For a screen, 512 pixels' },
    { value: 1024, name: 'For print, 1024 pixels' },
];

export default function QRModal({
    link,
    onClose,
    brandingEnabled = true,
}: {
    link: LinkData;
    onClose: () => void;
    brandingEnabled?: boolean;
}) {
    const [qrUrl, setQrUrl] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [color, setColor] = useState('#2f37d8');
    const [useLogo, setUseLogo] = useState(true);
    const [format, setFormat] = useState<'png' | 'svg'>('png');
    const [size, setSize] = useState(SIZES[0].value);
    const qrUrlRef = useRef<string | null>(null);

    // Re-fetch whenever a branding option changes. Debounced so dragging the
    // color picker doesn't hammer the backend.
    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError('');
        const timer = setTimeout(async () => {
            try {
                // With branding off the server ignores every option, the size too.
                const endpoint = new URL(API_ENDPOINTS.linkQr(link.id, brandingEnabled ? { color, logo: useLogo, format } : undefined), window.location.href);
                if (brandingEnabled && format === 'png') endpoint.searchParams.set('size', String(size));
                const res = await authFetch(endpoint.href);
                if (cancelled) return;
                if (res.ok) {
                    const blob = await res.blob();
                    if (cancelled) return;
                    const url = URL.createObjectURL(blob);
                    if (qrUrlRef.current) URL.revokeObjectURL(qrUrlRef.current);
                    qrUrlRef.current = url;
                    setQrUrl(url);
                } else {
                    setError('Failed to load QR code');
                }
            } catch {
                if (!cancelled) setError('Failed to load QR code');
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [link.id, color, useLogo, format, size, brandingEnabled]);

    // Revoke the last object URL on unmount.
    useEffect(
        () => () => {
            if (qrUrlRef.current) {
                URL.revokeObjectURL(qrUrlRef.current);
                qrUrlRef.current = null;
            }
        },
        []
    );

    const downloadQR = () => {
        if (!qrUrl) return;
        const ext = brandingEnabled ? format : 'png';
        const a = document.createElement('a');
        a.href = qrUrl;
        a.download = `qr-${link.code}.${ext}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    };

    const contrast = contrastOnWhite(color);
    const chosen = (value: string) => color.toLowerCase() === value.toLowerCase();

    return (
        <DialogFrame
            title="QR code"
            wide={brandingEnabled}
            onClose={onClose}
            footer={(
                // Until the new picture is here, the old one would be saved under the new format's name.
                <button type="button" onClick={downloadQR} disabled={!qrUrl || loading || error !== ''} className={mainButton}>
                    <Download className="h-5 w-5" aria-hidden="true" />
                    Download
                </button>
            )}
        >
            <div className={brandingEnabled ? 'grid gap-x-8 gap-y-5 sm:grid-cols-[14rem_1fr]' : ''}>
                <div className="text-center">
                    <div className="mx-auto flex h-40 w-40 items-center justify-center sm:h-56 sm:w-56" aria-busy={loading}>
                        {error ? (
                            <p role="alert" className="font-medium text-danger">{error}</p>
                        ) : qrUrl ? (
                            <img src={qrUrl} alt="QR Code" className={`h-full w-full ${loading ? 'opacity-50' : ''}`} />
                        ) : (
                            <div className="h-8 w-8 animate-spin rounded-full border-2 border-line2 border-t-primary-600" role="status" aria-label="Loading QR code" />
                        )}
                    </div>
                    <p className="mt-2 font-mono text-ink [overflow-wrap:anywhere]">{shortLinkHost()}/{link.code}</p>
                </div>

                {brandingEnabled && (
                    <div className="space-y-4">
                        <fieldset>
                            <legend className={label}>Color</legend>
                            <div className="flex flex-wrap gap-2">
                                {COLOR_PRESETS.map(p => (
                                    <button
                                        key={p.value}
                                        type="button"
                                        onClick={() => setColor(p.value)}
                                        aria-pressed={chosen(p.value)}
                                        className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 font-medium text-ink ${chosen(p.value) ? 'border-ink bg-primary-50' : 'border-line2 hover:border-ink'}`}
                                    >
                                        <span className="flex h-5 w-5 items-center justify-center rounded-full text-white" style={{ backgroundColor: p.value }} aria-hidden="true">
                                            {chosen(p.value) && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                                        </span>
                                        {p.name}
                                    </button>
                                ))}
                                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line2 px-3 font-medium text-ink hover:border-ink">
                                    <input
                                        type="color"
                                        value={color}
                                        onChange={e => setColor(e.target.value)}
                                        className="h-7 w-7 cursor-pointer"
                                        aria-label="Pick a custom color"
                                    />
                                    Your own
                                </label>
                            </div>
                            {contrast < MIN_QR_CONTRAST && (
                                <p role="status" className="mt-2 flex items-start gap-2 font-medium text-danger">
                                    <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                                    Too pale to scan: its contrast with white is {contrast.toFixed(1)} to 1. Choose a darker color, at least {MIN_QR_CONTRAST} to 1.
                                </p>
                            )}
                        </fieldset>

                        <label className={checkRow}>
                            <input type="checkbox" checked={useLogo} onChange={e => setUseLogo(e.target.checked)} className={checkbox} />
                            Logo in center
                        </label>

                        <div>
                            <label htmlFor="qr-file" className={label}>File</label>
                            <select
                                id="qr-file"
                                value={format === 'svg' ? 'svg' : size}
                                onChange={e => {
                                    const png = e.target.value !== 'svg';
                                    setFormat(png ? 'png' : 'svg');
                                    if (png) setSize(Number(e.target.value));
                                }}
                                className={field}
                            >
                                {SIZES.map(({ value, name }) => <option key={value} value={value}>PNG: {name}</option>)}
                                <option value="svg">SVG: sharp at any size</option>
                            </select>
                            <p className={hint}>
                                {format === 'svg'
                                    ? 'For posters, signs and anything a print shop makes.'
                                    : `Prints sharp up to about ${Math.floor((size / 300) * 2.54)} cm wide.`}
                            </p>
                        </div>
                    </div>
                )}
            </div>
        </DialogFrame>
    );
}
