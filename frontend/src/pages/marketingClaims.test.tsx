import { describe, it, expect } from 'vitest';
import { render, screen } from '../test/test-utils';
import Features from './Features';
import Pricing from './Pricing';
import About from './About';
import Docs from './Docs';
import Faq from './Faq';
import Home from './Home';

// Claims the product has no mechanism behind. Each used to be on the page.
describe('marketing copy', () => {
    it('does not offer support tiers or per-instance custom domains', () => {
        render(<Pricing />);

        // There is one contact address and one FRONTEND_URL; nothing is
        // prioritised and nothing maps several domains onto one instance.
        expect(screen.queryByText(/priority support/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/early access/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/custom domain support/i)).not.toBeInTheDocument();
    });

    it('does not say A/B splits are measured', () => {
        render(<Features />);

        // Clicks are not attributed to a routing rule, so no variant is measured.
        const routing = screen.getByText(/one link, many destinations/i);
        expect(routing).toHaveTextContent(/weighted a\/b split/i);
        expect(routing).not.toHaveTextContent(/measured/i);
    });

    // POST /links answers 401 without credentials unless the operator turns
    // ALLOW_ANONYMOUS_LINKS on.
    it('shows an API key in the first documented request', () => {
        const { container } = render(<Docs />);
        expect(container).not.toHaveTextContent(/no authentication required/i);
        expect(container).toHaveTextContent(/Authorization: Bearer opn_your_api_key/);
    });

    it('says on the home page that creating a link needs an account', () => {
        localStorage.removeItem('token');
        const { container } = render(<Home />);
        expect(container).toHaveTextContent(/you need a free account to create links/i);
    });

    // docker-compose.yml refuses to start without POSTGRES_PASSWORD and JWT_SECRET.
    it('does not promise a self-hosted start without the .env step', () => {
        const { container } = render(<Home />);
        expect(container).not.toHaveTextContent(/one command/i);
        expect(container).toHaveTextContent(/cp \.env\.example \.env/);
    });

    // Creation is rate limited per address, and nobody counts which plan is popular.
    it.each([['Pricing', Pricing], ['Features', Features], ['About', About], ['FAQ', Faq]] as const)(
        '%s does not promise unlimited use or invent popularity',
        (_, Page) => {
            const { container } = render(<Page />);
            expect(container).not.toHaveTextContent(/unlimited|no limits|(no|without|or) usage limits|most popular/i);
        },
    );

    // The only check is the instance's own blocklist.
    it('does not call a destination safe', () => {
        const { container } = render(<Features />);
        expect(container).not.toHaveTextContent(/looks safe/i);
    });
});
