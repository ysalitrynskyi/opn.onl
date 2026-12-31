import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Check, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

const MAX_TOASTS = 5;

const ICONS = { success: Check, error: AlertCircle, warning: AlertTriangle, info: Info };

// White text needs a fill dark enough for 4.5:1. The state tokens all clear it.
const FILLS = { success: 'bg-success', error: 'bg-danger', warning: 'bg-warning', info: 'bg-primary-600' };

interface ToastProps {
    id: number;
    message: string;
    type?: ToastType;
    duration?: number;
    onClose: (id: number) => void;
}

export function Toast({ id, message, type = 'success', duration, onClose }: ToastProps) {
    useEffect(() => {
        const timer = setTimeout(() => onClose(id), duration ?? (type === 'error' ? 8000 : 3000));
        return () => clearTimeout(timer);
    }, [duration, type, onClose, id]);

    const Icon = ICONS[type];
    return (
        <div className={`pointer-events-auto flex w-full items-start gap-3 rounded-2xl py-1 pl-4 pr-1 text-white shadow-lift sm:w-auto sm:max-w-md ${FILLS[type]}`}>
            <Icon className="mt-3 h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 py-2.5 font-semibold leading-snug [overflow-wrap:anywhere]">{message}</span>
            <button
                type="button"
                onClick={() => onClose(id)}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-white/15"
                aria-label="Close notification"
            >
                <X className="h-5 w-5" aria-hidden="true" />
            </button>
        </div>
    );
}

// Toast container for managing multiple toasts
interface ToastItem {
    id: number;
    message: string;
    type: ToastType;
}

let toastId = 0;
let addToastFn: ((message: string, type?: ToastType) => void) | null = null;

export function ToastContainer() {
    const [toasts, setToasts] = useState<ToastItem[]>([]);

    useEffect(() => {
        addToastFn = (message: string, type: ToastType = 'success') => {
            const id = ++toastId;
            setToasts(prev => [...prev, { id, message, type }].slice(-MAX_TOASTS));
        };
        return () => { addToastFn = null; };
    }, []);

    const removeToast = useCallback((id: number) => {
        setToasts(prev => prev.filter(t => t.id !== id));
    }, []);

    // Always on the page, so that screen readers hear what is added. One column:
    // a message that needs two lines pushes the others up instead of covering them.
    return (
        <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-[70] flex flex-col-reverse items-end gap-2">
            {toasts.map((toast) => (
                <Toast key={toast.id} id={toast.id} message={toast.message} type={toast.type} onClose={removeToast} />
            ))}
        </div>
    );
}

// Global toast function (intentionally colocated with the provider component)
// eslint-disable-next-line react-refresh/only-export-components
export function toast(message: string, type: ToastType = 'success') {
    if (addToastFn) {
        addToastFn(message, type);
    }
}

export default Toast;
