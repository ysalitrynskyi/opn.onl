import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import PageHead from '../components/PageHead';
import SEO from '../components/SEO';

const API_BASE = 'https://l.opn.onl';
// Where the API says a short link lives: short_url is built from the frontend
// origin, api_url from the API origin. Both redirect.
const SHORT_BASE = 'https://opn.onl';
const MCP_REPO = 'https://github.com/ysalitrynskyi/opn-mcp';
const REGISTRY_URL = 'https://registry.modelcontextprotocol.io';
const SWAGGER_URL = `${API_BASE}/swagger-ui`;
const OPENAPI_URL = `${API_BASE}/api-docs/openapi.json`;

const SECTIONS = [
    ['api', 'Start with the API'],
    ['mcp', 'Use an AI assistant'],
    ['endpoints', 'The main addresses'],
    ['self-host', 'On your own server'],
];

const ENDPOINTS = [
    ['POST', '/links', 'Make a short link, with its own ending, a password, an end date or a click limit if you want them.'],
    ['GET', '/links', 'List your links with their click counts, up to 1,000 at a time. Page with limit and offset; X-Total-Count is the total.'],
    ['GET', '/links/:id', 'Fetch one link: the same object the list returns.'],
    ['PUT', '/links/:id', 'Change the destination, password, dates or click limit. The short code cannot be changed.'],
    ['DELETE', '/links/:id', 'Delete a link. It stops redirecting.'],
    ['PUT', '/links/:id/rules', 'Send visitors to different pages by device, system, country or language.'],
    ['GET', '/links/:id/stats', 'Read the clicks by day, place, device and referring site.'],
    ['GET', '/links/:id/qr', 'Get the QR code as PNG or SVG, in your colour, with or without the opn.onl logo.'],
    ['POST', '/links/health-check', 'Check that a destination answers before you share it.'],
];

const QUICKSTART = `export OPN_API_KEY="opn_your_api_key"

curl -X POST ${API_BASE}/links \\
  -H "Authorization: Bearer $OPN_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
        "original_url": "https://en.wikipedia.org/wiki/URL_shortening",
        "custom_alias": "launch"
      }'

# The answer: { "short_url": "${SHORT_BASE}/launch", "code": "launch", ... }`;

const MCP_CONFIG = `{
  "mcpServers": {
    "opn": {
      "command": "npx",
      "args": ["-y", "opn-mcp"],
      "env": {
        "OPN_API_KEY": "opn_your_api_key"
      }
    }
  }
}`;

function C({ children }: { children: ReactNode }) {
    return <code className="font-mono text-[0.95em] font-semibold [overflow-wrap:anywhere]">{children}</code>;
}

function Out({ href, children }: { href: string; children: ReactNode }) {
    return <a href={href} target="_blank" rel="noreferrer" className="text-link underline text-primary-600">{children}</a>;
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

export default function Developers() {
    return (
        <>
            <SEO
                title="Developers — REST API & MCP server"
                description="Create and manage short links from your own code with a REST API, or from an AI assistant with the MCP server. Works with opn.onl and your own server."
                url="/developers"
                card="developers"
            />
            <PageHead title="Links from your own code" action={<Link to="/settings" className="button-main">Create an API key</Link>}>
                Make, change and count short links through the API, or let an AI assistant do it through the MCP server.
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
                        <ol className="list-decimal space-y-3 pl-6">
                            <li>
                                Open <Link to="/settings" className="text-primary-600 underline underline-offset-4">Settings</Link>, then API keys,
                                and create a key. It starts with <C>opn_</C> and is shown once. Choose full access or read-only.
                                It works until you revoke it or it expires.
                            </li>
                            <li>
                                Send it with every request, as below. A key reaches links, folders, tags, teams and statistics.
                                Account security and admin actions need you to be signed in instead.
                            </li>
                        </ol>
                        <CodeBlock code={QUICKSTART} name="the first request" />
                        <p>
                            <C>launch</C> is only an example. Choose your own ending, because each one can be used once, or leave{' '}
                            <C>custom_alias</C> out and the server makes one.
                        </p>
                        <p className="flex flex-wrap gap-x-7">
                            <Out href={SWAGGER_URL}>Try every address</Out>
                            <Out href={OPENAPI_URL}>OpenAPI file</Out>
                        </p>
                    </Section>

                    <Section index={1}>
                        <p>
                            The MCP server <C>opn-mcp</C> lets an assistant such as Claude Desktop or Cursor work with your links. Add this to
                            the assistant's settings file, which is <C>claude_desktop_config.json</C> in Claude Desktop. You need Node.js, and{' '}
                            <C>npx</C> then fetches the server by itself.
                        </p>
                        <CodeBlock code={MCP_CONFIG} name="the MCP settings" />
                        <p>
                            Then ask for what you want: “Shorten this and show me the clicks.” It can make, change and delete links,
                            read statistics, get QR codes, and sort links into folders and tags. With a read-only key it can only read.
                        </p>
                        <p className="flex flex-wrap gap-x-7">
                            <Out href={MCP_REPO}>Source code</Out>
                            <Out href="https://www.npmjs.com/package/opn-mcp">npm package</Out>
                            <Out href={REGISTRY_URL}>MCP registry</Out>
                        </p>
                    </Section>

                    <Section index={2}>
                        <ul className="border-t-2 border-ink">
                            {ENDPOINTS.map(([verb, path, what]) => (
                                <li key={verb + path} className="border-b border-line2 py-4">
                                    <C>{verb} {path}</C>
                                    <p className="leading-snug">{what}</p>
                                </li>
                            ))}
                        </ul>
                        <p>The fields of the most used ones are explained in the <Link to="/docs" className="text-primary-600 underline underline-offset-4">documentation</Link>.</p>
                    </Section>

                    <Section index={3}>
                        <p>
                            The API is the same on your own server. Use your own host in place of <C>{API_BASE}</C>. For the MCP server,
                            add this line under <C>env</C>:
                        </p>
                        <CodeBlock code={'"OPN_BASE_URL": "https://links.yourdomain.com"'} name="the line for your own server" />
                        <p className="flex flex-wrap gap-x-7">
                            <Link to="/docs" className="text-link underline text-primary-600">How to run it yourself</Link>
                            <Out href="https://github.com/ysalitrynskyi/opn.onl">Source code of opn.onl</Out>
                        </p>
                    </Section>
                </div>
            </div>
        </>
    );
}
