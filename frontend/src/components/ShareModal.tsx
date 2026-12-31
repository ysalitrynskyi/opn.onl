import { Copy, Mail, Twitter, Facebook, Linkedin, MessageCircle, Check } from 'lucide-react';
import { useState } from 'react';
import { field, label, mainButton, textButton } from './dashboard/controls';
import DialogFrame from './dashboard/DialogFrame';
import { toast } from './Toast';

interface ShareModalProps {
    url: string;
    title?: string;
    onClose: () => void;
}

const openShareWindow = (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
};

export default function ShareModal({ url, title = 'Check out this link', onClose }: ShareModalProps) {
    const [copied, setCopied] = useState(false);

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            toast('Link copied!', 'success');
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast('Failed to copy', 'error');
        }
    };

    const u = encodeURIComponent(url);
    const t = encodeURIComponent(title);
    const targets = [
        { name: 'Email', icon: Mail, href: `mailto:?subject=${t}&body=${u}` },
        { name: 'Twitter', icon: Twitter, href: `https://twitter.com/intent/tweet?url=${u}&text=${t}` },
        { name: 'Facebook', icon: Facebook, href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
        { name: 'LinkedIn', icon: Linkedin, href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
        { name: 'WhatsApp', icon: MessageCircle, href: `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}` },
    ];

    return (
        <DialogFrame title="Share link" onClose={onClose}>
            <label htmlFor="share-url" className={label}>Short link</label>
            <div className="flex flex-col gap-2 sm:flex-row">
                <input
                    id="share-url"
                    type="text"
                    value={url}
                    readOnly
                    onFocus={event => event.target.select()}
                    className={`${field} font-mono`}
                />
                <button type="button" onClick={handleCopy} className={`${mainButton} shrink-0`}>
                    {copied ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
                    {copied ? 'Copied' : 'Copy link'}
                </button>
            </div>
            <h3 className="mt-5 text-lg">Send it with</h3>
            <ul className="mt-1 divide-y divide-line2 border-y border-line2">
                {targets.map(({ name, icon: Icon, href }) => (
                    <li key={name}>
                        <button type="button" onClick={() => openShareWindow(href)} className={`${textButton} w-full !justify-start !gap-3`}>
                            <Icon className="h-5 w-5" aria-hidden="true" />
                            {name}
                        </button>
                    </li>
                ))}
            </ul>
        </DialogFrame>
    );
}
