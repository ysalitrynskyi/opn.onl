# Redesign: record

What was found, what may not change, and what was decided. Add to it as work goes on.

## State

- Done: the site's own fonts load again; claims the code contradicts are corrected; a pasted address
  survives sign-up in a new tab.
- Open: the visual direction. Three are drawn and none is chosen.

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

## Directions drawn

| | Idea | Dashboard |
|---|---|---|
| A | A long address is printed on a folding ruler that folds up to pocket size | Each link's clicks are a ruler on one shared scale, with a mark for the period before |
| B | A link is a door: open, locked, not open yet, bricked up | A small door shows each link's state |
| C | The logo's chain link as an open carabiner that holds every link as a tag | A list of tags beside the details of the chosen link |

## Known faults for later

- Features and About still list the faults of other shorteners.
- Pricing shows "Free" and "Pro" at the same price of $0.
- Home and Developers show the hosted API address on every instance.
