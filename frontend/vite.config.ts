import { defineConfig, loadEnv } from 'vite'
import type { ResolvedConfig } from 'vite'
import react from '@vitejs/plugin-react'
import Prerenderer from '@prerenderer/rollup-plugin'
import PuppeteerRenderer from '@prerenderer/renderer-puppeteer'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { normalizeSiteUrl } from './src/utils/siteUrl.ts'
import { appShell } from './src/utils/appShell'
import { buildSitemap, sitemapPages, withSitemapDirective } from './src/utils/sitemap.ts'

// Static routes to prerender (no auth required, mostly static content)
const PRERENDER_ROUTES = [
  '/',
  '/features',
  '/pricing',
  '/about',
  '/privacy',
  '/terms',
  '/contact',
  '/faq',
  '/docs',
  '/developers',
  '/login',
  '/register',
]

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production'

  // The same value, resolved the same way, that SEO.tsx bakes into every
  // canonical URL (process env first, then .env files). The sitemap has to
  // agree with those canonicals, so it is derived here rather than committed.
  const siteUrl = normalizeSiteUrl(loadEnv(mode, process.cwd(), 'VITE_').VITE_FRONTEND_URL)
  let sitemapXml = ''

  // @prerenderer/rollup-plugin treats the root route "/" specially: it deletes
  // the bundle's index.html and re-emits it from the "/" render. In practice
  // that re-emit does not persist — every production build ships a dist/ with
  // NO index.html, all the /subroute pages present. nginx then serves its stock
  // "Welcome to nginx!" page at "/", with a fully green build. This took prod
  // down once. We capture the home render here and re-materialize dist/index.html
  // ourselves in a post writeBundle step below, so the home page (with its SEO
  // prerender) can never silently vanish.
  let homeHtml: string | null = null
  let resolvedOutDir = 'dist'

  return {
    // Dev server: honor an externally assigned port (preview tooling sets
    // PORT); fall back to Vite's default otherwise.
    server: {
      port: Number(process.env.PORT) || 5173,
    },
    plugins: [
      react(),
      // Analytics config is injected at container start (%%GA_ID%% /
      // %%GA_CONSENT_MODE%%, see docker-entrypoint.sh), never at build time —
      // one image has to serve every deployment. A build-time %VITE_GA_ID%
      // transform used to live here and matched nothing.
      // Prerender static pages in production build
      isProduction && Prerenderer({
        routes: PRERENDER_ROUTES,
        renderer: new PuppeteerRenderer({
          // Render routes one at a time so each Puppeteer page gets full CPU and
          // react-helmet-async reliably flushes per-page <title>/meta/JSON-LD
          // into the captured HTML before snapshot.
          maxConcurrentRoutes: 1,
          renderAfterTime: 2000,
          headless: true,
          // The build runs as root inside the Docker builder stage; newer
          // Debian Chromium refuses to start its sandbox there, so launch
          // fails with an empty "Failed to launch the browser process".
          // The container is throwaway and only renders our own pages, so
          // disabling the sandbox (the standard CI/Docker setup) is safe.
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
          ],
        }),
        postProcess(renderedRoute) {
          // Add data attribute to mark prerendered pages
          renderedRoute.html = renderedRoute.html.replace(
            '<div id="root">',
            '<div id="root" data-prerendered="true">'
          )
          // Stash the home render so we can guarantee dist/index.html below,
          // regardless of the plugin dropping the root route's re-emit.
          if (renderedRoute.route === '/' || renderedRoute.route === '') {
            homeHtml = renderedRoute.html
          }
        },
      }),
      // sitemap.xml lists exactly the routes the prerenderer renders, under the
      // configured site URL, and robots.txt points at it. Both used to be
      // static files in public/ for one domain, which made every other domain's
      // canonicals disagree with the sitemap (and failed verify-prerender).
      {
        name: 'generate-sitemap',
        apply: 'build' as const,
        configResolved(cfg: ResolvedConfig) {
          resolvedOutDir = resolve(cfg.root, cfg.build.outDir)
          // Fail on a bad site URL or a route without sitemap hints now, not
          // after the minutes the prerender takes.
          sitemapXml = buildSitemap(siteUrl, sitemapPages(PRERENDER_ROUTES))
        },
        writeBundle() {
          writeFileSync(join(resolvedOutDir, 'sitemap.xml'), sitemapXml)
          // public/robots.txt is already copied into the output by now.
          const robotsPath = join(resolvedOutDir, 'robots.txt')
          const robots = existsSync(robotsPath) ? readFileSync(robotsPath, 'utf8') : ''
          writeFileSync(robotsPath, withSitemapDirective(robots, siteUrl))
        },
      },
      // The print of the headings and the text, asked for with the page instead of
      // after the stylesheet has arrived.
      {
        name: 'preload-font',
        apply: 'build' as const,
        transformIndexHtml: {
          order: 'post' as const,
          handler(_html: string, { bundle }: { bundle?: object }) {
            const font = Object.keys(bundle ?? {}).find((name) => /archivo-latin-wdth-normal-.*\.woff2$/.test(name))
            if (!font) throw new Error('preload-font: the Archivo font is not in the build')
            return [{
              tag: 'link',
              attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${font}`, crossorigin: '' },
              injectTo: 'head' as const,
            }]
          },
        },
      },
      // Safety net: guarantee dist/index.html exists after the prerenderer runs.
      // Runs post-writeBundle (all files already on disk); if the prerenderer
      // dropped the root route's index.html, write the captured home render back.
      // If the home route never prerendered at all, fail loudly rather than ship
      // a build that would serve the stock nginx page at "/".
      isProduction && {
        name: 'ensure-home-index-html',
        apply: 'build' as const,
        configResolved(cfg: ResolvedConfig) {
          resolvedOutDir = resolve(cfg.root, cfg.build.outDir)
        },
        writeBundle: {
          order: 'post' as const,
          handler() {
            const indexPath = join(resolvedOutDir, 'index.html')
            if (homeHtml) writeFileSync(join(resolvedOutDir, 'app.html'), appShell(homeHtml, siteUrl))
            if (existsSync(indexPath)) return
            if (!homeHtml) {
              throw new Error(
                'ensure-home-index-html: dist/index.html is missing and the home ' +
                  'route ("/") produced no prerender output — refusing to ship a build ' +
                  'that would serve the stock nginx page at "/".'
              )
            }
            writeFileSync(indexPath, homeHtml)
            console.log(
              'ensure-home-index-html: prerenderer dropped dist/index.html; ' +
                'restored it from the home render.'
            )
          },
        },
      },
    ].filter(Boolean),
    build: {
      rollupOptions: {
        output: {
          // Vendor chunks - split large libraries. Rolldown turns every group
          // into a chunk that also takes the group's dependencies, and a module
          // goes to the highest-priority group that wants it. Under the old
          // manualChunks function (one priority for all names) recharts got
          // React first: React landed in vendor-charts, so every page,
          // including the prerendered marketing pages, preloaded ~340 KB of
          // charting code. vendor-react now claims React before anything else,
          // and vendor-charts is only reached from the pages that draw charts
          // (Analytics, Admin).
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
                priority: 40,
              },
              {
                name: 'vendor-motion',
                test: /[\\/]node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-icons',
                test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-charts',
                test: /[\\/]node_modules[\\/]recharts[\\/]/,
                priority: 10,
              },
            ],
          },
        },
      },
      // Increase chunk size warning limit (since we're splitting)
      chunkSizeWarningLimit: 500,
    },
  }
})
