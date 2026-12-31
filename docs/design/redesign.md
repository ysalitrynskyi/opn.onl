# Redesign: record

What was found, what may not change, and what was decided. Add to it as work goes on.

## State

- Chosen: direction A, the folding ruler.
- Done: every page, the admin panel, share pictures, head tags, and the fixes from an outside review.
- Open: what the [device tests](device-tests.md) mark `-`.

## Measured before (1.9.0, sample data)

| What | Before |
|---|---|
| Font files loaded | 0 |
| Height of the home page at 390 px | 6,407 px |
| Height of Features / Docs at 390 px | 7,617 / 10,156 px |
| Dashboard at 390 px: where the first link starts | 1,071 px down |
| Dashboard at 390 px: controls smaller than 44 px | 214 of 215 |
| Search and sorting in the dashboard's address | no (folder, tag and team are) |
| Analytics at 390 px | up to 6 px of sideways scrolling with a longer code |
| First link from nothing | 5 steps to the dashboard, then verification |

Never measured: the consent bar (it needs a build with an analytics id).

## May not change

- Page addresses, titles, descriptions and structured data that search engines know, unless a change
  is listed here with its reason. Prerendering and the sitemap keep working.
- The API, link behaviour and the privacy promises.
- The logo.

## Rules for the new look

- One set of colours, type and parts for the public pages and the app. Every colour has a job, and
  status is never told by colour alone.
- One strong picture that belongs to a link shortener. Everything around it is quiet.
- No small capitals or pills above headings, rows of equal icon cards, drawn fake screens, glows,
  glass, dot grids or pale gradients.
- Plain, short words. No invented numbers, no faults of other products.
- Movement explains something, stops for `prefers-reduced-motion` and never delays reading or a click.
- A page is finished when it has passed the [device tests](device-tests.md), not when it fits a
  narrow window.

## The look

- **The ruler** is the one strong picture. The visitor's own address is printed on its slats and it
  folds up when the address becomes short, with the number of characters before and after. It stands
  on the home page, on the share pictures and on the page for a wrong address, nowhere else: used everywhere it would turn into decoration.
- **Colors.** Cobalt is the ground of the header and of the opening of a public page, and the color of
  links and of what is active. Sand is the action on cobalt and the wood of the ruler. Ink is text,
  the action on white and the footer. Red and green only accompany a word.
- **Type.** Archivo for everything: narrow and heavy for headings, regular for text. Text is 17 px or
  larger, small print 15 px.
- **Parts** (`src/index.css`, `src/components`): `PageHead`, `.page-frame`, `.section-title`,
  `.button-main`, `.text-link`, `.facts` (a name and what it means, with a thin line between).
  Nothing floats on a shadow except an open menu or dialog.
- **Navigation** is in the header itself, also when signed in. There is no account menu: it hid four
  addresses behind an icon.

- **Focus** is an outline with a gap, cobalt on white and sand on dark. Not a shadow: Safari draws none
  on a checkbox, and Windows high contrast removes shadows.
- **Profile pages** (`/@name`) belong to their owner: no header or footer of the site.
- **The stand-in font.** Until Archivo has loaded, a system font scaled to its measurements is drawn, so
  nothing moves when it arrives. Its numbers (`src/index.css`) belong to Archivo: measure again with another font.
- **Low screens** (under 480 px: a phone on its side, 400 % zoom) scroll a dialog as a whole.

## What behaves differently

For the release notes.

| Change | Reason |
|---|---|
| `GET /links/{id}/stats` and `GET /analytics/dashboard` count whole UTC days, today included. 30 days are 30 entries, not 31 | The window began at the hour of the request, so the first day was cut and the dashboard and statistics showed two numbers for one period |
| `GET /links/{id}/stats` adds `previous_clicks`, and answers 500 when the clicks cannot be read | The page asked twice for one comparison, and a failed read looked like a link nobody opens |
| `GET /links` takes `sort`; `GET /links/sparklines` adds `last_30_days` and `previous_30_days` | Sorting by clicks covered only the links already loaded |
| `GET /admin/stats` answers 500 when the database fails | It answered zeros |
| The admin filter for suspicious links follows the same rules as the label on a row: reserved hosts, encoded dots, and only the end of an address counts as a file type | The count and the labels disagreed |
| The privacy policy says that an address pasted before signing up waits in the browser for a day | It used to be gone with the tab |

A period that ends today is compared with a full one before it, so the pages call a gap that one usual
day would close "about as many".

No database migration.

## Head tags and share pictures: what changed and why

Titles and page addresses are the same as before.

| Change | Reason |
|---|---|
| Descriptions of home, Features, Pricing, About and Developers are shorter | Search results cut them off, and they promised things the pages no longer say |
| Each public page has its own share picture (`public/share`, drawn by `scripts/share-cards.mjs`) | All pages shared one picture, and it showed a logo that is not ours |
| App pages, profiles, password prompts and unknown addresses are served `app.html` | They were served the home page's title, canonical address and picture |
| Structured data only on pages that search engines may index | It described the home page everywhere |
| `keywords`, `generator`, `twitter:url` and two `dns-prefetch` lines are gone | Nobody reads the first three; the others opened connections the page does not use |
| `theme-color`, the manifest colors and the maskable icon | They were the old colors, and Android cut the edge off the logo |

## Directions drawn

| | Idea | Dashboard |
|---|---|---|
| A | A long address is printed on a folding ruler that folds up to pocket size | Each link's clicks are a ruler on one shared scale, with a mark for the period before |
| B | A link is a door: open, locked, not open yet, bricked up | A small door shows each link's state |
| C | The logo's chain link as an open carabiner that holds every link as a tag | A list of tags beside the details of the chosen link |

## Known faults for later

- A profile page (`/@name`) has the general share picture. Its own needs the backend to write the
  head tags, because the programs that fetch share pictures run no JavaScript.
- Home and Developers show the hosted API address on every instance.
