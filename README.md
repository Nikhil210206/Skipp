<p align="center">
  <a href="https://skipp.life">
    <img src="docs/readme/hero.webp" width="100%" alt="Skipp, know before you bunk. Skipp the mascot peeks over a giant wordmark beside three phones in the Ticket, black Glass and Zine looks.">
  </a>
</p>

<p align="center">
  <a href="https://skipp.life"><b>skipp.life</b></a>
  &nbsp;&middot;&nbsp; <a href="#what-it-does">What it does</a>
  &nbsp;&middot;&nbsp; <a href="#pick-a-look">Looks</a>
  &nbsp;&middot;&nbsp; <a href="#how-it-works">How it works</a>
  &nbsp;&middot;&nbsp; <a href="#privacy--security">Privacy</a>
</p>

Skipp signs into the SRM portal for you and turns your attendance, marks and timetable into a
fast app that installs to your home screen. It tells you how many classes you can still miss,
shows what a leave will cost before you take it, and plans the grades your CGPA needs.

Not affiliated with SRM. Your password and your data are never stored on a server, ours or
anyone else's.

---

## What it does

- **Can I bunk?** Every subject tells you how many more classes you can skip and stay above
  75%, or how many you need to attend in a row to climb back.
- **Leave planner.** Pick a day or a range and see the hit subject by subject before you take
  it: the margin you'd have left, and how many classes it takes to get back if anything drops
  below the line.
- **Marks and a CGPA planner.** Internals test by test, the grade each subject is on pace for,
  and a planner that either works out your CGPA from the grades you pick or finds the cheapest
  grades that hit the CGPA you want.
- **Timetable by day order**, the way SRM actually runs a term. Add classes the portal doesn't
  list, mark a course optional so it stops counting, and save the whole week as a picture.
- **Calendar** with day orders and holidays from the portal's own planner. Tap a date to see
  its classes, and it tells you how long each break really is (yes, it spots the long weekends).
- **What changed.** Open the app after the portal moves and a pop-up rolls each number from
  what it was to what it is: a new mark, a margin that grew, a subject that slipped.
- **Installs like an app** on iOS and Android, full screen, no browser bar, with a nudge when
  class is close.
- **A real desktop layout** past 1024px, with a sidebar, not a phone screen stretched wide.
- **23 looks** to wear it in. See below.

---

## Pick a look

Themes in Skipp aren't recolours. Eight **full looks** change how the app is built (shapes,
type, materials, sometimes the whole layout of a screen) and fifteen **skins** recolour the
default. Here are three of them.

### Glass

<img src="docs/readme/glass.webp" width="100%" alt="The Glass look in black: Home with the figure in a glowing pebble under a real glass lens, Attendance with a dot matrix figure and a glass sphere, and the Calendar.">

Real glass over your figure, drawn live in WebGL, bending the numbers under it. Black, with a
dot matrix figure and one warm light for the glass to catch. Every control is frosted glass,
and the lens can be picked up and moved off whatever it's covering. There's a soft fog mood
for the daytime too.

### Ticket

<img src="docs/readme/ticket.webp" width="100%" alt="The Ticket look: Home as today's pass with a stub, Attendance as a term pass, and the calendar with today circled in pen.">

Your term as a pass. Today's class is a ticket with a stub, your margin is a bunk pass you can
spend, and today is circled in pen on the calendar.

### Zine

<img src="docs/readme/zine.webp" width="100%" alt="The Zine look on pink stock in blue ink: Home as a zine cover with a set of keys and a countdown, Attendance with barbed wire and a box of safety matches, and the month with today circled.">

Printed in two inks. Blue prints everything and red prints only trouble, so a subject that is
short is the one thing on the page in red. The countdown is inked, attendance is a strand of
barbed wire with its barb at 75%, and the classes you can still skip are a box of matches. It
has a night stock too, cream on blueprint blue.

Glass, Ticket and Zine (with Register) recompose Home and Attendance instead of just
restyling them.

### And the other twenty

<img src="docs/readme/palette.webp" width="100%" alt="All 23 looks: eight full looks (Glass, Zine, Ticket, Brutal, Terminal, Register, Clay, Stone) and fifteen colour skins.">

<sub>Screenshots use sample data, not a real student's.</sub>

---

## How it works

```mermaid
sequenceDiagram
    participant P as Your phone (Skipp)
    participant B as Skipp backend
    participant S as SRM portal
    P->>B: Net ID + password, one HTTPS request
    B->>S: signs in and fetches your pages
    S-->>B: attendance, marks, timetable (HTML)
    B-->>P: clean JSON, password forgotten
    Note over P: cached, encrypted, on your device
```

The portal has no API and blocks cross-origin requests, so the sign-in and the scrape have to
run on a server. The Python backend does exactly that and nothing else: it signs in, parses
the portal's pages into JSON, and forgets your password the moment the request ends. React
owns all of the UI. Most students sign in through SRM academia; first years can use the
Student Portal instead.

One sign-in covers the whole session. Attendance, marks and the timetable come back together
and are cached, encrypted, on your device, so reopening the app or switching tabs never signs
in again. SRM's portal throws a CAPTCHA after rapid logins and enforces a hard daily sign-in
cap per account, and Skipp is built to stay well under both.

---

## Privacy & security

Skipp handles other students' SRM passwords, so this section is not boilerplate.

- **Nothing is stored on a server.** The backend holds a password in memory for one request
  and never writes it, or anything scraped with it, to a database or a log.
- **Credentials are encrypted on your device** with a non-exportable AES-GCM key
  (`extractable: false`): the key can never be read back out, not even by Skipp. Clearing your
  browser data wipes it, a hard kill switch.
- **All traffic is HTTPS.**
- **There is no push server, on purpose.** Waking a closed phone would mean keeping a database
  of who has class when, and announcing attendance the instant it changes would mean a server
  holding everyone's password and signing in dozens of times a day per student, against the
  portal's own daily cap. That doesn't trade privacy for a feature, it locks students out of
  their own portal. So notifications are raised by the app itself, when you open it.
- Only ever use it with your own credentials.

---

## Tech stack

| Layer | Tech |
| --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS v4, tokens in `globals.css`, one block per theme |
| Motion | GSAP, one motion layer (`lib/motion.ts`), reduced motion handled in one place; Lenis on the way in |
| Glass | A WebGL fragment shader over a texture painted from the page, with a still fallback |
| PWA | Hand-written `public/sw.js` (network first) and local notifications |
| Backend | Python, FastAPI |
| Scraping | httpx, BeautifulSoup4 |
| On-device crypto | Web Crypto API (AES-GCM), IndexedDB |
| Analytics | Vercel Web Analytics and Speed Insights (cookieless, no personal data) |

---

## Legal

Not affiliated with, endorsed by, or connected to SRM Institute of Science and Technology.
Skipp only ever reads a student's own data with their own credentials, stores nothing
server-side, and goes easy on the portal: it caches aggressively and rate-limits itself.

---

<p align="center">
  <img src="docs/readme/footer.webp" width="100%" alt="Built by a student, for students. Skipp the mascot winks over a giant wordmark.">
</p>

<p align="center">
  Crafted by <a href="https://www.linkedin.com/in/nikhilb21/">Nikhil Balamurugan</a>.
</p>
