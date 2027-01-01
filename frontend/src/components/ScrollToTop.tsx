import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

/** The section an address like /docs#self-host names, if the page has it. */
function sectionNamed(hash: string): HTMLElement | null {
    try {
        return hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
    } catch {
        return null; // Not a valid escape, so no section either.
    }
}

/** Opens each page at the top, or at the section named in its address. */
export default function ScrollToTop() {
    const { pathname, hash } = useLocation();
    const opened = useRef<string | null>(null);

    useEffect(() => {
        // Within one page the browser moves to the section itself.
        if (opened.current === pathname) return;
        opened.current = pathname;
        const section = sectionNamed(hash);
        if (section) section.scrollIntoView();
        else window.scrollTo(0, 0);
    }, [pathname, hash]);

    return null;
}
