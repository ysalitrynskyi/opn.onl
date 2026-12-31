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

Last run: December 2026. Only what was really done is filled in; `-` is not tested.

- **Layout** (sideways scroll, control sizes, axe): every page, signed out, with no, some and hundreds
  of links, and as an admin, at the widths above plus 844 x 390. Chromium and WebKit: passed. Controls
  under 44 px that are left: the destination line in a dashboard row (40 px) and checkboxes, whose
  labels are 44 px.
- **Browser tests** (Chromium, real backend): the jobs marked `passed` in the first column.

| Job | Chromium | WebKit | iOS simulator (Safari, iPhone 17) | Keyboard alone (Chromium, WebKit) |
|---|---|---|---|---|
| Paste an address, sign in, first link | passed | passed | passed: the address waits, then one tap | passed |
| Find an old link | passed (`dashboard.spec.ts`, search) | layout only | - | - |
| Change a destination | passed | layout only | dialog and keyboard, also sideways; not saved | dialog opens, holds focus, gives it back |
| Make and save a QR code | made; not saved | layout only | dialog; not saved | - |
| Read the clicks of a period | passed | layout only | passed | - |
| Share a link with a team | team, invitation and roles passed; the link itself was made through the API | layout only | - | - |
| Create an API key | passed | layout only | - | - |
| Build a `/@name` page | layout only | layout only | the public page | - |
| Recover a password | layout only | layout only | - | - |
| Sign in with a passkey | - | - | - | - |
| Open a link: password, preview, expired, blocked, not found | password and expired passed; the others layout only | layout only | - | - |
| Read the public pages | passed | layout only | home | - |

Not tested at all: Firefox, Android, a screen reader, real 200 % zoom, a slow line, a real phone.

### Found only on the phone or by the keyboard, and fixed

- White strips above and below a dark profile page in Safari.
- "Copy the new link" pushed the new link itself out of view.
- With the phone on its side, a dialog's title and buttons left no room for the field.
- `://` was drawn as one joined sign with a gap.
- A checkbox showed no focus in Safari.
- The dashboard and the statistics showed two different numbers for the same 30 days.

## Only a real device can show

Five minutes with a phone in hand:

1. Open the home page over mobile data. Does the ruler appear without a wait, and does it fold smoothly?
2. Copy an address in another app, paste it into the field and press Shorten.
3. Sign in with Face ID or a fingerprint (a passkey).
4. Open a link's menu, then QR code, then Download. Is the picture in the photos or files?
5. Scan that QR code from a second screen. Does it open?
6. Open the menu again, then Share. Does the phone's own share sheet come up?
7. Send a short link to yourself in a messenger. Is the preview picture right, and does the link open?
8. Set the phone's text to the largest size. Can you still read and press everything on the dashboard?
9. Turn on VoiceOver or TalkBack and shorten one address without looking.
