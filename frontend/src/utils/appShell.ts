import { SEO_TAG_ATTRIBUTE } from './prerenderedHead';

/**
 * The page nginx serves for every address that has no prerendered page of its
 * own: the dashboard, a profile, a password prompt, a wrong address. It is the
 * prerendered home page without anything that says "home page", so a person on a
 * slow line does not see the home page first, and a crawler or a link preview,
 * which runs no script, is not told that the address is the home page.
 */
export function appShell(homeHtml: string, siteUrl: string): string {
    const end = homeHtml.indexOf('</head>');
    const start = homeHtml.indexOf('<div id="root"');
    const script = homeHtml.slice(start).match(/<script\b[^>]*\btype="module"[^>]*>\s*<\/script>/g) ?? [];
    if (end < 0 || start < end) throw new Error('appShell: the home page has no head or no root element');
    const head = homeHtml
        .slice(0, end)
        .replace(/<title\b[^>]*>[\s\S]*?<\/title>/g, '')
        .replace(new RegExp(`<(?:meta|link)\\b[^>]*\\b${SEO_TAG_ATTRIBUTE}\\b[^>]*>`, 'g'), '')
        .replace(/<script\b[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/g, '');
    const mark = `${SEO_TAG_ATTRIBUTE}=""`;
    return `${head}<title ${mark}>opn.onl</title>
<meta ${mark} name="robots" content="noindex, nofollow">
<meta ${mark} property="og:title" content="opn.onl">
<meta ${mark} property="og:image" content="${siteUrl}/share/home.png">
<meta ${mark} name="twitter:card" content="summary_large_image">
</head>
<body>
<div id="root"></div>
${script.join('\n')}
</body>
</html>
`;
}
