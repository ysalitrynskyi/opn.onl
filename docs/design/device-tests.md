# Redesign: device tests

A resized window is not a device test. Every page and every main job is checked signed out and
signed in, and the result goes into the table below. The phone view of the dashboard, link editing
and analytics is designed first.

## What each page is checked with

- **Widths:** 320, 360, 390, 430, 768, 820, 1024, 1280, 1440, 1920 and 2560 px; phones held
  sideways; a low window (1366 x 650).
- **Engines:** Chromium, Firefox and WebKit.
- **Systems:** iOS and Android simulators: the keyboard over a field, the browser's own bars, paste
  and copy, the share sheet, saving a QR code, passkeys, a short link opened from another app.
- **Input:** finger, mouse, keyboard alone, screen reader on the main jobs.
- **Settings:** 200 % zoom, large system text, dark and light, reduced motion.
- **Conditions:** a slow line and a slow phone; accounts with no, some and thousands of links; very
  long addresses, codes and titles.

The pages strangers see (password, preview, expired, blocked, not found, `/@name`) get the same care
as the home page: a short link is often opened on a phone.

## Results

`passed`, `failed` (with the fault) or `-` for not tested. Results count only for the new pages.

| Job | Chromium, all widths | Firefox | WebKit | iOS simulator | Android simulator | Keyboard | Screen reader |
|---|---|---|---|---|---|---|---|
| Paste an address, sign up, first link | - | - | - | - | - | - | - |
| Find an old link among 500 | - | - | - | - | - | - | - |
| Change a destination | - | - | - | - | - | - | - |
| Make and save a QR code | - | - | - | - | - | - | - |
| Read last week's clicks | - | - | - | - | - | - | - |
| Share a link with a team | - | - | - | - | - | - | - |
| Create an API key | - | - | - | - | - | - | - |
| Build a `/@name` page | - | - | - | - | - | - | - |
| Recover a password | - | - | - | - | - | - | - |
| Sign in with a passkey | - | - | - | - | - | - | - |
| Open a link: password, preview, expired, blocked, not found | - | - | - | - | - | - | - |
| Read the public pages | - | - | - | - | - | - | - |

## Only a real device can show

To be filled in while testing: a five-minute list for a person with a phone in hand.
