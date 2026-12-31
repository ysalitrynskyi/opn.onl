import { useState, useEffect } from 'react';
import { ExternalLink, Globe } from 'lucide-react';
import { API_ENDPOINTS, authFetch } from '../config/api';

interface LinkPreviewData {
    url: string;
    title: string | null;
    description: string | null;
    image: string | null;
    site_name: string | null;
    favicon: string | null;
}

interface LinkPreviewCardProps {
    url: string;
    className?: string;
    compact?: boolean;
}

export const LinkPreviewCard = ({ url, className = '', compact = false }: LinkPreviewCardProps) => {
    const [preview, setPreview] = useState<LinkPreviewData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);

    useEffect(() => {
        const fetchPreview = async () => {
            try {
                setLoading(true);
                setError(false);
                const response = await authFetch(API_ENDPOINTS.previewMetadata, {
                    method: 'POST',
                    body: JSON.stringify({ url }),
                });

                if (response.ok) {
                    const data = await response.json();
                    setPreview(data);
                } else {
                    setError(true);
                }
            } catch {
                setError(true);
            } finally {
                setLoading(false);
            }
        };

        fetchPreview();
    }, [url]);

    const getDomain = (url: string) => {
        try {
            return new URL(url).hostname;
        } catch {
            return url;
        }
    };

    // Remote preview pictures and favicons are never shown: loading them would
    // give the viewer's IP address to the destination host.
    if (loading) {
        return <p role="status" className={`border-y border-line2 py-3 text-muted ${className}`}>Loading preview...</p>;
    }

    if (error || !preview) {
        return (
            <p className={`flex items-center gap-2 border-y border-line2 py-3 ${className}`}>
                <Globe className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 truncate">{getDomain(url)}</span>
            </p>
        );
    }

    const title = preview.title || getDomain(url);
    if (compact) {
        return (
            <div className={`border-y border-line2 py-2 ${className}`}>
                <p className="truncate font-semibold">{title}</p>
                {preview.description && <p className="truncate text-muted">{preview.description}</p>}
            </div>
        );
    }

    return (
        <div className={`border-y border-line2 py-3 ${className}`}>
            <p className="truncate text-muted">{preview.site_name || getDomain(url)}</p>
            <h3 className="mt-1 line-clamp-2 text-lg leading-snug">{title}</h3>
            {preview.description && <p className="mt-1 line-clamp-2">{preview.description}</p>}
            <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary-600 underline underline-offset-4"
            >
                Open link
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
        </div>
    );
};

export default LinkPreviewCard;
