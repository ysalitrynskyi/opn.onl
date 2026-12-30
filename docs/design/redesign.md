# Redesign: record

What was found, what may not change, and what was decided. Add to it as work goes on.

## State

- Chosen: direction A, the folding ruler.
- Done: home, Features, Pricing, About and the dashboard; share pictures; head tags.
- In work: the remaining pages, speed, and the [device tests](device-tests.md).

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

Not measured yet: contrast and roles with axe, the consent bar (it needs a build with an analytics
id), speed, Firefox and WebKit, a screen reader, a real phone, and the other main jobs (change a
destination, QR code, team link, API key, bio page, password recovery, self-hosting from the README).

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
  folds up when the address becomes short. It stands on the home page and on the share pictures,
  nowhere else: used everywhere it would turn into decoration.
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
