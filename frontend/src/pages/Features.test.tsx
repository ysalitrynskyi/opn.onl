import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen } from '../test/test-utils';
import Features from './Features';

/** The text of one feature: its name and what it says. */
function feature(name: string) {
    return screen.getByText(name, { selector: 'dt' }).parentElement!;
}

describe('Features page', () => {
    it.each([
        'Your own ending', 'QR code', 'Password', 'Start and end', 'Click limit', 'Click statistics',
        'Folders and tags', 'Import and export', 'Teams', 'Passkeys', 'API and MCP server', 'Your own server',
    ])('names %s and explains it', (name) => {
        render(<Features />);
        expect(feature(name).querySelector('dd')!.textContent!.length).toBeGreaterThan(20);
    });

    it('has one page heading and leads to sign-up', () => {
        render(<Features />);
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
        expect(screen.getByRole('link', { name: 'Create a free account' })).toHaveAttribute('href', '/register');
    });

    it('says the safe-link page checks this server\'s blocklist, and only when it is turned on', () => {
        render(<Features />);
        expect(feature('A page before the page')).toHaveTextContent(/blocklist of this server.*turn it on for each link/i);
    });

    it('does not claim that clicks appear live or unsampled', () => {
        render(<Features />);
        expect(feature('Click statistics')).not.toHaveTextContent(/real time|no sampling/i);
    });

    // The cap lives in the backend; read it so the copy cannot drift from it.
    const analyticsRs = resolve(process.cwd(), '../backend/src/handlers/analytics.rs');
    it.skipIf(!existsSync(analyticsRs))('quotes the click cap the stats endpoint enforces', () => {
        const cap = readFileSync(analyticsRs, 'utf8').match(/const MAX_STATS_EVENTS: u64 = ([\d_]+);/)?.[1];
        expect(cap).toBeDefined();
        render(<Features />);
        const quoted = Number(cap!.replaceAll('_', '')).toLocaleString('en-US');
        expect(feature('Click statistics')).toHaveTextContent(`newest ${quoted} clicks`);
    });
});
