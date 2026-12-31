import { Helmet } from 'react-helmet-async';
import { version as APP_VERSION } from '../../package.json';
import { SEO_TAG_ATTRIBUTE } from '../utils/prerenderedHead';
import { normalizeSiteUrl } from '../utils/siteUrl';

interface SEOProps {
  title?: string;
  description?: string;
  /** Which picture in public/share is shown when the page is shared. */
  card?: 'home' | 'features' | 'pricing' | 'developers' | 'docs' | 'faq' | 'about';
  url?: string;
  type?: 'website' | 'article';
  /** App and link pages: `noindex`, and no canonical unless `url` is given. */
  noIndex?: boolean;
  schemaType?: 'WebApplication' | 'FAQPage';
  faqItems?: { question: string; answer: string }[];
}

const BASE_URL = normalizeSiteUrl(import.meta.env.VITE_FRONTEND_URL);
// What the picture shows, for people who cannot see it.
const CARD_ALT = 'A long web address printed on a wooden folding ruler. Folded up, it reads a short opn.onl link.';
const GITHUB_URL = 'https://github.com/ysalitrynskyi/opn.onl';

// Marks every tag below so main.tsx can drop the copies a prerendered page was
// shipped with (see utils/prerenderedHead.ts). Any head tag a prerendered page
// needs belongs here, not in index.html: a static copy stays next to this one.
const HEAD_TAG = { [SEO_TAG_ATTRIBUTE]: '' };

export default function SEO({
  title = 'opn.onl - Open Source URL Shortener',
  description = 'Open-source URL shortener with your own endings, QR codes, click statistics, passwords and end dates. Use it here for free or run it on your own server.',
  card = 'home',
  url,
  type = 'website',
  noIndex = false,
  schemaType = 'WebApplication',
  faqItems,
}: SEOProps) {
  const fullTitle = title === 'opn.onl - Open Source URL Shortener'
    ? title
    : `${title} | opn.onl`;

  // Resolve the canonical URL to an absolute one. Pages may pass a route-relative
  // path (e.g. "/features") or an already-absolute URL; a relative path is joined
  // onto BASE_URL so every indexable page canonicalizes to its own route rather
  // than defaulting to the site root. It must match the page's sitemap.xml entry
  // exactly, so the home page gets the trailing slash. A noindex page without a
  // `url` gets no canonical: pointing it at the home page contradicted the noindex.
  const canonicalUrl = url
    ? /^https?:\/\//.test(url)
      ? url
      : `${BASE_URL}${url.startsWith('/') ? url : `/${url}`}`
    : noIndex
      ? null
      : `${BASE_URL}/`;

  const image = `${BASE_URL}/share/${card}.png`;

  const faqEntities = faqItems?.map(item => ({
    '@type': 'Question',
    name: item.question,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.answer,
    },
  }));

  // Main schema
  const mainSchema = {
    '@context': 'https://schema.org',
    '@type': schemaType,
    name: 'opn.onl',
    description,
    // The application is the whole site; an FAQPage is the page itself.
    url: schemaType === 'FAQPage' && canonicalUrl ? canonicalUrl : `${BASE_URL}/`,
    // On the FAQ page the main schema is the FAQPage itself, so the questions
    // go here rather than into a second FAQPage block.
    ...(schemaType === 'FAQPage' && faqEntities && { mainEntity: faqEntities }),
    ...(schemaType === 'WebApplication' && {
      applicationCategory: 'UtilityApplication',
      operatingSystem: 'Web',
      browserRequirements: 'Requires JavaScript',
      softwareVersion: APP_VERSION,
      author: {
        '@type': 'Person',
        name: 'Yevhen Salitrynskyi',
        url: 'https://github.com/ysalitrynskyi',
      },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
      },
      featureList: [
        'URL shortening with your own endings',
        'Detailed click analytics',
        'Clicks by country',
        'Branded QR codes (SVG export)',
        'One-time burn-after-reading links',
        'Optional safe-link interstitial',
        'Smart conditional routing (device / geo / language)',
        'Opt-in link-in-bio profile page',
        'Password protection',
        'Link expiration',
        'Team collaboration',
        'API access',
        'Bulk link creation',
        'CSV export',
      ],
    }),
  };

  // Organization schema (always included)
  const orgSchema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'opn.onl',
    url: BASE_URL,
    logo: `${BASE_URL}/favicon.png`,
    description: 'Open source URL shortener with analytics',
    sameAs: [
      GITHUB_URL,
    ],
    founder: {
      '@type': 'Person',
      name: 'Yevhen Salitrynskyi',
    },
    foundingDate: '2024',
  };

  // SoftwareSourceCode schema for open source
  const sourceCodeSchema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareSourceCode',
    name: 'opn.onl',
    codeRepository: GITHUB_URL,
    programmingLanguage: ['Rust', 'TypeScript', 'React'],
    license: 'https://www.gnu.org/licenses/agpl-3.0.en.html',
    runtimePlatform: 'Docker',
  };

  return (
    <Helmet>
      {/* Basic Meta Tags */}
      <title {...HEAD_TAG}>{fullTitle}</title>
      <meta {...HEAD_TAG} name="description" content={description} />
      <meta {...HEAD_TAG} name="author" content="Yevhen Salitrynskyi" />
      {noIndex && <meta {...HEAD_TAG} name="robots" content="noindex, nofollow" />}
      
      {/* Open Graph / Facebook */}
      <meta {...HEAD_TAG} property="og:type" content={type} />
      {canonicalUrl && <meta {...HEAD_TAG} property="og:url" content={canonicalUrl} />}
      <meta {...HEAD_TAG} property="og:title" content={fullTitle} />
      <meta {...HEAD_TAG} property="og:description" content={description} />
      <meta {...HEAD_TAG} property="og:image" content={image} />
      <meta {...HEAD_TAG} property="og:image:width" content="1200" />
      <meta {...HEAD_TAG} property="og:image:height" content="630" />
      <meta {...HEAD_TAG} property="og:image:type" content="image/png" />
      <meta {...HEAD_TAG} property="og:image:alt" content={CARD_ALT} />
      <meta {...HEAD_TAG} property="og:site_name" content="opn.onl" />
      <meta {...HEAD_TAG} property="og:locale" content="en_US" />
      
      {/* Twitter */}
      <meta {...HEAD_TAG} name="twitter:card" content="summary_large_image" />
      <meta {...HEAD_TAG} name="twitter:title" content={fullTitle} />
      <meta {...HEAD_TAG} name="twitter:description" content={description} />
      <meta {...HEAD_TAG} name="twitter:image" content={image} />
      <meta {...HEAD_TAG} name="twitter:image:alt" content={CARD_ALT} />
      <meta {...HEAD_TAG} name="twitter:creator" content="@ysalitrynskyi" />
      
      {/* Additional SEO (theme-color is site-wide and lives in index.html) */}
      <meta {...HEAD_TAG} name="application-name" content="opn.onl" />
      <meta {...HEAD_TAG} name="apple-mobile-web-app-title" content="opn.onl" />
      <meta {...HEAD_TAG} name="apple-mobile-web-app-capable" content="yes" />
      <meta {...HEAD_TAG} name="mobile-web-app-capable" content="yes" />
      
      {/* Canonical URL */}
      {canonicalUrl && <link {...HEAD_TAG} rel="canonical" href={canonicalUrl} />}
      
      {/* Schema.org JSON-LD, only where a search engine may use it */}
      {!noIndex && <script type="application/ld+json">{JSON.stringify(mainSchema)}</script>}
      {!noIndex && <script type="application/ld+json">{JSON.stringify(orgSchema)}</script>}
      {!noIndex && <script type="application/ld+json">{JSON.stringify(sourceCodeSchema)}</script>}
    </Helmet>
  );
}

