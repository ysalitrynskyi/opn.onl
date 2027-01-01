import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import PageHead from '../components/PageHead';
import SEO from '../components/SEO';

const API_BASE = (import.meta.env.VITE_API_URL || 'https://l.opn.onl').replace(/\/+$/, '');
// short_url is built from the frontend origin, api_url from the API origin.
const SHORT_BASE = (import.meta.env.VITE_FRONTEND_URL || 'https://opn.onl').replace(/\/+$/, '');
const GITHUB = 'https://github.com/ysalitrynskyi/opn.onl';

const SECTIONS = [
    ['start', 'Your first link'],
    ['auth', 'Signing in to the API'],
    ['api', 'Create a link'],
    ['list', 'List links'],
    ['update', 'Change a link'],
    ['endpoints', 'Other addresses'],
    ['self-host', 'Run it yourself'],
    ['settings', 'Settings of the server'],
    ['features', 'Features'],
    ['support', 'Get help'],
];

const FIRST_LINK = `curl -X POST ${API_BASE}/links \\
  -H "Authorization: Bearer opn_your_api_key" \\
  -H "Content-Type: application/json" \\
  -d '{"original_url": "https://en.wikipedia.org/wiki/URL_shortening"}'`;

const LOGIN = `curl -X POST ${API_BASE}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email": "you@example.com", "password": "your password"}'`;

const CREATE_REQUEST = `{
  "original_url": "https://en.wikipedia.org/wiki/URL_shortening",
  "custom_alias": "my-link",
  "title": "My link title",
  "password": "secret123",
  "expires_at": "2099-12-31T23:59:59Z",
  "notes": "Internal notes"
}`;

const CREATE_RESPONSE = `{
  "id": 123,
  "code": "my-link",
  "short_url": "${SHORT_BASE}/my-link",
  "api_url": "${API_BASE}/my-link",
  "original_url": "https://en.wikipedia.org/wiki/URL_shortening",
  "click_count": 0,
  "created_at": "2026-01-01T00:00:00Z",
  "expires_at": "2099-12-31T23:59:59Z",
  "has_password": true,
  "is_active": true,
  "tags": []
}`;

const INSTALL = `git clone ${GITHUB}.git
cd opn.onl
cp .env.example .env
nano .env
docker compose up -d`;

const ENDPOINTS: [verb: string, path: string, what: ReactNode][] = [
    ['GET', '/links/{id}', 'Get one link, in the same shape as an item of the list'],
    ['DELETE', '/links/{id}', 'Delete a link'],
    ['GET', '/links/{id}/stats', 'Get the statistics of a link'],
    ['GET', '/links/{id}/qr', <>Get the QR code. You can add <C>color</C>, <C>logo=true</C> and <C>format=svg</C></>],
    ['GET', '/links/{id}/rules', 'List the rules that send visitors to different pages'],
    ['PUT', '/links/{id}/rules', 'Replace those rules'],
    ['GET', '/links/export', 'Export links as CSV'],
    ['PUT', '/auth/bio', 'Change the settings of your bio page'],
    ['PUT', '/auth/bio/order', 'Reorder the personal links on your bio page'],
    ['GET', '/api/bio/{username}', 'Read a public bio page, when its owner has turned it on'],
    ['GET', '/auth/api-keys', 'List your API keys'],
    ['POST', '/auth/api-keys', 'Create an API key'],
    ['DELETE', '/auth/api-keys/{id}', 'Revoke an API key'],
];

const VARIABLES = [
    ['POSTGRES_USER', 'Database user', 'postgres'],
    ['POSTGRES_PASSWORD', 'Database password', 'Required'],
    ['POSTGRES_DB', 'Database name', 'opn_onl'],
    ['JWT_SECRET', 'Secret that signs the login tokens, at least 32 bytes', 'Required'],
    ['BASE_URL', 'Public URL of this instance. Set this to your own host', 'https://opn.onl'],
    ['FRONTEND_URL', "Public URL of this instance's site. Set this to your own host", 'https://opn.onl'],
    ['VITE_API_URL', "Address of this instance's API, built into the site. Set this to your own host", 'https://api.opn.onl'],
    ['VITE_FRONTEND_URL', "Address of this instance's site, built into the site. Set this to your own host", 'https://opn.onl'],
    ['REDIS_URL', 'Address of Redis, which is optional', 'Set by Compose'],
    ['SMTP_HOST', 'Mail server', 'None'],
    ['MIN_ALIAS_LENGTH', 'Shortest custom alias', '5'],
    ['MAX_ALIAS_LENGTH', 'Longest custom alias', '25 in the Compose files, 50 if unset'],
    ['ENABLE_URL_SANITIZATION', 'Refuse addresses that carry script code', 'true'],
    ['ENABLE_QR_BRANDING', 'Colour, logo and SVG for QR codes', 'true'],
    ['ENABLE_BURN_AFTER_READING', 'One-time links', 'true'],
    ['ENABLE_SAFE_LINK_INTERSTITIAL', 'A page that shows the destination first', 'true'],
    ['ENABLE_CONDITIONAL_ROUTING', 'Different pages by device, system, country or language, and A/B splits', 'true'],
    ['ENABLE_LINK_IN_BIO', 'Public bio pages, which each person turns on', 'true'],
    ['ENABLE_API_KEYS', 'Personal API keys', 'true'],
    ['ENABLE_PASSKEYS', 'Login with a passkey', 'true'],
    ['ENABLE_ACCOUNT_DELETION', 'People can delete their own account', 'false'],
];

const FEATURES = [
    ['Custom aliases', 'You choose the words after the slash.'],
    ['Statistics', 'Clicks by day, place and device.'],
    ['Passwords', 'The link asks for one before it opens.'],
    ['End dates', 'The link stops working on the day you set.'],
    ['Folders', 'Sort your links on the dashboard.'],
    ['Tags', 'Label and filter links on the dashboard.'],
    ['Teams', 'Share links with other people, in the app.'],
];

function C({ children }: { children: ReactNode }) {
    return <code className="font-mono text-[0.95em] font-semibold [overflow-wrap:anywhere]">{children}</code>;
}

/** A command or an example: long lines wrap, so nothing scrolls sideways. */
function CodeBlock({ code, name }: { code: string; name: string }) {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            // No clipboard here; the text can still be selected.
        }
    };
    return (
        <div className="min-w-0 rounded-2xl bg-primary-50 px-4 pt-4 sm:px-5">
            <pre tabIndex={0} role="region" aria-label={name} className="overflow-x-auto pb-2 font-mono text-base leading-7"><code>{code}</code></pre>
            <button type="button" onClick={copy} className="inline-flex min-h-12 items-center gap-2 font-bold text-primary-600 underline-offset-4 hover:underline">
                {copied ? <Check className="h-5 w-5" aria-hidden="true" /> : <Copy className="h-5 w-5" aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy'}<span className="sr-only"> {name}</span>
            </button>
        </div>
    );
}

function Section({ index, children }: { index: number; children: ReactNode }) {
    const [id, title] = SECTIONS[index];
    return (
        <section id={id} className="scroll-mt-28 space-y-5">
            <h2 className="text-3xl leading-tight lg:text-4xl">{title}</h2>
            {children}
        </section>
    );
}

/** The method and the address of one API call. */
function Call({ verb, path }: { verb: string; path: string }) {
    return <p><C>{verb} {path}</C></p>;
}

function Names({ rows }: { rows: [name: string, what: ReactNode][] }) {
    return (
        <ul className="border-t border-line2">
            {rows.map(([name, what]) => (
                <li key={name} className="border-b border-line2 py-3"><C>{name}</C>: {what}</li>
            ))}
        </ul>
    );
}

export default function Docs() {
    return (
        <>
            <SEO
                title="Documentation"
                description="Learn how to use the opn.onl API to create and manage short links programmatically."
                url="/docs"
                card="docs"
            />
            <PageHead title="Documentation" action={<Link to="/settings" className="button-main">Create an API key</Link>}>
                Make and change links from your own programs, or run opn.onl on your own server.
            </PageHead>

            <div className="page-frame grid gap-x-[7%] gap-y-10 py-12 lg:grid-cols-[4fr_8fr] lg:py-24">
                <nav aria-label="Contents" className="self-start lg:sticky lg:top-28 low:static">
                    <p className="font-display text-2xl font-extrabold tracking-tight [font-stretch:88%]">Contents</p>
                    <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5 leading-snug lg:block lg:leading-normal">
                        {SECTIONS.map(([id, title]) => (
                            <li key={id}>
                                <a href={`#${id}`} className="inline-flex min-h-11 items-center text-lg text-primary-600 underline underline-offset-4">{title}</a>
                            </li>
                        ))}
                    </ul>
                </nav>

                <div className="min-w-0 max-w-[48rem] space-y-16 text-lg leading-relaxed">
                    <Section index={0}>
                        <p>Create an API key in Settings, under API keys. Put it in this command in place of <C>opn_your_api_key</C>:</p>
                        <CodeBlock code={FIRST_LINK} name="the first request" />
                        <p>
                            The answer holds the short link. Every address of the API, with its fields, is listed at{' '}
                            <a href={`${API_BASE}/swagger-ui/`} target="_blank" rel="noreferrer" className="text-primary-600 underline underline-offset-4 [overflow-wrap:anywhere]">
                                {API_BASE}/swagger-ui/
                            </a>. You can try them there.
                        </p>
                    </Section>

                    <Section index={1}>
                        <p>
                            For scripts and the MCP server, use an API key. It can be read-only, and it can expire on a date
                            you choose. Otherwise it lasts until you revoke it. Send it with every request:
                        </p>
                        <CodeBlock code="Authorization: Bearer opn_your_api_key" name="the header with an API key" />
                        <p>
                            Account security and admin actions do not accept a key. They need the token that you get by logging in,
                            sent the same way:
                        </p>
                        <CodeBlock code={LOGIN} name="the login request" />
                    </Section>

                    <Section index={2}>
                        <Call verb="POST" path="/links" />
                        <CodeBlock code={CREATE_REQUEST} name="the example body" />
                        <p>
                            Only <C>original_url</C> is required. A custom alias uses letters, digits, hyphens and underscores,
                            5 to 25 of them unless the server is set differently. Visitors never see the title or the notes,
                            unless you show the link on your bio page: there the title is its name. Times are in RFC 3339.
                        </p>
                        <p>
                            You can also send <C>starts_at</C> (not live before this time), <C>max_clicks</C>,{' '}
                            <C>burn_after_reading</C>, <C>safe_link_interstitial</C>, <C>folder_id</C>, <C>tag_ids</C> and <C>org_id</C>.
                        </p>
                        <h3 className="text-2xl">The answer</h3>
                        <CodeBlock code={CREATE_RESPONSE} name="the example answer" />
                        <p>
                            It also holds <C>title</C>, <C>notes</C>, <C>folder_id</C>, <C>org_id</C>, <C>starts_at</C>, <C>max_clicks</C>,{' '}
                            <C>burn_after_reading</C>, <C>burned_at</C>, <C>safe_link_interstitial</C>, <C>bio_visible</C>, <C>bio_label</C>,{' '}
                            <C>bio_position</C> and <C>is_pinned</C>.
                        </p>
                    </Section>

                    <Section index={3}>
                        <Call verb="GET" path="/links" />
                        <p>
                            The answer is a JSON array: pinned links first, then the newest unless you ask for another order. The <C>X-Total-Count</C> header says how
                            many links match in all, whatever the limit and the offset are. You can add to the address:
                        </p>
                        <Names
                            rows={[
                                ['search', 'words to find in the URL, code, title or notes'],
                                ['folder_id', 'only links in this folder'],
                                ['tag_id', 'only links with this tag'],
                                ['org_id', "a team's links instead of your own, if you are a member"],
                                ['sort', <><C>created_desc</C> (default), <C>created_asc</C>, <C>clicks_desc</C> or <C>clicks_asc</C></>],
                                ['limit', 'number of results (default and maximum: 1000)'],
                                ['offset', 'number of links to skip'],
                                ['bio_visible', <><C>true</C> or <C>false</C>, for links that are or are not on a bio page</>],
                            ]}
                        />
                    </Section>

                    <Section index={4}>
                        <Call verb="PUT" path="/links/{id}" />
                        <p>
                            Send only the fields you want to change. A field you leave out, or send as <C>null</C>, stays as it is.
                            The short code cannot be changed.
                        </p>
                        <CodeBlock code={'{ "remove_expiration": true, "title": "Renamed" }'} name="the example change" />
                        <p>To remove a setting, send one of these as <C>true</C>:</p>
                        <Names
                            rows={[
                                ['remove_password', 'the password'],
                                ['remove_expiration', 'the end date'],
                                ['remove_starts_at', 'the start date'],
                                ['remove_max_clicks', 'the click limit'],
                                ['remove_folder', 'the folder; the link itself stays'],
                                ['remove_bio_position', 'the place on the bio page, even if the same request sets one'],
                            ]}
                        />
                        <p>
                            An empty <C>title</C>, <C>notes</C> or <C>bio_label</C> clears it. A <C>bio_label</C> has at most 80
                            characters, and the bio page shows it instead of the title. Turning <C>bio_visible</C> off also
                            clears <C>bio_position</C>. A bio page shows at most 500 of your own links.
                        </p>
                    </Section>

                    <Section index={5}>
                        <ul className="border-t border-line2">
                            {ENDPOINTS.map(([verb, path, what]) => (
                                <li key={verb + path} className="border-b border-line2 py-3">
                                    <C>{verb} {path}</C>
                                    <span className="block">{what}</span>
                                </li>
                            ))}
                        </ul>
                    </Section>

                    <Section index={6}>
                        <p>
                            You need Docker with Docker Compose. Compose also starts PostgreSQL and Redis. To send mail, for
                            verification, password reset and the contact form, you need a mail server (SMTP).
                        </p>
                        <CodeBlock code={INSTALL} name="the setup commands" />
                        <p>
                            The fourth line opens the settings: fill in your own hosts and secrets before the last one. The{' '}
                            <a href={GITHUB} target="_blank" rel="noreferrer" className="text-primary-600 underline underline-offset-4">GitHub repository</a>{' '}
                            has the complete guide.
                        </p>
                    </Section>

                    <Section index={7}>
                        <p>
                            You must set <C>BASE_URL</C>, <C>FRONTEND_URL</C>, <C>VITE_API_URL</C> and <C>VITE_FRONTEND_URL</C> to your own hosts. Left unset, Compose
                            uses the hosted site's addresses, <C>https://opn.onl</C> and, for the API, <C>https://api.opn.onl</C>. The
                            two <C>VITE_</C> addresses are read when the site image is built, so rebuild after a change with <C>docker compose up -d --build</C>. Compose
                            requires <C>POSTGRES_PASSWORD</C> and <C>JWT_SECRET</C>. It passes <C>POSTGRES_USER</C>, <C>POSTGRES_PASSWORD</C>,{' '}
                            <C>POSTGRES_DB</C>, <C>POSTGRES_HOST</C> (<C>db</C>) and <C>POSTGRES_PORT</C> (<C>5432</C>) to the
                            backend, not <C>DATABASE_URL</C>.
                        </p>
                        {/* On a phone each row is a short block, so the table never needs sideways scrolling. */}
                        <table className="block w-full text-left sm:table">
                            <thead className="sr-only sm:not-sr-only sm:table-header-group">
                                <tr className="border-b-2 border-ink">
                                    <th scope="col" className="py-2 pr-6">Name</th>
                                    <th scope="col" className="py-2 pr-6">What it does</th>
                                    <th scope="col" className="py-2">Default</th>
                                </tr>
                            </thead>
                            <tbody className="block border-t-2 border-ink sm:table-row-group sm:border-t-0">
                                {VARIABLES.map(([name, what, preset]) => (
                                    <tr key={name} className="block border-b border-line2 py-3 align-baseline sm:table-row">
                                        <td className="block sm:table-cell sm:whitespace-nowrap sm:py-3 sm:pr-6"><C>{name}</C></td>
                                        <td className="block leading-snug sm:table-cell sm:py-3 sm:pr-6">{what}</td>
                                        <td className="block leading-snug text-muted sm:table-cell sm:py-3 sm:text-ink">{preset !== 'Required' && <span className="sm:hidden">Default: </span>}{preset}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </Section>

                    <Section index={8}>
                        <dl className="facts">
                            {FEATURES.map(([name, what]) => (
                                <div key={name}><dt>{name}</dt><dd>{what}</dd></div>
                            ))}
                        </dl>
                        <Link to="/features" className="text-link text-primary-600">See every feature</Link>
                    </Section>

                    <Section index={9}>
                        <p>
                            For help with your own server, a connection to another program or an extra feature, write
                            to <a href="mailto:ys@opn.onl" className="text-primary-600 underline underline-offset-4">ys@opn.onl</a>. Report
                            faults on <a href={`${GITHUB}/issues`} target="_blank" rel="noreferrer" className="text-primary-600 underline underline-offset-4">GitHub</a>.
                        </p>
                    </Section>
                </div>
            </div>
        </>
    );
}
