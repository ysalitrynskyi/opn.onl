import { Link } from 'react-router-dom';
import PageHead from '../components/PageHead';
import SEO from '../components/SEO';

const GROUPS: { title: string; intro: string; features: [string, string][] }[] = [
    {
        title: 'The link',
        intro: 'Set these when you make a link. You choose the ending once; everything else can change later.',
        features: [
            ['Your own ending', 'opn.onl/spring-glaze instead of six random letters.'],
            ['QR code', 'Pick a color, add the opn.onl logo if you like, and download it as PNG, or as SVG for print.'],
            ['Password', 'People have to know a word before the page opens.'],
            ['Start and end', 'The link starts working on one date and stops on another.'],
            ['Click limit', 'It stops after the number of clicks you choose. A one-time link stops after the first.'],
            ['Different pages for different people', 'One link, many destinations: choose by device, system, country or language, with an optional weighted A/B split.'],
            ['A page before the page', 'Visitors first see where the link goes and whether that address is on the blocklist of this server. You turn it on for each link.'],
        ],
    },
    {
        title: 'Your links together',
        intro: 'For five links or five thousand.',
        features: [
            ['Click statistics', 'How often a link is opened, on which days, from which countries, devices, browsers and sites. For a very busy link the breakdowns use the newest 50,000 clicks.'],
            ['Folders and tags', 'Search, filter and sort. Change many links at once.'],
            ['Import and export', 'Paste a whole list of addresses, and take everything out again as CSV.'],
            ['A page with your links', 'opn.onl/@you shows the links you choose. It is off until you turn it on.'],
            ['Teams', 'Invite people by email as admin, editor or viewer. You can hand a team over or delete it.'],
        ],
    },
    {
        title: 'Your account and your data',
        intro: 'The source code is public, so you can check all of this.',
        features: [
            ['Passkeys', 'Log in with your fingerprint, your face or a security key instead of a password.'],
            ['Nobody follows your visitors', 'Clicks are counted by the server your links are on. Nothing is sold, and there are no ads.'],
            ['API and MCP server', 'Make and change links from your own programs, or let an AI assistant do it.'],
            ['Your own server', 'Run all of it yourself with Docker Compose. The license is AGPL-3.0.'],
        ],
    },
];

export default function Features() {
    return (
        <>
            <SEO
                title="Features"
                description="Every opn.onl feature: branded QR codes, smart conditional routing, one-time links, a safe-link page, click statistics, passkeys, teams and an API."
                url="/features"
                card="features"
            />
            <PageHead title="Every feature" action={<Link to="/register" className="button-main">Create a free account</Link>}>
                Every feature is here for every account. There is no paid version.
            </PageHead>
            {GROUPS.map(group => (
                <section key={group.title} className="page-frame grid gap-x-[7%] gap-y-8 pt-14 last:pb-20 lg:grid-cols-[4fr_8fr] lg:pt-24 lg:last:pb-32">
                    <div className="self-start lg:sticky lg:top-24">
                        <h2 className="section-title">{group.title}</h2>
                        <p className="mt-4 max-w-[24em] text-lg text-muted">{group.intro}</p>
                    </div>
                    <dl className="facts">
                        {group.features.map(([name, what]) => (
                            <div key={name}>
                                <dt>{name}</dt>
                                <dd>{what}</dd>
                            </div>
                        ))}
                    </dl>
                </section>
            ))}
        </>
    );
}
