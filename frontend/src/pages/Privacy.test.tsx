import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '../test/test-utils';
import ConsentBanner from '../components/ConsentBanner';
import Privacy from './Privacy';

// The policy is prerendered with the default windows and corrected from
// /auth/settings once the page is open, so it quotes what the operator set.
function mockSettings(settings: Record<string, unknown>) {
    global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(settings),
    });
}

const bodyText = () => document.body.textContent?.replace(/\s+/g, ' ') ?? '';

describe('Privacy retention windows', () => {
    beforeEach(() => {
        mockSettings({});
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('stores the referring site as a domain, not the full URL', () => {
        global.fetch = vi.fn().mockReturnValue(new Promise(() => {}));
        render(<Privacy />);

        expect(screen.getByText('Referring website (domain only)')).toBeInTheDocument();
        expect(screen.queryByText('Referrer URLs')).not.toBeInTheDocument();
        expect(screen.getByText('Last updated: December 31, 2026')).toBeInTheDocument();
        expect(screen.getByText(/effective as of December 31, 2026/)).toBeInTheDocument();
    });

    it('states the default windows before (and without) any answer from the API', () => {
        // Nothing resolved yet: this is what the prerendered HTML says.
        global.fetch = vi.fn().mockReturnValue(new Promise(() => {}));
        render(<Privacy />);

        expect(bodyText()).toContain('permanently removed 30 days later');
        expect(bodyText()).toContain('anonymized after 13 months by a scheduled job');
        expect(bodyText()).toContain('removed after 13 months');
        expect(bodyText()).toContain('permanently removed after the 30 days described above');
    });

    it('keeps the defaults when the API cannot be reached', async () => {
        global.fetch = vi.fn().mockRejectedValue(new Error('offline'));
        render(<Privacy />);

        await waitFor(() => expect(global.fetch).toHaveBeenCalled());
        expect(bodyText()).toContain('permanently removed 30 days later');
        expect(bodyText()).toContain('anonymized after 13 months by a scheduled job');
    });

    it("quotes the operator's windows once the settings arrive", async () => {
        mockSettings({ account_purge_days: 14, analytics_pii_retention_days: 90 });
        render(<Privacy />);

        await waitFor(() => expect(bodyText()).toContain('permanently removed 14 days later'));
        expect(bodyText()).toContain('permanently removed after the 14 days described above');
        expect(bodyText()).toContain('anonymized after 3 months by a scheduled job');
        expect(bodyText()).toContain('removed after 3 months');
        expect(bodyText()).not.toContain('30 days later');
        expect(bodyText()).not.toContain('13 months');
        // Answering a verified deletion request is a promise of the policy, not a setting.
        expect(bodyText()).toContain('verified deletion requests within 30 days');
    });

    it('says days when the window is not a whole number of months', async () => {
        mockSettings({ account_purge_days: 1, analytics_pii_retention_days: 400 });
        render(<Privacy />);

        await waitFor(() => expect(bodyText()).toContain('permanently removed 1 day later'));
        expect(bodyText()).toContain('anonymized after 400 days by a scheduled job');
    });

    it('does not promise removal that the operator switched off', async () => {
        mockSettings({ account_purge_days: null, analytics_pii_retention_days: null });
        render(<Privacy />);

        await waitFor(() =>
            expect(bodyText()).toContain('are kept until an administrator permanently removes them'),
        );
        expect(bodyText()).toContain('the data is kept until an administrator permanently removes it.');
        expect(bodyText()).toContain('not automatically anonymized on this deployment');
        expect(bodyText()).toContain('this deployment does not remove automatically');
        expect(bodyText()).not.toContain('30 days later');
        expect(bodyText()).not.toContain('13 months');
    });

    it('keeps a default for a field an older server does not send', async () => {
        mockSettings({ account_purge_days: 7 });
        render(<Privacy />);

        await waitFor(() => expect(bodyText()).toContain('permanently removed 7 days later'));
        expect(bodyText()).toContain('anonymized after 13 months by a scheduled job');
    });
});

describe('What the policy discloses', () => {
    const entry = (name: string) => screen.getByText(name, { selector: 'li > strong' }).closest('li');

    beforeEach(() => {
        mockSettings({});
        render(<Privacy />);
    });

    it('names what the contact form collects and that the mail provider carries it', () => {
        expect(entry('Contact messages:')).toHaveTextContent(/name, email address, subject and message.*not stored in our database/);
        expect(entry('Email delivery provider')).toHaveTextContent(/contact form/);
        expect(entry('Email delivery provider')).not.toHaveTextContent(/only/);
    });

    it('says that abuse reports are not removed automatically', () => {
        expect(entry('Abuse reports:')).toHaveTextContent(/email address.*no automatic removal/);
    });

    it('says which organization links stop with the account', () => {
        expect(bodyText()).toContain('an organization with other members belong to that organization and stay with it');
        expect(bodyText()).toContain('an organization where you are the only member stop with your account');
    });

    it('names the page measurement by Cloudflare, and does not deny it elsewhere', () => {
        expect(entry('Cloudflare')).toHaveTextContent(/Web Analytics/);
        const cookies = document.getElementById('cookies-local-storage')!;
        expect(cookies).toHaveTextContent(/When this site is served through Cloudflare.*Web Analytics.*sets no cookies/);
        expect(cookies).toHaveTextContent(/Apart from that, we do not use third-party analytics or tracking pixels/);
    });
});

describe('The analytics choice on the privacy page', () => {
    const loadAnalytics = vi.fn();
    const disableAnalytics = vi.fn();

    function open({ mode = 'opt-out', consent, gpc = false, dnt = false }: { mode?: string; consent?: string; gpc?: boolean; dnt?: boolean } = {}) {
        mockSettings({});
        window.GA_ID = 'G-TEST12345';
        window.GA_CONSENT_MODE = mode;
        window.loadAnalytics = loadAnalytics;
        window.disableAnalytics = disableAnalytics;
        Object.defineProperty(navigator, 'globalPrivacyControl', { value: gpc, configurable: true });
        Object.defineProperty(navigator, 'doNotTrack', { value: dnt ? '1' : null, configurable: true });
        if (consent) localStorage.setItem('analytics_consent', consent);
        return render(<><ConsentBanner /><Privacy /></>);
    }
    const choice = () => within(screen.getByRole('group', { name: 'Google Analytics' }));

    afterEach(() => {
        delete window.GA_ID;
        delete window.GA_CONSENT_MODE;
        delete window.loadAnalytics;
        delete window.disableAnalytics;
        Reflect.deleteProperty(navigator, 'globalPrivacyControl');
        Reflect.deleteProperty(navigator, 'doNotTrack');
    });

    it('stops analytics for a visitor who had accepted', async () => {
        const { user } = open({ consent: 'granted' });
        expect(choice().getByRole('status')).toHaveTextContent('You have accepted');

        await user.click(choice().getByRole('button', { name: 'Decline' }));

        expect(disableAnalytics).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem('analytics_consent')).toBe('denied');
        expect(choice().getByRole('status')).toHaveTextContent('You have declined');
    });

    it('lets a visitor who had declined accept', async () => {
        const { user } = open({ mode: 'opt-in', consent: 'denied' });
        await user.click(choice().getByRole('button', { name: 'Accept' }));

        expect(loadAnalytics).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem('analytics_consent')).toBe('granted');
    });

    it('answers the banner too', async () => {
        const { user } = open();
        expect(screen.getByRole('dialog', { name: 'Analytics consent' })).toBeInTheDocument();
        await user.click(choice().getByRole('button', { name: 'Decline' }));

        expect(screen.queryByRole('dialog', { name: 'Analytics consent' })).not.toBeInTheDocument();
    });

    it.each([
        ['Global Privacy Control', { gpc: true }],
        ['Do-Not-Track, where nothing loads without consent', { mode: 'opt-in', dnt: true }],
    ])('offers nothing to accept under %s', (_what, signals) => {
        open({ ...signals, consent: 'granted' });

        expect(screen.getByText(/your browser asks not to be tracked, so Google Analytics stays off/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
        expect(loadAnalytics).not.toHaveBeenCalled();
    });

    it('is absent where Google Analytics is not set up', () => {
        mockSettings({});
        render(<Privacy />);
        expect(screen.queryByRole('group', { name: 'Google Analytics' })).not.toBeInTheDocument();
    });
});
