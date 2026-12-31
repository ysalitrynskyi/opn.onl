import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blockSiteStorage } from '../test/helpers';
import { pageLoaded, reloadForMissingPage } from './newRelease';

// A tab left open across a release asks for page files the server no longer has.
describe('reloadForMissingPage', () => {
    const reload = vi.fn();

    beforeEach(() => {
        window.sessionStorage.clear();
        reload.mockReset();
    });

    it('reloads once, and not again when the page is still missing after that', () => {
        reloadForMissingPage(reload);
        reloadForMissingPage(reload);

        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('reloads again for a later release, once a page has loaded in between', () => {
        reloadForMissingPage(reload);
        pageLoaded();
        reloadForMissingPage(reload);

        expect(reload).toHaveBeenCalledTimes(2);
    });

    it('does not reload when the browser cannot remember that it did', () => {
        const unblock = blockSiteStorage();
        try {
            reloadForMissingPage(reload);
        } finally {
            unblock();
        }

        expect(reload).not.toHaveBeenCalled();
    });

    it('does not reload while offline, since the page would be lost for the browser\'s own error', () => {
        const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        reloadForMissingPage(reload);
        online.mockRestore();

        expect(reload).not.toHaveBeenCalled();
    });
});
