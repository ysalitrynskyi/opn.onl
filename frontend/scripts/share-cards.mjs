// Draws the pictures that X, Facebook, Slack and others show for a shared page,
// and the app icons. Run it after a change to the ruler, the logo or a heading:
//
//   node scripts/share-cards.mjs          (PLAYWRIGHT_CHROMIUM=<path> to choose a browser)
//
// The ruler is the site's own component, so the cards cannot drift from the page.

import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = join(import.meta.dirname, '..')
const file = (path) => join(root, path)
const data = (path, type) => `data:${type};base64,${readFileSync(file(path)).toString('base64')}`
const font = (name, path, stretch = '') =>
  `@font-face{font-family:${name};src:url(${data(`node_modules/@fontsource-variable/${path}`, 'font/woff2')});font-weight:100 900;${stretch}}`

const LONG = 'https://mayachen.example/workshops/spring-glazing-weekend?utm_source=newsletter&utm_campaign=spring'

// Name of the picture, its heading (the last part is in the ruler's colour), the
// address on top of the stack.
const CARDS = [
  ['home', 'Make a long address', 'short.', 'opn.onl/spring-glaze'],
  ['features', 'What one link', 'can do.', 'opn.onl/features'],
  ['pricing', 'Every feature costs', 'nothing.', 'opn.onl/pricing'],
  ['developers', 'Links from your', 'own code.', 'opn.onl/developers'],
  ['docs', 'How to use', 'the API.', 'opn.onl/docs'],
  ['faq', 'Questions and', 'answers.', 'opn.onl/faq'],
  ['about', 'Open source,', 'and yours.', 'opn.onl/about'],
]

const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const { default: Ruler } = await vite.ssrLoadModule('/src/components/Ruler.tsx')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined })
const logo = data('public/logo.png', 'image/png')

try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  for (const [name, start, end, short] of CARDS) {
    const ruler = renderToStaticMarkup(createElement(Ruler, { shape: 'wide', address: LONG, short }))
    await page.setContent(`<style>
      ${font('Archivo', 'archivo/files/archivo-latin-wdth-normal.woff2', 'font-stretch:62% 125%')}
      ${font('Mono', 'jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2')}
      body{margin:0;width:1200px;height:630px;background:#2039db;color:#fff;font-family:Archivo;overflow:hidden;position:relative}
      header{position:absolute;left:64px;top:44px;display:flex;align-items:center;gap:16px;font:800 40px/1 Archivo;letter-spacing:-.03em}
      header img{height:44px;filter:brightness(0) invert(1)}
      h1{position:absolute;left:60px;top:120px;margin:0;white-space:nowrap;font:800 92px/1 Archivo;font-stretch:88%;letter-spacing:-.025em}
      h1 b{color:#ffda94;font-weight:inherit}
      svg{position:absolute;left:58px;top:212px;width:1084px}
      .font-mono{font-family:Mono}
    </style><header><img src="${logo}">opn.onl</header><h1>${start} <b>${end}</b></h1>${ruler}`)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: file(`public/share/${name}.png`) })
  }
  // The address links shared before this file existed still point at.
  copyFileSync(file('public/share/home.png'), file('public/og-image.png'))

  // Android cuts a maskable icon to its own shape; only the middle 80% is safe.
  await page.setViewportSize({ width: 512, height: 512 })
  await page.setContent(`<body style="margin:0;background:#2039db;display:grid;place-items:center;height:512px">
    <img src="${logo}" style="width:330px;filter:brightness(0) invert(1)">`)
  await page.screenshot({ path: file('public/icon-maskable-512x512.png') })
} finally {
  await browser.close()
  await vite.close()
}
