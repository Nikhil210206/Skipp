# CLAUDE.md: Skipp (SRM attendance / marks / timetable PWA)

> **Skipp**, know before you bunk. Your attendance, marks & timetable, minus the portal.

> This file tells Claude Code what we are building and how. Read it fully before writing code.
> Keep it updated as decisions change.

---

## 0. What we're building (one line)

**Skipp** is a fast, beautiful, installable **PWA** that logs into the SRM academia portal on the
student's behalf, scrapes their **attendance, marks, and timetable**, and shows it in a
clean mobile-first UI with smooth animations, plus a "how many classes can I bunk"
predictor and a full leave planner. (A "what do I need in finals" marks calculator was built
and then **removed on request** in 2026-07-25. Do not rebuild it unless asked.)

Think: a nicer, faster replacement for the official portal that installs to the home
screen like a native app.

---

## 1. Product goals & priorities

Priority order (build in this order, ship early):

1. **Login + fetch attendance**, the core loop. If this works and looks good, we ship.
2. **Attendance predictor**, "you can skip N more classes and stay above 75%."
3. **Marks page**, internal marks per subject.
4. **Timetable**, today's classes + weekly view.
5. **Marks target calculator**, "you need X in the final to hit grade Y."
6. **PWA polish**, installable, offline cache, push notifications.

Non-goals (for v1): social features, accounts on our own server, storing anyone's data
server-side. Keep it stateless.

Success metric: a friend can install it, log in, and see their real attendance in under
10 seconds, on a phone, and it looks better than the official portal.

---

## 2. Tech stack (decided)

| Layer      | Tech                                                        | Why |
| ---------- | ---------------------------------------------------------- | --- |
| Frontend   | **Next.js 16 (App Router) + React 19 + TypeScript**        | shipped newer than the 14 planned here |
| Styling    | **Tailwind CSS v4** (`@theme` in `globals.css`, no config file) | quick, consistent UI |
| Animation  | **GSAP** (`lib/motion.ts` only)                             | one motion layer, reduced-motion handled in one place |
| PWA        | **hand-written `public/sw.js`** (network-first)             | next-pwa was dropped, this avoids a Next 16 compat gamble |
| Backend    | **Python + FastAPI**                                       | the scraper, CANNOT run in the browser |
| Scraping   | **httpx + BeautifulSoup4**                                 | log in, fetch HTML, parse |
| Local crypto | **Web Crypto API (AES-GCM) + IndexedDB**                 | encrypt credentials on-device |
| Hosting    | Frontend: Vercel or Cloudflare Pages. Backend: Render / Railway / Fly.io | free tiers to start |

**Why a separate Python backend?** The portal has no API. Scraping must run server-side:
browsers block cross-origin requests (CORS), and doing the login in the browser would
expose everything. React handles 100% of the UI; Python handles login + parsing only.

---

## 3. Architecture

```
[ User's phone ]
      │  (student enters SRM id + password)
      ▼
[ Next.js PWA frontend ]  ── encrypts creds on-device (AES-GCM), stores ciphertext locally
      │  POST /api/login  { username, password }   (over HTTPS, not stored server-side)
      ▼
[ FastAPI backend ]  ── logs into academia.srmist.edu.in, scrapes HTML, parses to JSON
      │
      ▼
[ SRM academia portal ]  ── the source of truth
```

Data flow, plain English:
1. User types SRM credentials into the PWA.
2. Frontend sends them to our FastAPI backend over HTTPS **for that request only**.
3. Backend logs into the portal, downloads the attendance/marks/timetable HTML.
4. Backend parses HTML → clean JSON → returns it.
5. Frontend renders it and caches it locally (IndexedDB) for offline + speed.
6. We store **nothing** server-side. Credentials live only encrypted on the user's device.

### Security rules (NON-NEGOTIABLE: we handle other students' passwords)
- **Never** write credentials or scraped data to a database or log file on the server.
- Backend holds the password only in memory for the duration of one request.
- Store credentials on the client encrypted with a **non-exportable** AES-GCM key
  (`crypto.subtle.generateKey(..., extractable: false)`), key in IndexedDB, ciphertext in
  localStorage. Clearing browser data wipes everything (kill switch).
- All traffic HTTPS only.
- Put a clear disclaimer in the UI: "Not affiliated with SRM. Your data is never stored on
  our servers. Use at your own risk."
- (v2, if it gets popular) add a Cloudflare Worker in front that HMAC-signs requests so the
  backend only accepts traffic from our frontend. Skip for v1.

---

## 4. Repository structure

```
skipp/
├── docs/CLAUDE.md            # this file (root CLAUDE.md imports it)
├── frontend/                 # Next.js app
│   ├── src/
│   │   ├── app/              # App Router pages
│   │   │   ├── page.tsx          # login screen
│   │   │   ├── dashboard/page.tsx
│   │   │   ├── attendance/page.tsx
│   │   │   ├── marks/page.tsx
│   │   │   └── timetable/page.tsx
│   │   ├── components/       # UI components (cards, nav, charts, animated wrappers)
│   │   ├── context/          # auth/session + theme context
│   │   ├── hooks/            # useAttendance, useMarks, useTimetable, useAuth
│   │   ├── lib/              # api client, crypto (encrypt/decrypt), local cache
│   │   └── types/            # shared TS types (mirror backend JSON shapes)
│   ├── public/              # icons, manifest, pwa assets
│   ├── next.config.ts       # next-pwa config here
│   └── tailwind.config.ts
└── backend/                  # FastAPI scraper
    ├── main.py               # app + routes: /login, /attendance, /marks, /timetable
    ├── core/
    │   ├── session.py        # login flow, cookie/session handling
    │   └── client.py         # httpx client wrapper for the portal
    ├── services/
    │   ├── attendance.py     # parse attendance HTML → JSON
    │   ├── marks.py          # parse marks HTML → JSON
    │   └── timetable.py      # parse timetable HTML → JSON
    ├── models/               # pydantic response schemas
    └── requirements.txt
```

---

## 5. Data models (target JSON shapes)

Backend returns these; frontend `types/` mirrors them. **These were the initial sketch. The
shipped shapes are richer** (subjects carry `isSafe` / `canSkip` / `mustAttend`; the timetable
carries `dayOrders` and a 180-day `calendar`). The source of truth is
`frontend/src/types/index.ts` alongside `backend/models/`, so read those, not this sketch.

```ts
// Attendance
type Subject = {
  code: string;          // e.g. "21CSC201J"
  title: string;         // "Data Structures"
  category: string;      // "Theory" | "Practical"
  conducted: number;     // total classes held
  attended: number;      // classes attended
  percentage: number;    // attended / conducted * 100
};

type Attendance = {
  subjects: Subject[];
  overallPercentage: number;
  lastUpdated: string;   // ISO timestamp
};

// Marks
type MarkComponent = { name: string; scored: number; max: number };
type SubjectMarks = { code: string; title: string; components: MarkComponent[]; total: number };
type Marks = { subjects: SubjectMarks[] };

// Timetable
type ClassSlot = { day: string; start: string; end: string; code: string; title: string; room?: string };
type Timetable = { slots: ClassSlot[] };
```

---

## 6. Key feature logic

### Attendance predictor ("can I bunk?")
For a target T (default 75%): given `attended (a)` and `conducted (c)`:
- **Classes you can still skip** and stay ≥ T: largest `x` where `a / (c + x) ≥ T/100`
  → `x = floor(a / (T/100) - c)` (clamp at 0).
- **Classes you must attend** if already below T: smallest `y` where `(a + y) / (c + y) ≥ T/100`
  → `y = ceil((T/100 * c - a) / (1 - T/100))`.
- Show per subject and overall. Color-code: green (safe), amber (tight), red (below).

### Marks target calculator (BUILT, THEN REMOVED)
Was `components/MarksCalculator.tsx`. Removed on request 2026-07-25; the marks page now shows a
total scored/max summary instead. Kept here only so nobody rebuilds it by accident. (The CGPA
planner of 2026-11-19, §11, is a different thing: it was asked for, and it plans grades across
the term rather than asking for typed-in marks.)

### Leave planner (what replaced it, see §11)
`lib/leavePredictor.ts` projects attendance across the dates a student plans to take off. Each
selected date adds its day order's class periods as conducted-but-missed (conducted +1, attended
unchanged). Key subtlety: a course has separate Theory and Practical attendance rows sharing one
code, so projections are keyed by **code + lab-ness** (`::th` / `::lab`).

---

## 7. Build roadmap (phased, do phases in order)

> **All phases below are DONE** (verified live, 2026-07-25). Kept for context. For current
> status and what is left, see PLAN.md and §11's NEXT STEP.

### Phase 0: Setup
- [ ] `npx create-next-app@latest frontend` (TypeScript, Tailwind, App Router).
- [ ] Add Framer Motion + `@ducanh2912/next-pwa`.
- [ ] Scaffold `backend/` FastAPI app with a `/health` route. Confirm both run locally.

### Phase 1: Scraper spike (do this FIRST, it's the riskiest part)
- [ ] Manually inspect the login flow at `academia.srmist.edu.in` (it's Zoho-based, 
      expect a token/CSRF step, form POST, session cookies). Use browser DevTools →
      Network tab while logging in to capture the exact requests.
- [ ] In `backend/core/session.py`, reproduce login with httpx and get an authenticated
      session.
- [ ] Fetch the attendance page HTML and print it. Confirm we can reach the data.
- **If this phase fails or the portal is too locked down, fall back to manual entry mode.**

### Phase 2: Parse + serve attendance
- [ ] `services/attendance.py`: BeautifulSoup parse → `Attendance` JSON.
- [ ] `POST /attendance` route: takes creds, returns JSON.
- [ ] Frontend login screen → calls backend → shows attendance in cards.

### Phase 3: UI polish + predictor
- [ ] Attendance cards with progress rings, Framer Motion enter animations.
- [ ] Bunk predictor per subject + overall.
- [ ] On-device credential encryption so users don't retype the password each visit.

### Phase 4: Marks + timetable
- [ ] Add marks parser + page. Add timetable parser + "today" view.
- [ ] Marks target calculator.

### Phase 5: PWA + ship
- [ ] Web app manifest, icons, `next-pwa` offline caching of last-fetched data.
- [ ] "Add to Home Screen" prompt/instructions.
- [ ] Deploy backend (Render) + frontend (Vercel). Test on real phones.

---

## 7.5 Branding: Skipp

**Name:** Skipp · **Tagline:** "know before you bunk."
**Domain/handles to grab:** `getskipp.com` / `skipp.app`, Instagram `@getskipp`.

**Colors (SHIPPED, after the 2026-07-26 redesign).** Tokens live in
`frontend/src/app/globals.css` under `@theme`. Surfaces are an ink ramp, text has
exactly three levels, and the accent is used for **one action per screen**.

| Token | Dark | Light | Use |
| ----- | ---- | ----- | --- |
| `ink-0` | `#000000` | `#fefbf5` | page |
| `ink-1` | `#0a0a0a` | `#f5f0e7` | cards |
| `ink-2` | `#141414` | `#efe9dd` | inputs, secondary buttons |
| `ink-3` | `#1e1e1e` | `#e6dfcf` | pressed / selected fills |
| `line` / `line-soft` | `#262626` / `#181818` | `#e2dbcc` / `#efebe1` | hairlines |
| `text-1/2/3` | `#f5f5f5` / `#a1a1a1` / `#6f6f6f` | `#14110a` / `#5e594e` / `#857f72` | heading / body / meta |
| `accent` | `#f2661c` | `#c04a07` | the one action |
| `safe` `watch` `risk` | `#4fa97b` `#cf9b34` `#e2584f` | `#1c7150` `#7d5a0d` `#b8352d` | states only |

**The colour rule: colour marks trouble, not health.** A safe subject gets a
neutral grey meter and the word "Safe"; only borderline and at-risk subjects get
colour. A screen full of healthy subjects is quiet, so the one problem is
impossible to miss. Never colour something just because you can.

Orange accent is warm and student-y, and stands apart from SRM's official blue. Use one bold
accent, lots of near-black space, generous rounding (`rounded-2xl`), soft shadows.

**Logo direction:** wordmark **skipp** in lowercase, tight/bold geometric sans (e.g. Inter
or Satoshi, heavy weight). App icon: single **"S"** on the orange accent. Flat, one accent
colour, no gradients on the icon.

**Voice:** short, lowercase, a little cheeky (like ratio'd), but never at the cost of
clarity on attendance/marks numbers. **No emoji and no dashes in UI copy** (see §8).

---

## 8. Coding conventions
- TypeScript strict mode on. No `any` unless unavoidable.
- Components small and single-purpose; animations via a shared `<Motion>` wrapper.
- Mobile-first Tailwind. Design for a 390px-wide phone first, then scale up.
- Keep all portal-parsing logic in `backend/services/`, never in the frontend.
- Backend: pydantic models for every response. Handle "session expired" and "wrong
  password" as clean typed errors, not 500s.
- Never commit `.env`. Secrets via environment variables only.
- **Two layers of primitives.** `components/ui/editorial.tsx` is for content:
  `Rule` (full-bleed hairline), `SectionHead`, `IndexRow`, `Feature` (the single
  solid block on a screen), `Amount`, `Marginalia`, `StickyAction`. Content is set
  as a page, not stacked in boxes. `components/ui/index.tsx` is for controls.
- **One focal point per screen, one accent per screen.** `Feature` appears at most
  once and defaults to paper (white on black) because **the accent is reserved for
  actions**. If a screen has a primary button, nothing else may be orange.
- **Every screen must have its own rhythm.** Home is a front page, Attendance is a
  figure plus a table, Marks is a contents page with dot leaders, Schedule is a
  time axis with numeral day-order tabs, Calendar is a full-bleed grid, Profile is
  a plain document. If two screens start to look alike, that is the bug.
- **Build screens from `components/ui/`, never from raw Tailwind.** The control primitives
  (`Card`, `Divider`, `Button`, `IconButton`, `Segmented`, `Chip`, `Meter`, `Label`,
  `Skeleton`, `StateView`, and `Sheet`/`Panel` in `ui/Overlay.tsx`) are the design
  system. If a screen needs a new look, change the primitive, not the screen.
- **Type comes from the scale**: `text-display` (the one figure per screen),
  `text-hero`, `text-title`, `text-headline`, `text-body`, `text-callout`,
  `text-label` (the only uppercase). Never set an arbitrary `text-[13px]`.
- **Every number carries `.tnum`** (tabular figures), so counters and percentages
  do not jitter as they animate.
- Touch targets are 44px minimum. Respect safe areas with
  `pb-[max(20px,env(safe-area-inset-bottom))]` and the matching top inset.
- **No emoji anywhere** (UI, comments, console output). Icons are inline SVG from
  `frontend/src/components/Icons.tsx`; add a new one there rather than reaching for a glyph.
- **No em or en dashes** in UI text, comments, docstrings or docs. Use a comma, colon,
  full stop or parentheses. (In `# noqa:` comments a comma would be read as another rule
  code, so use parentheses there.) Time ranges read "02:20 to 03:10".
- Style with theme tokens (`bg-surface`, `border-line`, `text-text-muted`), never raw
  `white/x` or `black/x` alphas, so both themes stay readable.

---

## 9. Legal / ethical notes
- The reference project **ratio'd** (github.com/projectakshith/ratio-d) is **AGPL-3.0**.
  We may read it to learn the architecture, but must NOT copy its code into a closed-source
  app. Write our own parsers and UI.
- Not affiliated with SRM. Respect the portal, don't hammer it; cache aggressively and
  rate-limit. Add the disclaimer in-app.
- Only ever access a user's own data with their own credentials.

---

## 10. Open questions to resolve while building
- DONE: **Login sequence, SOLVED** (see §11). Zoho IAM, plaintext password over HTTPS.
- DONE: **HTML structure of attendance/marks/timetable, SOLVED.** All three parse live; the
  attendance and marks tables share one page (`My_Attendance`).
- DONE: **Concurrent logins and rate limits, MAPPED** (see §11): a 2-session concurrent block,
  a CAPTCHA after rapid logins (`IN108`), and a hard daily sign-in cap (`SI503`). The exact
  daily ceiling is unknown; the encrypted snapshot cache keeps us well under it.
- TODO: Page names, batch and academic year are hard-coded in `core/client.py`. They vary per
  student and term, so they should eventually be discovered from the portal menu.
- Default attendance threshold: assume **75%** unless told otherwise.

> When starting in Claude Code now: the data pipeline is done and the UI is feature complete.
> Read §11 top to bottom, then check PLAN.md for what is left (deploy, real push). Before any
> live testing, remember the sign-in budget: prefer the cached snapshot, never retry logins
> in a loop.

---

## 11. Progress + reverse-engineering notes (KEEP UPDATED)

**Full detail lives in [PLAN.md](PLAN.md).** Quick status (2026-07-25): **Phases 0 to 5 built and
verified live end-to-end.** Login, app-auth (the `serviceurl` fix), Creator-page fetch and parsing
all work against the real portal. Attendance and marks went live on 2026-07-23 and parse correctly.
The full PWA UI is built (black + orange, plus a light theme) and rendering real data. What is left
is deployment and true push notifications.

Entries below are newest first. **When something breaks, read the relevant entry first**: most
oddities here (login shell, empty calendar, 429s, duplicated course codes) are already diagnosed.

### DONE: Glass, made of glass, and the bar stays put (2026-12-03, latest)

Reported from a phone with screenshots: the tab bar rode up at the end of a
page, the glass covered the figure on Home and Attendance, Attendance's glow
stopped short of the top, Home should be a pebble, Glass looked plain, and
every control should be glass, Schedule and Calendar included.

- **Nothing rides up at the end of a page, in EVERY theme** (asked for
  explicitly). Three parts:
  - the bar is `fixed`, not `sticky` (a sticky bar is in the page's flow, so
    iOS's rubber band dragged it up with the content); `main` pads its foot
    by `--nav-h` instead;
  - `overscroll-behavior-y` is `none` on html and body, not `contain`: the
    platform's bottom bounce carried every pinned action up with it. Pull to
    refresh is our own and never needed the top one;
  - `StickyAction` carries a negative foot margin equal to main's padding.
    A sticky element rests at its own place in the flow once that place
    scrolls into view, and that place was above main's padding, so "Plan a
    leave" and friends rose about 105px at the end of every page. Measured
    after in ten themes on Attendance, Marks and Profile: the action's bottom
    is the same mid page and at the very end.
- **A screen with a pinned action draws Glass's end cap itself, above the
  action** (`useClaimEndCap`), and the shell draws it only on screens without
  one. With the word after the action, the action rose as the word came in.
  Dev only: a hot reload of `EndCap.tsx` resets the claim count and shows two
  caps until the page reloads.
- **Every page, in every look, ends on `EndCap`** (`components/EndCap.tsx`;
  first built for Glass only, then asked for everywhere, styled per look): a
  line per screen, a "Top" pill, and "skipp" set giant, drawn by each look in
  `globals.css` under `[data-end-word]`. Ink and the skins: tone on tone with
  the second p faintly in the accent. Glass: thin, tucked under the frosted
  bar. Brutal: accent outlined in black on a hard offset. Clay: Fredoka with
  the masthead's stacked shadows. Terminal: phosphor mono, a blinking block
  cursor, and a `> ` before the line. Stone: one of its four colours a letter,
  the last p plaster. Register: the letters in a row of cyan cells. Ticket: a
  perforation above, Unbounded, the last p loud orange. Zine: condensed
  capitals stamped at angles (the individual `rotate` property, since GSAP
  owns `transform` on all three letter spans). Outside Glass the bar is
  solid, so the word stands ON it, cut at its baseline (`data-end-tuck`). The letters drop in with a spring each time
  the end comes into view, stretch like rubber when you pull past the end on a
  phone (and squash on a wheel past the end on a laptop), and hop when tapped.
  Three nested spans, one owner each (drop `y`, stretch `scale`, hop `y`).
- **The lens is picked up, not chased.** It used to follow the cursor and any
  finger, so a tap dragged it onto the figure. Now it rests off the text and
  carries an invisible handle (`data-lens-handle`, `touch-action: none`): drag
  it and it stays where dropped for the visit (`id` keys it).
- **Home is a pebble** (SVG `clipPath` in object units), date and day order at
  the top, the figure at the foot, the glass in the upper right lobe, a frosted
  disc on its edge opening Attendance, then glass pills with the day's facts
  and a warning strip only when a subject is short. **Home's page has no glow,
  on request** (black by night, fog by day); the pebble carries the light.
- **Glass is a material now.** Every control in the look (secondary, outline
  and danger buttons, icon buttons, segmented, chips, day orders, tick boxes,
  cards, the calendar month, the bar, the masthead strip) is frosted with a lit
  rim; filled pills get a gloss. The page has fixed soft light behind it
  (stronger at the top on Attendance) so the frost has something to bend, and
  `main` is clear in Glass. The floating action floats above the bar with no
  backing, its frost thicker so text never reads through.

Verified in the DevTools browser against `?fixture=1`, no backend: Home day and
night at 390 and 1440, Attendance (lens clear of the figure, glow to the top),
Schedule, Calendar, Marks, the end of a page, a synthetic rubber band pull
(letters stretch to 1.29 and settle to 1), a synthetic lens drag (moves and
stays), no horizontal overflow, `tsc` and eslint clean. **Not verified:** a real
phone (the bounce, the fixed bar under iOS's rubber band, backdrop blur cost),
Profile and the sheets in the new material. **Watch:** the first DevTools
screenshot after a tab change twice showed the bar as a flat grey slab; the
second showed it right. Probably the known stale first frame, but look on a
phone.

### DONE: The way in is Style 2, Bold, with a character (2026-12-03)

Asked for as the onboarding redone in Style 2 "but not exactly like" the
Glass look. Chosen with the user, one question each: **Bold** (Glass already
speaks Calm and Night, so Bold is what keeps the two apart), **paged** with a
button rather than a scroll story, and **a character of Skipp's own** as the
hero rather than glass. The hero, install offer, four tour chapters and the
send-off are rebuilt; **sign in is untouched** and still wears the theme.

- **`front/kit.tsx` is the Bold kit**: the Style 2 Bold colour roles (tomato
  `#E2462F` ground, cream `#FBD9CB` surface and accent, maroon `#7A1A14` pills
  and giant type, `#2A0805` ink), `DISPLAY` (Sofia Sans Extra Condensed 900,
  bundled as `fonts/sofia-sans-extra-condensed-latin.woff2`, `--font-bold-src`,
  `preload: false`), `SANS` (Host Grotesk, Glass's face), the three Style 2
  curves as GSAP eases (`SETTLE`, `SPRING`, `PORTAL`), `fadeLift`, pills,
  `Sticker`, `useFitWord` and the character. The dither `DotField`, `Receipt`,
  the hand font headlines, the mono eyebrows and the arch are gone, and so is
  `Rise.tsx`. The phone frame lost its drop shadow, which Style 2 forbids.
- **Skipp, the character** (`Skipp` and `SkippHands`): a student in a
  mortarboard, only circles, pills and rounded rectangles, in char ink, char
  skin and the cream (the tassel). It blinks on a repeating timeline (so
  `ctx.revert()` kills it), the tassel swings from the board's corner, and the
  eyes and mouth follow the pointer or finger. **The face and the hands are two
  SVGs on one 200 unit drawing**, because the face sits BEHIND the giant word
  and the hands IN FRONT of it; one SVG cannot be on both sides of the letters.
- **The hero**: headline, one line, one cream action, "Free, and not
  affiliated with SRM." Across the bottom SKIPP tone on tone, fitted to the
  width by measurement and bleeding off the edge, with Skipp peeking over it
  and two stickers (one carries the page's single use of the dot texture).
  Skipp's box is `min(1.45em, 36vh)` of the word, its foot a tenth of its height
  below the cap line (measured 0.04em under the top of the line box at
  line-height 0.8), which puts the hands across the tops of the letters. On a
  laptop the word sits right so the stickers clear the copy.
- **The tour**: the progress is Style 2's nav pill (a cream indicator that
  springs to the chapter). Chapter 1 keeps the portal-stripped story with the
  answers as rows on hairlines; "Must attend" sits on the surface in the danger
  colour with the word, never on the red. Chapter 2's route is rows with maroon
  icon discs. The ID card and the look chips are restyled; the last button is
  "Let's go, sign in".
- **The send-off** is Style 2's portal played on a click: the near black
  `portal` field grows from the button on the portal curve, Skipp pops up
  winking over "LET'S GO.", then the field lifts away. Sampled: covered at
  0.9s, lift from 1.8s, gone by 2.8s.

**Motion, asked for the same day as "Lenis and GSAP, fluid smooth
transitions":**

- **Lenis** (`lenis`, a new dependency) runs through `useLenis` in the kit on
  the way in's own scrollers (each chapter, the install offer), never on the
  page, which is locked. It is driven by `gsap.ticker`, so scroll and tweens
  share one clock. `syncTouch` is off on purpose: a phone's own momentum is the
  smoothest thing a finger can drive, so Lenis smooths the wheel and trackpad.
  Reduced motion gets no Lenis. **Not added to the app itself**: the signed in
  shell has pull to refresh, a sticky masthead and ScrollTrigger reveals, and
  a smooth scroll layer under those is a separate change.
- **Chapters move as one strip**: the page you leave and the one you arrive at
  sit a screen's width (plus 24px) apart and travel together on the settle
  curve. **You can drag them**: the chapter follows the finger or mouse one to
  one, rubber bands at either end, and on release carries on into the next
  page past a fifth of the width or on a flick (0.45px/ms), otherwise springs
  back. The move starts from where the finger let go (the node is kept by its
  key, so its inline `x` survives the re-render), and its time scales to the
  distance left. The area is `touch-action: pan-y` with an axis lock, so a
  vertical drag is still the chapter's scroll, and a drag never also clicks a
  look chip.
- **Headlines rise line by line out of masks** (`Lines` and `riseLines`), then
  the rest fades and lifts. The hero leaves in one sequence (lines back into
  their masks, stickers peel, Skipp ducks, the word sinks) on the same red the
  tour arrives on. The tour's header and action arrive once, and the phone on
  the last page springs when a look is tried on.

Measured: hero to tour at 1x, median 16.7ms and worst 18.7ms with no frame
over 32. A tapped chapter move at 4x CPU throttle, median 16.6ms with ONE
frame of 48 to 85ms per move, which is the new chapter mounting in dev mode,
not the slide. Drag: a slow 50px drag springs back (-50 to 0 with a 2px
overshoot), a slow 160px drag commits and the arriving page stays exactly
414px behind the leaving one, a vertical drag moves nothing. Lenis: one 60px
wheel notch glides over about half a second. Reduced motion: nothing hidden
and no Lenis.

Verified in the DevTools browser, signed out, no backend: the hero at 390x844,
375x667, 320x568 and 1440x900; the install offer at 375x667; all four chapters
at 390x844 and 375x667 with nothing to scroll and no target under 44px; the
look chips uncut at 320; the send-off timeline sampled frame by frame; reduced
motion with nothing left hidden; the eyes following and the blink running; no
console errors; `tsc` and eslint on the changed files clean. **At 320x568
chapters 1 to 3 still scroll a little** (50, 39 and 24px; they scroll, nothing
is cut off). **Not verified:** a
real phone, and the send-off seen by eye (only sampled).

**Layers, and the empty patches filled (asked for the same day).** Every
screen was photographed at phone and laptop size first, and pieces went only
where a patch was actually empty.

- **Three depths, everywhere.** FAR is confetti (`Confetti`, dots, pills and
  rings; a bit marked `wide` shows on a laptop only). MID is the words and the
  object. NEAR is stickers, bubbles and cards. They arrive at different speeds,
  float on their own clocks (`floatBits`), and drift apart: under the pointer
  on the hero, and in every chapter move and drag in the tour.
- **Depth in a move is `data-depth` plus `applyDepth(root, x)`**, called every
  frame of the move, the drag and the spring back: an element at depth `f` gets
  an extra `(f - 1) * x`. The headline is 0.94 (lags), the object 1.1 (leads),
  pieces 1.25 to 1.35, the laptop giant word 0.55. The tour's far confetti sits
  behind every chapter, wider than the screen on the right, and drifts 40px a
  chapter the other way (`FAR_STEP`), and 12% of a drag.
- **Only things that lead may live in the scroller.** The scroller clips
  sideways, and a layer that lags would be cut off at the chapter's edge, on
  screen, mid move. So the giant word sits BESIDE the scroller (`Body`'s
  `giant`), and the entrance looks up `data-pop` and `data-giant` from the
  chapter's root rather than the scroller.
- **One job per element**: `Piece` is three spans, depth (x) on the outer, the
  pop (scale) on the middle, the float (y) on the inner. Floats are created
  inside the entrance's context with a delay, never from a later callback, so
  unmounting a chapter reverts them.
- **The hero.** The bubble ("psst, 3 bunks left") fills the gap above Skipp's
  cap on a phone. On a laptop, three cards fill the empty top right
  (the figure, a Must attend in danger on the surface, the next class) and a
  "Today, day order 3" card fills the bottom left, only when the window is
  800px tall or more so it cannot reach the copy. The second sticker was moved
  off Skipp's eye.
- **The tour.** Chapter 1: a "portal, who?" badge beside the headline (under it
  on a short phone, hidden on the smallest). Chapter 3: Skipp beside "THIS?" on a
  phone; on a laptop it stands on the headline and says "not me. him, over
  there" towards the card; a "built in class" sticker by the lanyard. Chapter
  4: three dabs of paint beside "YOURS." and a "go on, pick one" sticker. Giant
  words PORTAL, LOCKED and THE DEV on a laptop, only where the words end high
  enough that the giant word never sits behind text.
- **Trap: a `Bubble` must size in `em` all the way down.** Its text was a fixed
  15px, so sizing it from the word did nothing; and the hero's bubble was
  measured inside the stickers' small font, which shrank Skipp's box and landed
  it on the mouth. It now sits in a box measured in the word's own `em`.

Measured at 4x CPU throttle on a 390 phone: the hero's exit, a tapped move and
a drag each run at a median 16.7ms with one long frame (50, 67 and 33ms), the
arriving screen mounting, as before. Mid move the headline lagged the object
by up to 234px and both landed on 0; a 60px drag that springs back leaves
both on 0. 375x667 still has nothing to scroll; 320x568 scrolls the same 50,
39 and 24px as before; no horizontal overflow; reduced motion leaves nothing
hidden on the hero or any chapter; `tsc` and eslint clean. **Not verified:** a
real phone.

**Then reported from a laptop: text covered and cut.** PORTAL ran behind the
first chapter's paragraph, THE DEV behind the link pills, and "go on, pick
one" was sliced across the top. Plus: make the eyes' tracking noticeable.

- **The giant word is MEASURED now (`useGiantFit` in `Tour.tsx`).** How low a
  chapter's words reach depends on the window, so a fixed size was always
  going to land on text somewhere. It takes the largest size (256px down to
  110px, in 4px steps) whose letters start at least 28px below every column
  a word OF THAT SIZE reaches, judged at its own width (a smaller word may
  clear the right column), and leaves the word out below 110px. Each column
  is marked `data-col`.
- **Measure from layout offsets, never from the screen.** The first version
  used `getBoundingClientRect`, which ran while the chapter was still sliding
  in. The object and the giant word sit at different depths then, so their
  boxes did not yet overlap, and THE DEV was sized to 256px straight onto the
  LinkedIn pill. `rel()` walks `offsetLeft` and `offsetTop` up to the chapter
  root, which no transform can move.
- **A piece above the object must sit inside the object's own padding** (24px,
  40px on a laptop). The scroller clips, and on a short window the object
  starts at its top. The sticker is at -20px and -32px now.
- **The gaze is three layers:** the eyes travel 17 by 10 units of the 200 unit
  drawing (was 7 by 5, the whole face together), the mouth and cheeks 8 by 6
  (`data-mouth`), and the whole head tilts up to 8 degrees about its chin. It
  reaches full strength 180px from the face rather than 260px. The hero's face
  box clips along the bottom only (`clip-path`), or the tilt would shave the
  ends of the mortarboard.
- On a laptop, Skipp above "WHO MADE" is sized by the window's height too
  (`clamp(110px, 21vh, 170px)`). On the hero, the "Next class" card moved under
  "Must attend" and the 85.3% card went up, because at 820px tall the pill
  landed on the speech bubble and the cap. Two confetti bits moved off the copy.

Checked by script on every chapter at 1024x768, 1280x680, 1440x760 and
1920x1080 (giant word against every text line, pieces cut by the scroller,
pieces on text) and on the hero at 820 and 680 tall (cards, bubble and
stickers against each other, Skipp's head and the copy): nothing touches.
Giant words came out between 160 and 256px; chapter 1's sat out at 1440x760
and 1280x680, where its paragraph ends too low. At 1280x680 the fourth chapter already scrolls 76px on a
laptop; that is the phone and chips, not these pieces. The gaze was seen with
the pointer at either corner.

### DONE: Glass, a full look with real glass in it (2026-12-03)

Asked for from two reference screens (a fog ground with a warm orb, and a
black one with a dot-matrix figure and a glass sphere). It is Nikhil's Style 2
(Calm by day, Night by night) as a Skipp look. Chosen with the user, one question
each: **one look with a day or night mood**, **real glass over the figure**,
**no trend line**, and **Home plus Attendance composed**, the rest restyled in CSS.

- **The mood is a stock, like Zine's.** `data-glass="night"` on `<html>`, stored as
  `skipp.glass-mood`, set before paint by `THEME_INIT_SCRIPT` with the bar
  `GLASS_NIGHT_BAR`. Tapping the Glass tile on Profile opens
  `components/GlassMoodPicker.tsx` ("Day or night?"), which applies live.
- **Two faces, bundled**: Host Grotesk (text, 300 for display) and Doto (the dot
  matrix, night only) in `src/app/fonts`, both `preload: false`. **Doto is only
  for big figures**: at 20px the ".3%" beside the term figure was a smudge, so
  small figures stay in Host (`.glass-word`).
- **The glass is WebGL** (`components/looks/GlassLens.tsx`): a rounded box SDF
  with a circular bevel for the normal, three refracted samples for the colour
  split, a fresnel rim and two speculars, at 0.8x device pixels. **Its texture is
  painted from the DOM**: the ground, the glows (the same `Glow[]` the CSS
  gradient uses, so the two cannot disagree), anything marked `data-glass-paint`,
  and text a character at a time from `Range` rects. It repaints only while the
  host mutates, fonts land or the mood changes, and stops off screen. Reduced
  motion draws one still frame; a lost context hides the canvas and the figure
  underneath is the fallback.
- **Trap: never call `WEBGL_lose_context.loseContext()` in cleanup.** React dev
  runs the effect twice on the same canvas, the second run gets the lost context
  back, and the shader "fails to compile" with a null log. Cleanup deletes the
  texture, buffer and program instead.
- **Trap: a wide bevel smears the content.** At `uR * 1.15` nearly the whole
  pebble was rim and text at the edge threw rainbow streaks. The bevel is half
  the short side and the bend is 0.42.
- **No trend and no weekly bunk count**, because the portal reports totals only.
  The term figure, the margin ("32 bunks left this term") and the week as bars
  are what the data can honestly say. **The week bars are the TIMETABLE**
  (hours each day order puts on the day, and how many have gone by), never
  attendance; today is dotted.
- **One accent per screen holds by night**: the nav pill and today's bar are
  light, so "Plan a leave" is the only orange. Trouble is red with a word
  ("Must attend", "On the line" outlined); safe subjects stay grey.
- Glass leads `THEMES` and the tour's look chapter, with a real screenshot
  (`assets/front/glass-home.webp`, 780x1688, the day mood, taken mid drift so
  the glass is magnifying the 7). The chapter's copy counts the full looks from
  `THEMES` now instead of saying a number.
- **Nine chips did not fit one column on any phone**: 59px over at 390x844 and
  44px at 375x667, with every chip already at the 44px floor. Below `lg` the
  chips sit two to a row without their colour dots (the phone beside them
  shows the look) and Ink, the odd one out, spans both; below 360px the names
  drop to 13px so "Terminal" and "Register" are not cut. A laptop keeps one
  column with dots. Measured with nothing to scroll at 320x568, 375x667,
  390x844 and 1440x900.

Verified in the DevTools browser against `?fixture=1` with no backend: Home and
Attendance by day and night at 390, Home by night at 320, Schedule, Calendar,
Marks and Profile, reduced motion (no element left hidden, the lens drawn
still), no horizontal overflow, no console errors, `tsc` and eslint on the
changed files clean. **Not verified:** a real phone (and the lens's frame cost
there), the mood picker opened from Profile, the leave planner and CGPA sheets
in Glass, and the desktop side rail.

### DONE: The CGPA planner (2026-11-19)

Asked for as "a cgpa grade predictor built in". `components/CgpaPlanner.tsx`
is a full screen `Panel` opened from a new "Plan your CGPA" action at the foot
of Marks, which makes it Marks' counterpart to Attendance's leave planner. The
logic is `lib/cgpa.ts`, pure, tested with 48 assertions through jiti.

- **It plans, it does not predict, and that is the answer to why GPA was
  removed from Marks before** (a projection built on projections, quoted to two
  decimals). Every course starts on the grade its marks are on pace for and the
  student moves it. The marks decide what each grade COSTS (the exam figure on
  the paper they sit, from the same arithmetic as `forecastSubject`) and whether
  it is still reachable.
- **Every grade can be picked, on request.** The first build disabled grades the
  marks could no longer reach and was rejected: "let them select anything and
  check". An unreachable pick still counts toward the figure, turns red, says
  how many marks short it falls even with full marks from here and what the exam
  would take ("76/75"), and the hero says how many picks are out of reach.
  **Hit a target, by contrast, only ever plans with reachable grades**, since a
  plan is something you are meant to carry out.
- **Two modes, one question from both ends.** Pick grades gives the projected
  CGPA; Hit a target takes a CGPA, works out the SGPA this term needs, and finds
  the cheapest grades that reach it (`cheapestPlan`, greedy over credit weighted
  points per mark). "Use these grades" (the screen's one accent) copies the plan
  into Pick grades.
- **The one currency is marks out of 100 above your pace**, the same for every
  course, which is what lets the planner compare raising a 4 credit lab against
  a 3 credit theory paper.
- **The record so far is typed, not scraped**: CGPA and credits, stored on the
  device as `skipp.cgpa.<reg>` with the chosen grades, the target and the mode.
  Credits default to (semester - 1) times this term's credits and say they are
  an estimate. A first semester student is not asked for a record.
- **Unmarked courses start from the student's record** (`totalForPoints` turns a
  CGPA back into a total on the cutoffs), failing that this term's average pace,
  failing that an A. Theory and lab rows sharing a code are pooled into one
  grade as equal halves; with one row the figures equal `forecastSubject`'s.
- CGPA is **truncated** to two places like a grade sheet; a NEEDED SGPA is
  **rounded up** (`fmtNeed`), or it would send a student for a figure that falls
  short. Courses with no credit are left out and named in the small print.

Verified in the DevTools browser against `?fixture=1` with no backend: both
modes, an unreachable O (counts, red, 76/75), an out of reach target (footer
gone, ceiling stated), 390 and 320 wide (chips 44px after tightening their gap),
Ink and Brutal, no console errors, `tsc` and eslint clean. **Not verified:** a
real phone, real portal marks with theory and lab rows sharing a code, and the
other looks.

### DONE: What changed, as notifications and as a pop-up (2026-11-14)

Asked for from a screenshot of another app's notification tray: one
notification per change ("New marks: X, PBL-II: 19/20 scored", "Attendance
increased: Y, margin 8 to 9"), plus a pop-up the first time the app is opened
after something changed, saying what moved from what to what.

- **`lib/updates.ts` is the one detector**, and it watches the EFFECTIVE
  attendance and marks (whichever portal is on screen), not `installSnapshot`.
  That is the point: the student portal path never passes through
  `installSnapshot`, so the old attendance diff in `reminders.ts` never saw
  it. SessionContext now derives the on-screen pair in its own `shown` memo
  and an effect hands it to `detectUpdates`; the context value carries
  ref-touching callbacks, so the compiler lint refuses to let render read it.
- **Two stores per registration number.** The baseline
  (`skipp.updates.base.<reg>`) is stamped with the SOURCE per section; a
  missing baseline, or one from the other portal, is seeded silently, since a
  first sign-in is not news and the two portals name tests differently. The
  pending list (`skipp.updates.pending.<reg>`) is what the pop-up shows and
  clears; changes found across several refreshes merge, keeping the OLDEST
  before and newest after, and a change that undid itself drops out.
- **A new attendance row is not news; a new marks subject is**, because that
  is what a subject looks like the day its first test is marked.
- **Notifications** (`notifyUpdates` in `lib/notify.ts`): one per change,
  bad news first, at most five with the rest folded into one, tagged per
  change so a subject that moves twice replaces its own entry. The old single
  summary (`notifyAttendanceChanges`) is gone. **Still local**: they fire when
  Skipp opens and refreshes, never while it is closed. Nothing about the
  push decision changed.
- **The pop-up** (`components/WhatChanged.tsx`): a Modal, first in AppShell's
  one-at-a-time order after the install gate, after the launch hold, and it
  waits for any other open dialog (the Student Portal prompt opens at 700ms)
  by watching the body rather than a shared queue. Each row arrives on its OLD
  figure, the old value is struck through, and the digits roll to the new one
  on reels (an odometer with a blank cell, so a new mark rolls in from
  nothing); the house meter slides from before to after and the margin rolls
  beside it. Rows go one after another, the whole run under about three
  seconds. "Notify me" in the footer turns notifications on where they would
  work.
- **The markup is rendered at the NEW values** and wound back before first
  paint, so reduced motion (or a failed animation) shows the right numbers.
  Measured: under reduced motion every reel reads its final digit at once.
- **Trap: GSAP reads an inline `translateY(%)` back as pixel `y`** and then
  stacks `yPercent` on top. Every reel landed on the wrong digit until the
  start state set `y: 0` as well.
- **Trap: a scaled pop-in needs an inline block, and an inline block cannot
  break**, so the red "attend 8 to get back" clause jumped to its own line
  with its comma first. Clauses fade (`data-wc-soft`); only short labels pop.

Verified in the DevTools browser against `?fixture=1` with no backend, by
editing the stored baseline to older numbers: five changes found and shown,
the sequence sampled frame by frame (count rolls, each row shows its old
figure then rolls), "Got it" clears the list and the baseline stays moved, it
waits behind the portal prompt and rises once that closes, reduced motion,
320 and 390 wide in Ink and Zine night, no console errors; 15 assertions on
the detector and the wording against the real modules (jiti). **Not
verified:** a real notification in a tray (needs a granted permission on a
device), a real portal refresh producing a change, and the other looks.

### DONE: Zine prints by day or by night (2026-11-03)

The "night run" board on the Zine canvas (cream on blueprint blue, a
cyanotype) was asked about after the look shipped, and then asked for as a
choice made when Zine is picked. **It is a STOCK of Zine, not an eighth look**:
`data-stock="night"` on `<html>`, read only by
`html[data-theme="zine"][data-stock="night"]` in `globals.css`.

- **The choice is a pop-up, on purpose.** It was first built as a section that
  unfolded under the look tiles, and was rejected as something nobody would
  notice down there. `components/ZineStockPicker.tsx` is a centred `Modal`:
  tapping the Zine tile on Profile applies Zine and asks "Day or night?", and
  tapping the tile again asks again. The tile's note names the stock in use.
- **Two proofs**, each a thumbnail of the Home cover on its own stock (the
  countdown, the keys, a "must go" stamp in the second drum), painted in fixed
  colours (`ZINE_STOCKS` in `lib/theme.ts`). A tap applies the stock at once,
  so the app AND the pop-up repaint, and thumps "On press" across that proof
  (`.zine-thump`, only under `no-preference`, and only on the proof just
  tapped, so reopening does not re-thump). The thumbnail and the stamp size in
  `cqw` with the card: at a fixed 15px the stamp landed on the name at 320.
- **Stored apart from the theme** (`skipp.zine-stock`, absent means day), so
  leaving Zine and coming back keeps it. `THEME_INIT_SCRIPT` sets
  `data-stock` before paint and gives the status bar `ZINE_NIGHT_BAR`
  (`#16285d`, the page composited under the paper grain); `setTheme` and
  `setZineStock` share `barFor()`, so every path picks the right bar.
- **The palette.** Ground `#16295f`, cream `#f2ede0` prints everything (text
  and the one action), text levels 12.0, 8.9 and 6.5 to 1, and the trouble
  drum is coral `#ff8f7a` (6.3 to 1, and 6.2 knocked out), because the day's
  red is 2.1 on the blue. Surfaces are cream at 5, 10 and 16 percent, so a card
  sits LIGHTER than the page by night. `color-scheme: dark`. The masthead's
  tail colour is a token now (`--zine-tail`) rather than a hard rgb.
- **No new files for the objects**: they are masks painted in
  `currentColor`, so the keys, wire and matchbox print cream as they are, and
  the key caps' knocked out labels follow `text-ink-0`. The misprinted figure
  still reads as a misprint: coral over a cream fringe.

Verified in the DevTools browser against `?fixture=1` with no backend: the
pop-up from Ticket at 390x844 and 320x568 (nothing to scroll), night applied
live with the bar and the saved choice, Print it, reopening, Ticket and back
keeping the night stock, Day clearing it; Home, Attendance and Calendar on the
night stock; no console errors; `tsc` and eslint clean. **Not verified:** a real
phone, Schedule and Marks by night, the tour (picking Zine there gives the day
print and does not ask), and the desktop side rail.

### DONE: Zine, the seventh full look (2026-11-03)

Asked for from a reference post (stippled riso style objects, blue ink on pink
stock), mocked on a design canvas first (claude.ai/artifact/ReknxC48yAuSbFyC1k1JjX),
then built. **Zine leads the look order now: Zine, Ticket, Brutal, Terminal,
Register, Clay, Stone**, in `THEMES`, Profile and the tour.

- **Two drums, and the colour rule is the second one.** The blue drum
  (`#26246f`) prints everything, the one action included: the accent IS the
  ink. The red drum (`#b51f30`) prints trouble and nothing else. "On the line"
  and "short" are both red and told apart by SHAPE, a hollow stamp against a
  solid one, always with words. There is no amber, because two inks have none.
  On the composited page the three text levels are 9.8, 6.5 and 5.1 to 1, and
  the red is 4.8 as text and 4.8 with the paper knocked out of it.
- **Composed, like Register and Ticket.** `useComposition()` returns `zine`,
  and `components/looks/ZineHome.tsx` and `ZineAttendance.tsx` are drawn from
  `ZineParts.tsx`. Every other screen is restyled by the `html[data-theme="zine"]`
  block at the end of `globals.css`: typed labels, printed headings, the day
  orders as copier keys, a barb for every meter's threshold, a holiday as a
  solid block with its date knocked out, today circled with a stamp, a selected
  date boxed (one ink cannot say "selected" in colour), the open tab a solid
  block. The masthead title is a rubber stamp thumped on (`MastheadTitle`).
- **Home is a zine cover**: the issue number is the semester, a set of keys
  hangs from the rule with today's day order on a cap (live text laid over the
  drawing), the countdown is inked, attendance is a strand of barbed wire with
  its barb at 75%, and the foot carries a barcode of the registration number
  and the disclaimer in a price box. A class in a short subject is stamped MUST
  GO in red, except the one you are sitting in.
- **Attendance**: the inked term figure, the wire, and the margin as a box of
  SAFETY SKIPS with the count on its label (a full, low or empty box). The
  number is the figure; the matches only agree with it, which is the tally
  lesson from Register. Subjects come trouble first, and a short figure is
  MISPRINTED, red over blue a hair off, inside `isolate` so the multiply stays
  local to the figure.
- **The objects are MASKS.** `scripts/make-print.mjs` writes black-with-alpha
  PNGs to `public/print/` (about 157KB in all, fetched only in Zine) and they
  are painted with `currentColor`, so one file prints in either drum. **They
  are drawn stand-ins, and the Stone lesson applies: photograph the real
  things.** Drop photos into `scripts/print-src/` named after the object
  (`keys.jpg`, `matchbox-full.jpg`, `matchbox-low.jpg`, `matchbox-empty.jpg`),
  shot on a white sheet in soft light, and rerun the script. The sheet prints
  nothing, as on a copier. The wire is always drawn, because its knot is data.
  The photo path was run on a synthetic photo with uneven light, and it found
  two bugs: padding the fitted photo with pure white made the real sheet read
  as grey and print as speckle, and the surface texture was adding ink to bare
  paper. Bare paper now prints nothing at all. If a drawing's frame changes,
  the overlays measured against it move with it (the matchbox label, the key
  caps); both are noted where they live.
- **Archivo, not Anton.** The reference headline looks like Anton, and
  measured, Anton's figures are not tabular: its "1" is a third narrower than
  its other digits and `tnum` changes nothing, so a countdown set in it jitters
  on every tick. Archivo at `font-stretch: 62%`, weight 900, reads almost the
  same and is genuinely tabular. Loaded through `next/font/google` with
  `axes: ["wdth"]` and `preload: false`; Courier Prime for the typed labels,
  `preload: false` as well.
- **Grain is a mask, so never on reading text or on anything focusable**: a
  mask clips a focus ring along with everything else outside the box. The
  disclaimer's price box had grain and it broke the letters at 9.5px, so it was
  taken off.
- **The countdown is sized by its length.** Three characters ("12h") are
  1.32em wide against two's 0.88em, and at full size the lowest key's blade cut
  into the "h". Measured clear at 390 and 320.
- **`data-scroll-edge`** marks the masthead's scroll strip, so Zine can grain
  it: a flat strip over a grained page read as a lighter band under the
  masthead. Paper has the same band and was left alone.
- **A dev trap that cost real time.** With Turbopack's persistent dev cache, a
  Tailwind class added in a TSX file reaches the dev CSS only when
  `globals.css` itself changes. A restart does not fix it and `touch` does not
  fix it; stopping the server and clearing `.next` does. A production build
  scans everything and is unaffected. **If a new utility does nothing in dev,
  look for its selector in the loaded CSS before debugging the component.**
- **The tour's look chapter** has Zine first, with a real screenshot
  (`assets/front/zine-home.webp`, 780x1688 like the rest). Eight choices ran
  24px over at 375x667; 2px between the chips and 6px off each side of the
  object on short phones bought it back without touching a 44px target.

Verified in the DevTools browser against `?fixture=1` with no backend running,
so no sign-in was spent: Home (in class, and at 8pm with tomorrow's short class
stamped), Attendance, Schedule, Calendar (November, and September for a
holiday), Marks and Profile at 390x844; Home and Attendance at 320x700; with
reduced motion and with full motion, nothing left hidden or offset; the
masthead stamp measured (1.8x to 0.975 at 250ms, settled by 450ms); the tour
chapter fitting 375x667; no console errors; `tsc` and eslint on the changed
files clean. **Not verified:** a real phone, the desktop side rail, sheets in
Zine (the Student Portal prompt was seen once and looked right), the photo
path on a real photograph, and the README's palette image, which still shows
six looks.

**Found and left, older than Zine:** after a tab change, `pageIn`'s 14px nudge
can leave the document 14px wide until something forces a layout, since Chrome
does not recompute the scroll area for a compositor-only transform. Measured on
a 390 phone: 400 wide for two to three seconds, never zoomed. Other looks happen
to trigger a layout sooner; Zine's transform-only title does not. (The tab bar
pill not following a rotation was found at the same time and is fixed, below.)

### DONE: The tab bar's selection follows a rotation (2026-11-03)

The pill and dot in `BottomNav` were placed on navigation only, in pixels
measured from the tabs, so after a phone rotated or a window resized they
stayed where the old tab had been and straddled two. Any look that paints the
pill solid showed it plainly (Brutal, Clay, Ticket, Register, Zine). A
`ResizeObserver` on the tab list now re-places them instantly when the bar's
size changes: never mid drag, where the finger owns them, and not on the
observer's first report, when nothing has moved (it compares against
`lastPlacement`). Verified in the DevTools browser in Zine: pill on the active
tab at 390, 320, 844x390 landscape and back to 390 without a reload, and a tap
still carries it to the new tab. `tsc` and eslint clean. Not seen on a phone.

### DONE: Tap a date, see its classes (2026-10-31)

Asked for as "if we click on any date in the calendar, a small pop should show
that day's timetable". `components/DayPeek.tsx` is a card that pops up at the
tapped date: the date, the day order (or the holiday's name), a count with the
day's span ("6 classes, 08:00 to 02:50"), then one line a class with its start
time, its name (with "Lab" or "Optional" beside it) and the room. Tapping a
date still writes the day out above the grid as before.

- **It is the day sheet removed on 2026-08-08, asked for again, so it is kept
  small**: a card at the date, the classes and nothing else. No free gaps, no
  styled empty state; a day without classes says why in one line ("Saturday",
  "Outside the term", or the holiday's name).
- **The classes are Schedule's**: `mergeRuns(daySchedule(...), { labsOnly:
  true })`, so theory hours stay separate, labs stay whole, the student's own
  classes are in and optional ones are faded, exactly as Schedule draws them.
- **Tap the same date again to close it**, another date to move it there.
  Anywhere else, Escape, the close button or a month change closes it, and
  Escape hands focus back to the date. It opens focused (`role="dialog"`)
  so a screen reader reads the day out.
- **Placed above the date where it fits, so a thumb does not cover it**, then
  below, and when it fits neither, on the roomier side with its list cut to
  fit and scrolling inside. **The room is measured between the masthead and
  the tab bar**, not the screen's edges: a first version measured only the
  masthead, and a date in the middle of the screen sent the card under the tab
  bar with its last two classes hidden. AppShell's header carries a new
  `data-masthead` for it, and the tab bar (`[data-nav]`) is `lg:hidden` on a
  laptop, where it measures nothing and the window's bottom stands in.
- **One line a class.** The first build gave each class two lines and measured
  463px tall on a phone, most of the month it sits over; it is 337px for six
  classes now. Names wrap rather than truncate, the rule Marks already keeps.
- It sits inside the grid's box rather than portalled, so it scrolls with its
  date. Nothing in it is `position: fixed`, so the portal rule does not apply.
- **`shadow-float` does not theme.** Tailwind v4 bakes a theme shadow's value
  into that utility, so the card had Ink's soft shadow under every look. It is
  `shadow-(--shadow-float)`, which reads the variable: Brutal's hard offset,
  Clay's puff, Terminal's glow. Use the variable form for any themed shadow.
- **The global `:focus-visible` rule also sets `border-radius: 6px`.** An
  opt-out has to put the radius back as well as the outline, or a focused
  card loses its look's corners. `[data-day-peek]:focus-visible` does both,
  unlayered like the `[data-field]` rule beside it.
- Start times go through `fmtTime` like the end times. The dev fixture's
  start strings are 24 hour, so Schedule, which prints the portal string,
  reads "14:00" over "02:50" against `?fixture=1`; the real portal's strings
  are already in that 12 hour shape.

Verified in the DevTools browser against `?fixture=1` with no backend running,
so no sign-in was spent: open, close on the same date, move, outside, Escape
(focus back on the date), the close button, a month change, a Saturday, a date
past the end of term and a holiday. Placement checked at 390x844 (above the
date, and the roomier side for a mid-screen date), 1440x900 (clamped inside the
grid, no tab bar) and 844x390 (cut to 97px with the list scrolling). Ink and
Brutal seen; Clay, Terminal, Ticket, Stone, Register and Paper measured. Reduced
motion is a fade with no transform. No console errors, `tsc` and `eslint` on
the changed files clean. **Not verified:** a real phone, and VoiceOver or
TalkBack reading it.

### DONE: The launch is a toss (2026-10-30)

Asked for as "the skipp logo animation, the one when we open the app each time"
being made more creative. `components/Splash.tsx` is rewritten; **the drop
described in the 2026-07-30 mark entry below is gone.** Three directions were
mocked as looping phones beside the old one on a design canvas
(claude.ai/artifact/NmEuvSZf7tt9sAXY8EEZLa): A, the cap skipping like a stone
and landing as the dot of the i; B, the toss; C, a register of dots that lights
up into the mark. **B was chosen.**

- **The sequence.** The line draws and waits (0 to 0.4s). The cap is thrown up
  from below the bottom edge, tumbling (a scaleY through zero, not a 3D flip),
  peaks at 0.5s, and lands at 0.7s. The line gives like a trampoline, each half
  turning 12.8 degrees about its outer end, then springs past flat. The cap
  squashes about its foot, is flung back up and settles, dots burst off the
  line, the tassel whips, and the word jumps up from the middle out. It lifts
  at 1.45s (`markLaunchLifted`) and is gone at 1.87s, against 1.79s before.
- **Splash draws its own mark rather than using `Logo`**, because the toss
  needs the pieces nested the way they move: flight carries tumble, tumble
  carries squash, and the tassel swings inside all three so it stays tied to
  the board. Every tween moves in the mark's 32 unit space; `CAP_FOOT` and
  `CAP_CENTRE` joined `lib/logo.ts`, the foot worked out from the BODY curve.
- **The throw is measured from the screen.** It starts 40px below whatever the
  bottom edge is, and the peak is 170px above the mark but clamped to clear the
  top: on an 844x390 landscape phone it peaks 30px from the top.
- **The first painted frame is now the empty ground.** The server's HTML used
  to paint the finished mark, which then vanished when the timeline took over
  at hydration. `html.js [data-toss-hide]` hides the moving parts under
  `prefers-reduced-motion: no-preference`, so reduced motion still paints the
  mark from the first frame.
- **A `fromTo` renders its from state the moment it is made**, wherever it
  sits in the timeline. The burst's fade was written that way and left every
  dot showing on the line for the whole throw; it carries
  `immediateRender: false` now. Check this on any fromTo placed late in a
  timeline.
- **`stagger.each` with `from: "center"` doubles per step** (five letters spread
  over 0.24s, not 0.12), so the ends were still settling as the launch lifted.
  It is `amount: 0.12`.
- **A 4s failsafe** takes the overlay away if the timeline never finishes,
  since a hidden tab draws no frames and a tween can throw.
- Reduced motion: the finished mark stands still, holds 0.35s, then fades over
  0.3s. Measured: no transform on anything in any frame, gone at 0.8s.
- Stone keeps its four colours on the letters (the `[data-mark-group] > div >
  span > [data-letter]` shape is unchanged) and its burst dots take them too.
- **Fixed in passing: the mark lost its line in six themes.** `Logo`'s rule
  carried `data-rule`, which is also the editorial hairline that Brutal,
  Terminal, Clay, Stone and Ticket set to `display: none` and Register
  stretches to 8px at 45% opacity. Confirmed with a control element carrying
  the old markup under both themes. `Logo` carries no data attributes now.
- **The native shells were showing Capacitor's placeholder** (a blue X on
  white) and a white web view before the page painted. All 14 launch images
  (iOS imageset, Android drawables) are plain black at their original sizes,
  the iOS storyboard background is black, Android 12+ gets
  `windowSplashScreenBackground` black, and `capacitor.config.ts` sets the web
  view's `backgroundColor` to black. **None of that reaches a device until
  `npx cap sync` and a native rebuild.**

Verified in the DevTools browser against the dev server, with motion forced on,
by sampling every frame and by pausing the timeline at chosen moments (a
temporary hook, since removed): 112 frames in 1.87s at 390x844 and at
1440x900, the word settled at 1.40s, no dot visible before the landing, the
hero's entrance starting at 1.53s, Ink, Stone, Ticket and Brutal checked, no
console errors, `tsc` and `eslint` on the changed files clean. **Not verified:**
a real phone, an installed PWA, and the native launch screens, which need a
rebuild.

### DONE: The front door, in one language, and Arcade is gone (2026-10-26)

**Its look is superseded by the Style 2 Bold rebuild (2026-12-03, above):**
the black and orange kit, the dot field, the arch and the hand headlines
described here are gone. The flow (hero, install, tour, send-off) and the
traps below still hold.

A signed out visit is now: the **hero** (`components/front/Hero.tsx`), the
install offer on a phone, a four chapter **tour** (`components/front/Tour.tsx`),
then a **send-off** into sign in. Signed in still goes straight to the
dashboard. The spiral notebook (`Welcome`, `onboarding/Onboarding`, everything
in `components/entry/`) is deleted. Three directions were mocked on a design
canvas first (claude.ai/artifact/1gTDpxzgYMaLtZjVpgs6eR): A's dealt phones with
C's giant wordmark behind them.

**A first build set every chapter in a different look ("the rooms") and was
rejected**: a way in has to read as one place. All Ink was then stopped as too
plain. So the whole way in speaks **one language, `front/kit.tsx`**, the house
style: true black, one orange used as a fill, a heavy
lowercase display line followed by a second line in the hand, mono eyebrows,
receipt cards, pills, a Bayer dither `DotField`, and an arch at the end. **Its
colours are fixed, not theme tokens**: the look chapter changes the app's
tokens live, and that must not repaint the tour. `rooms.ts` and `RoomFrame`
are deleted.

**The ground is `#000000`, and a warm near black was tried and reverted.**
`#0b0a08` with an orange glow behind the hero's phones was reported from a
phone as the hero no longer being black but "some sort of gradient": on OLED
it is a lit, tinted backdrop. The glow is gone too. The dot field stays in the
tour and the install offer (asked about directly, the answer was leave it).

- **The hero is the README banner made to move.** "skipp" set enormous like a
  masthead, with three real screenshots (Brutal attendance, Ticket home, Ink
  home, in `src/assets/front/`) dealt up in front of it, sides first, then
  floating. **The phones cover the lower half of the word on purpose**: a
  masthead reads from the top halves of its letters. On a desktop the word and
  the fan drift apart under the pointer. **The hero has no dot field, on
  request.**
- **The hero appears on every signed out visit.** `skipp.seen-welcome` is gone;
  `app/page.tsx` holds a `step` (`hero`, `install`, `tour`, `signin`) that
  starts at the hero. `skipp.seen-intro` only decides whether "get started"
  plays the tour again or goes to sign in.
- **Every page has a way back.** `BackButton` sits top left on the install
  offer and every chapter (chapter one goes back to the hero), and sign in has
  one before the logo.
- **The hero waits for the launch.** `lib/launch.ts` is a one shot signal the
  splash fires as it starts to lift (`markLaunchLifted`), with a fallback timer.
  Without it the whole entrance played under the overlay.
- **Four chapters**: what it is, your password (it scrambles into a cipher, the lock pops, and a packet
  runs phone, Skipp's server, SRM portal), the dev (an ID card dropped on a
  lanyard, labelled THE DEV on request, with LinkedIn, Instagram and GitHub from
  `lib/creator.ts`), and your look. **The skip demo was dropped** because it was
  not in the chapter list the user gave; it is in git history.
- **Chapter one is "the portal, stripped"**, chosen over two other concepts
  after four receipt cards were reported as not creative enough. A cramped copy
  of the portal's nine column attendance table loads, an orange marker strikes
  every row, the rows drop out of the window, and three answers are left set
  big: 85.3% attended, 8 to attend for the one subject below the line (in the
  orange, because colour marks trouble), and the next class. **The answers
  are `predict()` over exactly the rows in the table**, so the figures cannot
  disagree with it. **The chapter is RENDERED as its ending** (answers, no
  portal) and `gsap.set` turns it back to the start before first paint, so a
  story that never plays, or reduced motion, leaves the answers and nothing
  half hidden. The answer rows are each painted black, not their column: on a
  laptop the outlined numeral ran through the figures, and a painted column
  would sit over the portal and black it out mid story.
- **Look order, everywhere: Ticket, Brutal, Terminal, Register, Clay, Stone.**
  `THEMES` holds that order and Profile, the look chapter and the README palette
  follow it. Ink leads the skins.
- **Arcade is removed for good, on request**: the theme, its masthead title,
  both pixel fonts (Press Start 2P, Silkscreen) and its markers (`data-short`,
  `data-margin`, `--hearts`, `data-unit`). `LEGACY_THEMES` sends `arcade` and
  `handheld` to Terminal, the nearest structural look. **The Arcade and
  Handheld entries further down describe code that no longer exists.** That
  leaves 21 looks: six full looks and fifteen skins.
- **The send-off** (`front/SendOff.tsx`). "let's go" on the arch grows the
  orange out of the button into a full screen circle, sign in mounts underneath
  once it is covered, "let's go." is written on in the hand with a swash, and
  the field lifts away. It lives in the PAGE, not the tour, because it has to
  outlive the tour, and the page renders it in a fixed slot so the step change
  cannot remount it. Reduced motion fades it. Measured: circle 0 to 820px in
  0.8s, sign in mounted at 1.0s, overlay gone at 3.0s.
- **A tap during a chapter move finishes the move rather than being dropped.**
  `next` used to be locked until the move's timeline completed, so a quick
  second tap did nothing, and in a browser pane that draws no frames the lock
  never cleared. `go()` calls `progress(1)` on the running move. Verified:
  three taps 120ms apart land on chapter four with one layer left.
- **No eyebrow above any headline on the way in**: the chapters' "01 · WHAT
  IT IS" and friends, then the install offer's "BEFORE YOU START", both removed
  on request. `Eyebrow` is gone from the kit.
- **Every clip that letters rise out of needs room on every side, measured
  against the glyphs, not guessed.** `Rise` gives each word 0.25em: Caveat draws
  well past its own advance (the "?" by 0.18em, the "f" by 0.21em), so 0.1em
  still cut "this?". The hero wordmark's clip has 0.08em at the sides because
  its -0.065em tracking makes each letter's box narrower than its glyph, which
  was taking the right edge off the orange p. Both are pulled back out with
  negative margins, so nothing moves. Checked by measuring every glyph's ink
  (`measureText`) against its clip on all four chapters and the hero.
- **The chapters scroll on one axis only** (`overflow-x-hidden`): the outlined
  numeral hangs 12px off the right edge, and a vertical scroller also scrolls
  sideways unless told not to, so every chapter could be dragged 12px.
- **`short:` is a variant** (`globals.css`): under 720px tall and under 1024
  wide. Second paragraphs drop and objects tighten, so every screen fits
  375x667 with nothing to scroll.
- **No entrance hides anything in CSS.** All of it is `fromTo` in a context, so
  a reveal that never runs leaves the page readable.
- `usePaintChrome` (`front/chrome.ts`) paints the bar and canvas for the way in
  and hands back through `setTheme`.
- **A note for anyone testing this:** the DevTools MCP's Chrome now reports
  `prefers-reduced-motion: no-preference` (the older notes say `reduce`), so
  force whichever one you mean with an `initScript`. And a `location.reload()`
  from a page does not rerun the `initScript`; navigate instead.

Verified in the DevTools browser at 390x844, 375x667 and 1440x900, with both
motion settings forced: hero (no canvas on it), install offer and its back
button, all four chapters fitting with nothing to scroll, the ID card, the
cipher, picking a look applying the theme and swapping the phone while the tour
keeps its own colours, the send-off into sign in, sign in's back button
returning to the hero, 0 elements left hidden under reduced motion, every tap
target at least 44px, no horizontal overflow, no console errors, `tsc` and the
changed files' `eslint` clean. **Not verified:** a real phone, an installed iOS
app, and Chrome's native install button (it only appears when the browser fires
`beforeinstallprompt`).

### DONE: Register and Ticket are hand-drawn, and the boxes became a register (2026-10-26, later)

Reported: the attendance cells were confusing ("each cell is 1%", twenty 5%
cells per subject), and every screen but Home and Attendance read as a skin.
Asked for, in so many words: Gen Z, hand-drawn, not AI made. Chosen with the
user: keep the idea of showing classes went and missed, doodled accents rather
than a full sketchbook, in both looks.

- **The cells are gone. Each subject is a mini pen-drawn bar plus one line of
  words** (`HandBar compact` in `components/looks/hand.tsx`, then "went 25 ·
  missed 3"). The drawing shows the distance to the line, the words give the
  counts. A row of tallies, crosses and dashed rings was built first and
  REMOVED on request as hard to read: a count you have to count off a row of
  marks is not an answer. Do not bring the tallies back.
- **The term is one pen-drawn bar** (`HandBar`): a hand-drawn outline, hatched
  in to your percentage, the 75% line drawn across it as "the line", and an
  arrow saying "you're here" at your mark. The note hangs left of the arrow
  past halfway, or it ran off the column.
- **The hand never sets a figure.** Caveat has no tabular figures, so notes are
  words ("you're here", "the line", "finally"), and `--text-note` and
  `--text-note-sm` are their only sizes.
- **Every shared screen gets doodles through CSS masks** at the end of
  `globals.css`: handwritten section labels, pencilled rules, holidays
  highlighted, optional classes scratched out, your name highlighted, hand cut
  chips. Each mark is a mask over a token fill, so it takes the look's colours.
  `data-name` (Profile) is the one marker added for it.
- **REMOVED ON REQUEST, the same day; do not add back:** the key row
  (went / missed / can skip / must attend), the three count boxes under the
  bar, every marker underline (section labels, headings, scores, the filter,
  Register's masthead, which has its cyan cell back), the mood notes ("you're
  chilling" and friends), the circled poster figures and circled today, and
  "you're here" on Schedule. **Then asked back, alone:** "you're here" written
  beside today on the Calendar (`data-today`), with no circle; the underline
  stays.
- Verified at 390x844 against `?fixture=1` in the DevTools browser: Home,
  Attendance, Marks, Calendar and Schedule in Register, and Attendance and
  Schedule in Ticket. No overflow, `tsc` clean, changed files lint clean.
  **Not seen:** the scratched out optional class (the fixture has none), a
  real phone.

### DONE: Register and Ticket, the two composed looks (2026-10-26)

Two new full looks in Profile; Ink stays the default. **Register** is cyan on pale
cyan paper in Bricolage: the class register itself. **Ticket** is orange and black
on cream in Unbounded (`preload: false`): passes with stubs. Both were designed on
a canvas first (claude.ai/artifact/5grye1gWjFBMnkVLL9dEs7) after a Zenith and
OneClick style pass was rejected as reading like a Samsung product.

- **They are the first looks that change COMPOSITION, not only CSS.**
  `useComposition()` in `lib/theme.ts` returns `register`, `ticket` or null, and
  Home and the ready state of Attendance render `components/looks/*` for those
  two. Every other screen stays shared and is restyled through the usual markers
  at the end of `globals.css`. Loading, gated and error states stay shared too.
- **Home's derivation moved to `lib/home.ts`** (`useHomeData`, `buildCover`,
  `greeting`), so the three Homes cannot disagree about which class is next.
- **Two accents per look, on purpose.** `--color-accent` is the dark one
  (`#087189`, `#b03f05`) because the accent is also text, and the loud fill fails
  contrast as text on a light page. `--look-loud` is the bright fill and is only
  ever a fill.
- **Register's cells are counts, never a timeline.** The portal reports how many
  classes were missed, not which, so the term grid fills attended cells first.
  One cell per class up to 180, then 1% each. Subject strips are twenty 5% cells
  with the gap after the fifteenth, so the 75% gap lines up down the page.
- **Ticket's rows are passes** through `[data-surface]::before/::after` notches.
  `Button` now carries `data-variant`, so Ticket can fill the primary action in
  the loud orange. Both tab bars name their tabs from `aria-label` via `::after`.
- Verified at 390x844 against `?fixture=1` with no backend running, so no
  sign-in was spent: Home, Attendance, Marks, Schedule, Calendar and Profile in
  both looks, no horizontal overflow, no console errors. The onboarding theme
  chapter still fits 375x667 with seven looks (0px over, every pill 44px).
  `tsc` clean and changed files lint clean; the 7 lint errors left are in
  `SessionContext.tsx` and `ImportAttendance.tsx`, untouched here. **Measured in
  the DevTools browser**: the built-in pane was hidden, which means zero rAF and
  a launch overlay that never lifts. **Not verified:** a real phone, the desktop
  side rail, and the leave planner sheet in either look.

### DONE: Attendance and Marks are under maintenance (2026-10-05)

The scraper stopped returning attendance and marks, so both screens show
`components/MaintenanceView.tsx` instead of trying. **The switch is
`lib/maintenance.ts`**: set a section to `false` once it reads again and the
screen's normal states return on their own. The page files wrap their real
screen (`AttendanceScreen`, `MarksScreen`) so the early return never skips hooks.

The screen keeps its poster figure, ghosted at 30%, with each digit spinning
like a reel that tries to land, holds, and gives up, under two strips of
`watch` hazard tape whose lettering crawls. The ghost must never be readable as
a real figure: it never settles, it sits behind the tape, and under reduced
motion it parks on mixed digits rather than zeros. A status board lists what
works and what is being fixed, and the one action goes to Schedule. The import
action is deliberately not offered while a section is down.

Verified at 390 against `?fixture=1` with the backend down (no sign-in spent),
in Ink and Paper: reels running, no horizontal overflow, `tsc` and `eslint`
clean. Not seen on a phone.

### DONE: Tabs switch, they no longer slide (2026-09-19, later)

Reported as laggy on every device, tap and swipe alike, after six passes of
tuning the push. Chosen with the user: **an instant switch with a short fade**,
like a native tab bar. The full screen slide is gone; do not rebuild it unless
asked. The older entries below that tune `PAGE`, the parallax and the snapshot
describe code that no longer exists.

- **No snapshot.** `captureOutgoing` no longer clones `main` into the body (a
  full DOM copy and a fresh raster on the tap frame). It records the direction
  and, for a swipe only, carries the dragged screen on 40px and fades it to 0.3
  (not 0, so a slow route commit never shows a blank page).
- **`pageIn` fades `main` up from a 14px nudge** in the direction of travel,
  0.2s `power3.out`, `force3D`. `main` carries `will-change: transform, opacity`.
- **Screen entrances settle on a tab change.** `revealIn`, `revealRows` and
  `countTo` read `settleEntrance()`, so the page fade is the only entrance and
  nothing trickles in afterwards. They still play on the first arrival after
  launch. **The flag is held open 600ms past `pageIn`** because the route's page
  content commits a frame or more AFTER the shell sees the new pathname: cleared
  in `pageIn`, every Attendance row still faded in on its own.

Measured at 390 with 4x CPU throttle against `?fixture=1`: the new screen's
content lands on the same frame as the route change with zero hidden elements,
the fade completes in ~170ms, frame times equal the idle baseline, and the swipe
follows, carries on and hands over with one long frame (the route commit). The
~200ms from tap to route commit is dev mode Next rendering at 4x; not measured on
a production build or a real phone.

### DONE: The masthead title is handwritten (2026-09-19)

Reported as the screen name ("ATTENDANCE", an 11px small caps label) being too
small to read. It is `components/MastheadTitle.tsx` now: the screen name written
in the notebook's pen (`--font-hand`, Caveat 700, which was already loaded) at
the new `text-scrawl` token (34px), lowercase and level, with a single accent
swash under it.

**The first pass was 40px and tilted -2 degrees, and on a phone it did not
fit**: the tilt lifted the end of the word into the top of the bar and shaved
the ascenders, and the glyphs filled the bar so fully the swash was squeezed.
At 34px and level, measured with a 59px notch inset, the ink runs 74 to 97
inside a bar of 59 to 115 and the swash ends 7px clear of the bar's foot. Home's title is still the date ("sat, sep 19").

- **It is written on each time the screen changes**: a left to right
  `clip-path` wipe paced by the word's length, then the swash drawn with
  `pathLength={1}` so no path has to be measured. The tween sets its own start
  state and there is no CSS hiding rule, so a skipped or reverted animation
  leaves the title visible. Reduced motion skips it.
- **It fits the existing 56px bar**, so `ScrollEdge` and everything measured
  against the masthead are unchanged.
- **Each full look has its own title** (`lookFor()` in the component, drawn by
  the `[data-mt]` block at the end of `globals.css`); Ink, the skins, Paper and
  Sand keep the hand:
  - **Brutal**: the hand in `accent-ink` on a strip of accent tape with a 2px
    border and a hard 3px slab, tilted 1 degree. The tape lays down, then the
    word is written on it.
  - **Stone**: Geist 800 in `text-1`, flat, struck a letter at a time with a
    `steps()` wipe, then a `--ms-screen` bar. **A carved version (near black
    groove, lit lower lip) was built twice and reported as black and
    invisible on a phone**: a groove on a dark wall is darker than the wall,
    so engraving cannot read there however strong the lip. Do not retry it.
  - **Clay**: Fredoka 700 (`--font-puffy-src`, `preload: false`, so only Clay
    fetches it) in the accent, with stacked shadows for thickness, and it
    squishes up from a flattened blob on `elastic.out`.
  - **Terminal**: `~/attendance` in Geist Mono, typed a character at a time
    straight into the text node (restored in full on cleanup, since a revert
    restores styles, not text), with a block cursor blinking on `steps(1)`.
    Home's date becomes `~/sat-sep-19`.
  - **Arcade**: Press Start 2P in the screen's ghost colour. The chomper runs
    along a row of pellets on one linear clock with the word's clip, so the
    word is what it leaves behind. The page's `font-size-adjust` is turned off
    for the title, or it would shrink back to a caption. **The halo is 3px and
    nothing wider**: a 16px bloom smeared the pixel strokes, which is the blur
    this theme has been reported for three times. Dots and chomper REST hidden,
    so a skipped entrance leaves only the word.
- **Theme switching is live** through `useTheme()`, and the title is keyed by
  look so one look's markup is never reconciled into another's. Setting
  `data-theme` by hand in a test does NOT notify it; go through `setTheme` or
  reload.
- `revealWord` in `lib/motion.ts` had no other caller and was deleted.
- **The swash is accent coloured on a screen that may also have an accent
  button.** That bends the one accent per screen rule, on request.

Verified at 390 against `?fixture=1` in every look: each title sits 8px or
more clear of the bar's top and bottom, the typing, the chomp (dots, word and
chomper measured at the same 62.8% at one instant) and the squish all run,
Home's date fits in Arcade (ends at 222px of 390), no horizontal overflow,
`tsc` clean. Not seen on a phone.

### DONE: The haze was Arcade's own glass, and it was LIFTING the black (2026-09-16)

Third report of "blur at the top", after the scroll fade and the profile ring
had each been fixed and each been the wrong answer. This time the screenshot
came with the band circled: the masthead strip, on an unscrolled page.

**Measured rather than guessed, by sampling pixels.** The page was rendered at
390x844x3 against `?fixture=1`, screenshotted to a file, and the background
level of every row read with `sharp` (the 25th percentile pixel of each row, so
text and glyphs cannot skew it). With the CRT overlay on, the background of the
whole screen measured **2.4/255**; with `body::after` disabled it measured
**0**. The bottom edge additionally carried **12/255 of blue**, from the
vignette being tinted `rgb(0 0 40)`.

**So the app's black had stopped being black.** On an OLED phone that is the
difference between a pixel being OFF and being on, and the strip the system
paints behind the status bar is still true black, so the film's edge shows as a
haze exactly where the masthead begins. That is the band that was circled, and
it is why it survived two correct fixes to two different things.

**THE GLASS ONLY EVER DARKENS NOW.** Scanlines drawn in white at 2.8% lift
every dark pixel and do nothing to a lit one; a real cabinet's scanlines are
the gaps BETWEEN lit lines, so they can only subtract. They are
`rgb(0 0 0 / 0.22)` and the vignette is pure black. Measured after: background
**0,0,0** across every band at the top, and on a lit glyph every third device
row now drops **245 to 191**, where before it was 245 flat. The texture moved
onto the pixels that have something to lose.

**0.22, and the first attempt at 0.38 is why that number is written down.** At
0.38 the same measurement read 245 to 152, which looked like venetian blinds
across the countdown figures: on a screen whose whole complaint has been
"blur", striping the biggest type is the wrong trade.

**The rule worth keeping: an overlay over a black app must be subtractive.**
Anything additive, however small, is visible as a film precisely where the
screen is emptiest, and it will be reported as blur rather than as brightness.
Check it by measuring the background level of a row, not by looking at it.

### DONE: The masthead is solid again, and the fade is a short tail (2026-09-15)

Reported as the top blur being too much and smudging the profile mark, in
every theme. **Both halves were one element.** `ScrollEdge` was a single
gradient 34px taller than the 56px bar, opaque only to 40% of its height, so
it stopped being solid about 36px down, which is the lower half of the bar.
The profile tile is a translucent accent tint (`bg-accent/12`), so scrolled
text showed THROUGH the tile and read as a smudge on it. The same long,
heavy ramp also dimmed the first line of content under the bar.

It is two pieces now: an opaque strip exactly the height of the bar, and a
20px tail below it fading from 80%. Measured scrolled 270px on Home: strip 0
to 56, tail 56 to 76, profile tile 10 to 46, wholly on solid. The strip paints
`bg-[var(--color-ink-0)]` rather than `bg-ink-0` on purpose: Stone and Paper
attach their textures to `.bg-ink-0`, and the masthead has always been flat.

**The general point: anything translucent in the masthead needs the masthead
behind it to be opaque.** A gradient that is "mostly solid" behind a tinted
control is not solid.

### DONE: The haze was the profile ring, and Arcade got switched on (2026-09-15, latest)

**The "blur at the top" survived the ScrollEdge fix because it was never the
fade.** Reported again from a real iPhone, with screenshots taken at the very
top of the page, where ScrollEdge is at opacity 0. The haze was
`ProfileMark`'s ring: it rested at 35% opacity, 16% larger than the tile, so a
faint second circle sat just outside a tile that already has its own
translucent edge. On black with a bright accent that reads exactly as a glow
or blur. It rests at opacity 0 now and only appears, crisp, while pressed.
**When a symptom survives a verified fix, check whether the screenshot was
even in the state the fix addresses**: scroll position zero ruled ScrollEdge
out at a glance.

**Arcade was reported as "fine but plain and dull".** Everything was correct
and nothing was lit. A cabinet is a glowing screen behind glass whose
characters never stand still, so four additions, all CSS except one marker:

1. **The glass.** Scanlines plus a vignette on one `position: fixed`
   `body::after` at z-45: above page and tab bar, below sheets (50) and the
   launch (100), `pointer-events: none`. Fixed means it never repaints on
   scroll.
2. **Neon.** Walls, section rules, the tab pill and the action carry static
   glows (they rasterise once). The big figures glow, and ONLY
   `.text-poster` / `.text-display`: a glow on body copy is just blur. **And
   not the countdown's ghosted second unit** (`text-text-1/30`): the first
   screenshot showed a glow round 30% text smeared under the crisp unit
   above it, which is precisely the blur being fixed elsewhere. Home's
   day-order numeral is a neon maze outline (`data-do-numeral`,
   `-webkit-text-stroke` plus `drop-shadow`); the filter sits on a static
   child while GSAP moves the parent, so it travels on the compositor.
3. **Nothing idle.** The meter chomper chomps (a two-frame `background-image`
   swap on `steps(1)`), power pellets flash, the ghost in a short row's wall
   bobs, and **on a subject below the line a second ghost chases the chomper
   down its own meter**: the verdict drawn as a scene. Plan a leave has a
   chomping chomper in front of it. Every moving part is 14 to 22px, so a
   frame change repaints a thumbnail, and all of it is off under reduced
   motion.
4. **Each screen is a ghost.** `--screen` from `body:has(a[aria-current])`,
   Stone's device: Home chomper yellow, Marks pink, Attendance cyan, Schedule
   orange, Calendar pale blue. It colours the tab pill, the travelling dot, the
   open tab's icon and the section-label dot. **Identity only**: health is
   still uncoloured, trouble is still red, and the one action is still yellow.
   Red is deliberately no screen's colour.

Verified at 390 against `?fixture=1`: every animation reports running with
reduced motion off, ring opacity 0, the chaser present on the short row, no
horizontal overflow, `tsc` clean. **Not measured: frame cost on a real phone.**
The scanline layer is the part to suspect first if scrolling ever reads as
heavier in this theme, since it composites over everything.

### DONE: Arcade replaced Handheld (2026-09-15, later)

The green four-shade LCD was reported as boring olive and replaced, on
request, with a black maze-cabinet look: blue double walls with rounded
corners, a yellow chomper, peach dots, the same two pixel faces. **Deliberately
not named or drawn as any licensed game**: the ask was a Pac-Man theme, and
Skipp is a public app, so it is the genre (black maze, chomper, dots, a generic
ghost) rather than the trademark. Do not rename it or copy a character roster.

Chosen with the user, one question each:
- **Skips are lives**, spare chompers under the Margin figure (was hearts). At
  zero an outline chomper blinks.
- **The meter is a trail of twenty dots**, eaten up to your percentage with the
  chomper at the edge, and **the 75% line is a power pellet.** The eaten stretch
  is the fill painted in the row's own ground over the dot pattern, and it
  still snaps down to whole 5% steps, so the chomper always stops between two
  dots.
- **Below the line, the row's walls turn red** and a ghost sits in a gap cut in
  the top wall. This brings the theme back inside the colour rule; Handheld had
  to invert because it had no colour at all.

`LEGACY_THEMES` maps `handheld` to `arcade`, so a device already on the old
theme keeps a structural look instead of dropping to Ink. Everything below
about Handheld's font measurements, the `round()` snapping, `--v`, `data-unit`,
`data-short`, `data-margin`, the hidden-not-shrunk label and the onboarding and
Profile grids still applies to Arcade unchanged; only the palette, walls,
lives, trail and trouble treatment are new. The ghost label reads "Level".

**The eaten stretch keeps a faint corridor line**, and that was found by
looking, not planned. Pure arcade logic says an eaten dot vanishes, and on
Home at 87% that left the meter as a blank strip with three dots at the far
right: the length, which IS the measurement, had nothing drawn along it. The
fill now paints a 2px `--color-line` stroke along its middle over the row's
ground, so the eaten part reads as a corridor already travelled.

**Verified** against `?fixture=1` with the backend down, at 390: Attendance
(red walls and ghost on the short row; fills 67.86% to 65, 89.29 to 85, 90.63
to 90; power pellet centred at 75.0 on every row; five lives 82px, six 99px),
Home ("Level" under the numeral, trail with corridor), Schedule (10px maze
walls, no target under 44px), Calendar (holiday in cyan, today in yellow,
term trail with corridor), Marks and Profile (Arcade's tile spanning both
columns). No horizontal overflow on any of them; `tsc` clean, `eslint src` no
new warnings. The onboarding theme chapter, signed out at 375x667, fits with
0px over, no name cut and no target under 44px in Ink, Brutal, Clay, Terminal,
Stone and Arcade. **Not verified:** a real phone, the desktop side rail,
sheets, and 320px (Handheld was checked there; Arcade's walls are 2px thicker
each side).

### DONE: Handheld, the fifth full look (2026-09-15)

A four-shade green pocket-console LCD. Chosen from a shortlist (Register, OMR
sheet, Blueprint, Metro, Riso, then retro and graffiti directions) because it
is the one where the gimmick IS the data: **classes you can still skip are
already lives, so the margin is drawn as hearts.** A graffiti roller shutter
("Shutter", dark painted metal with stencil and stickers) was mocked up
alongside it and then **dropped on request (2026-09-15). Do not build it
unless asked.**

**NO COLOUR, AND THAT OBEYS THE COLOUR RULE rather than breaking it.** Trouble
is marked the way the hardware did it: the row INVERTS. `data-short` on the
Attendance row redefines the ink tokens on that element, so every utility
inside it flips at once (figure, meta, meter cells, tick, gaps) and nothing
has to be restyled one by one. Every state token sits on the same dark ink;
the words already carry the verdict in every theme.

**THE FONT SWAP IS GATED ON `font-size-adjust: cap-height`, and that is what
made a pixel face possible in a columns-of-figures app.** Measured with
canvas: Press Start 2P is 1.0em a digit with a 1.0 cap, Silkscreen 0.73em a
glyph with a 0.625 cap, Geist 0.57em a digit. Unadjusted, every figure would
be 75% wider. Normalised, figures (`.tnum`, cap 0.55) come out 0.55em a digit,
which is Geist's width, so **no screen was re-laid out for this theme.** Names
(cap 0.52) come out about 0.61em. A browser without cap-height support keeps
Geist and still gets the palette and structure: a plainer Handheld, never a
broken one. Both faces are `preload: false` in `layout.tsx`, or every student
downloads two pixel fonts on every launch for a theme almost nobody runs.

**The first cap value was wrong and the measurement is the useful part.** At
0.62 for names, 14 of the 16 single line titles on Attendance truncated,
"Computer Networks" included. At 0.52, and with `main .truncate` allowed to
wrap in this theme only, none are cut: a course name is what you scan for.

**THE METER IS TWENTY CELLS, EACH 5%**, so the 75% tick lands exactly on a cell
boundary. Three pieces:
- The fill SNAPS DOWN to whole cells with `round(down, var(--v), 5%)`, because
  a part-lit cell is not something an LCD segment can be. CSS cannot read an
  inline width back, so `TrackRule` now also writes `--v`. Gated on
  `@supports`: an unsupported `round()` with a `var()` in it is invalid at
  computed time and would collapse the fill to zero width. Measured at 320:
  67.86% draws as 65, 89.29 as 85, 90.63 as 90, tick at 75.0 on every row.
- The gaps are painted OVER the fill in the page colour by `::after`, not cut
  from it, so the fill needs no pattern and cannot fall out of step.
- The tick is re-cut for the 10px bar (Stone's recorded trap: a tick placed for
  a 2px bar hangs above a taller one).

**A pre-existing layout bug surfaced here and is worked around, not fixed.**
`TrackRule` carries `bleed` AND `w-full`, and the page's own notes already say
those fight: the meter shifts left by the gutter without widening. A hairline
hides it. A row of cells does not: the masthead bar started at the screen edge
and stopped short on the right. Handheld zeroes the margins. **Every other
theme still has the shifted hairline**; it wants a decision about whether
masthead meters are meant to bleed at all.

**Hearts are CSS, not markup.** `data-margin` plus `--hearts` on the figure's
wrapper (Attendance rows and masthead), drawn by `::after` as a repeating SVG
tile, capped at ten because the number beside them is still the figure. At
zero, one empty heart blinks: the only looping thing in the theme, and off
under reduced motion.

**Day orders are Worlds**, on Home's ghost label only, which is aria-hidden.
**`font-size: 0` does NOT hide text under `font-size-adjust`**: Chrome
computed 0px and still painted "DAY ORDER" in an 89 by 15 box beside
"WORLD". The label goes `visibility: hidden` and the replacement is laid over
the same box instead. Anything else that swaps text by zeroing the size will
hit this in this theme.

**A unit set beside pixel figures has to take the figure face.** In
Silkscreen the "%" rendered as a stray glyph. `Amount`'s unit and Home's
separate "%" span now carry `data-unit`.

**Two collisions every card theme hits, answered the usual way:** holidays
take the darkest ink (`safe` is dimmer than a working day here, Mono's
problem), and optional classes dash the card edge. Quiet text buttons are
excluded from the offset shadow, or every "Skip" becomes a slab.

**A fifth look broke two grids.** Profile's two column tiles left Handheld
alone in a row, so an odd last tile spans both columns. The onboarding theme
chapter had been trimmed to fit four stacked pills at 375x667 and went 102px
over; the looks are a two column grid now (last one spanning), swatches
tightened so names fit, and the chapter gap went 12 to 4px. That last number
was found in two steps: at 8px Brutal was still 8px over (its borders and
offset shadow make the preview taller) and "Terminal" was cut in its own pill
under the two wide faces, so the pill padding went `px-3` / `gap-1` as well.
Measured after at 375x667 in Ink, Brutal, Clay, Terminal, Stone and Handheld:
**0px over in all six, no name cut, no target under 44px.**

**Verified** against `?fixture=1` with the backend down, so no sign-in was
possible: all six screens at 390, Home and Attendance at 320, no horizontal
overflow anywhere, no tap target under 44px on Schedule, `tsc --noEmit` clean,
`eslint src` no new warnings. **Not verified**: a real phone, the desktop
side rail (`SideNav` was not checked for `data-nav-pill`), sheets and the
leave planner, and GSAP motion, which stays smooth rather than stepped (the
mock promised stepped motion; it is not built).

**Known and left:** body copy in Silkscreen is readable but tiring in long
paragraphs (Profile's notification note), and the onboarding deck's Skip
control picks up the pixel face because it inherits `--font-sans`, which
Terminal's mono already did.

### DONE: Paper is stock, Sand is sand, Gold is yellow (2026-09-07, later)

Three named themes were not the thing they were named after.

**PAPER WAS SCREEN WHITE, and the tell was the hue, not the level.** Its page was
`#ffffff` and, more to the point, its greys ran `#f6f6f7`, `#efeff1`, `#e3e3e7`,
all faintly BLUE. A cool grey ramp is what a monitor looks like; paper is warm.
The ramp is warm now (OKLCH hue 85 at very low chroma) and the page is `#fefbf5`.

**And it has real grain**, `public/textures/paper.webp`, built by
`scripts/make-paper.mjs` and painted the way Stone paints its wall.

**This one is SYNTHESISED where the wall had to be a photograph, and the
distinction matters** because this file records at length that answering a
photograph with procedural noise is a mistake. That lesson does not apply here:
there was no reference image to match, and paper grain genuinely IS a noise field
(randomly laid fibre) rather than a particular object. It also means no stock
licence, which the wall still has hanging over it.

**THE HARD PART IS RESTRAINT, WHICH IS THE EXACT OPPOSITE OF STONE.** Stone
needed RANGE, roughly `#232322` to `#6e6e68`, because a dark ground swallows
texture. A light ground shows everything, and grain loud enough to register on
charcoal reads as dirt or as JPEG rot on a white sheet. The tile lives inside
about 27 code values, stdev 2.5.

Four things it needed, each found by rendering it rather than by reasoning:

- **The coarse mottle is kept deliberately weak** (0.16 against the fibre
  scales' 0.30). At 0.42 it drew a soft blotch across the sheet, which does not
  read as paper at all, it reads as **uneven lighting**, and this app already has
  a theme where the light is the point.
- **THE TILE'S MEAN IS NORMALISED, or a texture is just a tone change in
  disguise.** The tone curve alone left the average at 240, so multiplying it
  into the page darkened Paper by 5.7% overall and the sheet came out visibly
  duller than the colour its own token names. Shifted to a mean of 249.5, the
  fibre depth survives and the page colour comes back.
- **The rest of the ramp pays for the grain.** The texture multiplies the PAGE
  and nothing else, because a card is its own sheet and stays smooth. At the
  designed values a card and the page therefore ended up within half the intended
  separation and the cards effectively vanished, so `ink-1` and everything above
  it are pulled down 0.008 in L. `ink-0` is the token; what you see is `ink-0`
  times 249.7/255.
- **`bar` is the COMPOSITED page (`#f9f6f0`), not `ink-0`.** The grain does not
  reach the status bar, so `ink-0` there paints a brighter strip above a duller
  page. Same rule Stone needed, for the same reason.

**It is ONE LOSSY GREY CHANNEL MULTIPLIED IN, not an RGBA overlay, and that is a
16KB versus 243KB decision.** The obvious build puts the deviation in an alpha
channel, and it was built that way first: **WebP encodes alpha LOSSLESSLY
whatever `alphaQuality` says** (measured, 70 and 82 produced byte-identical
files), and per-pixel grain is the least compressible thing there is. The RGBA
tile came out larger than the entire wall photograph. Multiply only darkens,
which is the right one-way door: paper is subtractive, a clump of fibre blocks
light rather than emitting any, so a sheet has specks and no glints.

The tile is seamless by construction rather than by blending: the mottle is value
noise sampled on a **wrapped** lattice, the fibres wrap when they cross an edge,
and per-pixel grain tiles for free since independent samples have no correlation
to break.

**SAND WAS COMPETING WITH PAPER FOR THE SAME JOB.** `#faf6ef` is off-white with a
hint, and its own comment called it "warm paper", so warming Paper up would have
left two themes doing warm paper.

**THE FIRST FIX WAS WRONG AND THE MISTAKE IS THE USEFUL PART.** Separation was
bought with CHROMA: the page went to `#f6e3c3`, an R-to-B spread of 51. Reported
as "toooo yellow, old and ugly", and correctly, because **high chroma at that hue
is manila envelope**. It is `#ede6dc` now, spread 17, and it is told apart from
Paper by sitting a clear step DOWN in level (0.046 in OKLab L below Paper's
composited page) rather than by being more yellow than it.

**A modern warm neutral is a DESATURATED one.** That is the rule to keep: warmth
comes from the hue being warm at low chroma, not from turning the saturation up.
Turning it up does not make a colour more itself, it makes it older. The pages
sat at 0.028 apart before any of this, 0.076 with the yellow version, and 0.046
now, which is the right amount for two light themes that are meant to be calm.

**Judged at full-screen scale, not on a swatch.** Four candidates were rendered
as full-width copies of the real Home layout and compared against Paper directly
beneath. The yellow version had passed review as a small card in a grid: a page
colour has to be judged filling a page, because that is the only place a mild
cast becomes a strong one.

**GOLD'S ACCENT WAS MUSTARD** (`#cfb518`). It is `#fee219`, a proper canary.
**This deliberately breaks the contrast band the other accents are held to**,
which is defensible rather than sloppy: it sits at 12.5:1 where the rest sit at 6
to 8, because pure yellow only exists at high lightness and there is no such
thing as a dark bright yellow.

**Moving it fixed something else for free.** `watch` had been squeezed to
`#c27f00` at **4.90:1**, the least legible thing in the whole set, because the
old mustard accent was sitting on top of amber. With the accent gone to true
yellow, `watch` comes back to a real amber `#d5a201` at **6.96:1**.

**The page is still dark and still reads olive rather than gold**, and that is
the chosen trade: a dark yellow IS olive, so the only way to a gold page is to
stop being a dark theme.

Contrast after, on their own pages: Paper `text-3` 3.85 and Sand 3.95, against
Paper's shipped **3.28** for the same token. Every other token on all three
clears 4.5. `tsc --noEmit` and `eslint src` clean. **Judged by rendering the real
tile and the real tokens, not by reading hex, and still not seen on a phone.**

### DONE: The skins became actual colours, and Mono got its own job (2026-09-07)

Two follow-ons from Ink going true black. **Mono was left sharing a page colour
with Ink**, and the fifteen skins were reported as not that big a difference from
one another. Both were measured before anything was changed, and the
measurements are the whole entry.

**THE SKINS WERE NOT SUBTLE, THEY WERE INVISIBLE, and the reason is arithmetic.**
Every skin page sat at 3 to 4% lightness. At that level a 40% saturated purple is
R10 G6 B15: the channels are nine values apart, and the eye reads that as black.
The hue only began to appear at `ink-3`, weakly. So fifteen skins really were one
near-black app with a different coloured dot on it, exactly as reported.

**And the accent hues were clumped.** Measured in OKLCH the eight ran 13, 51, 88,
152, 182, 260, 277, 306. **Azure and Indigo were 17 degrees apart**, while there
was a 78 degree hole between Teal and Azure and a 64 degree one between Gold and
Fern. Even spacing for eight is 45. They are 355, 45, 98, 148, 196, 245, 288, 322
now: worst gap 33, and every name still honest.

**Every ramp is GENERATED in OKLCH rather than written by hand**, and that is the
load bearing decision rather than a tidiness one. Stated in hex or HSL, "the same
lightness" is a lie: sRGB yellow at HSL 50% is roughly twice as bright as sRGB
blue at HSL 50%, so a hand written set of eight can only ever be bold in some
hues and washed out in others. Pages are `oklch(0.245 0.095 h)` and the ramp
climbs from there, so all eight are bold to the same degree.

**Three constraints the generator solves against, and each caught a real fault
when it was added:**

- **The accent sits in a CONTRAST BAND, never at maximum chroma.** Maximising
  chroma was tried first and gave the wide corners of sRGB (yellow, green, cyan)
  a neon slab at 12:1 while blue and pink, which sRGB cannot push nearly as far,
  came out a dim wash at 5:1. Holding every accent to 6 to 8:1 on its own page is
  what makes eight accents read as one set.
- **A state may move, and its rotation is bounded by its FAMILY, not by a fixed
  number of degrees.** A first version capped rotation at 30 degrees and
  cheerfully turned Ember's `risk` into `#e15789`, a pink. **A danger colour that
  is not red is worse than a danger colour that is hard to tell from the
  accent**, so red is penned into hue 14 to 42, amber into 52 to 108, green into
  128 to 192.
- **A state must stay legible on its own page.** Without this the search "solved"
  the warm collisions by darkening `risk` until it hit **2.9:1 on Rose and
  Ember**, which is illegible, on the single most important colour in the app.

**THE dE FLOOR IS CALIBRATED AGAINST WHAT THE APP ALREADY SHIPPED, not against a
number invented for the occasion**, and taking that measurement is what stopped
an afternoon of pointless tuning. Today Ink runs accent-vs-risk at **0.066**,
Sand at **0.041**, Paper at 0.069, Teal accent-vs-safe at 0.078. The floor used
here is **0.15**, comfortably better than ten of the fourteen shipped themes, and
the tightest pair after this work is 0.105.

**That sweep found a real bug: Terminal's accent and its `safe` were the same
hex** (`#3ef08c`, dE 0.000). `safe` paints the holiday numeral and dot on the
Calendar, where the accent already carries today's underline and the selected
date, so on Terminal a day off was drawn in the colour that already meant two
other things, which is precisely the collision the holiday entry below says must
not happen. Terminal's `safe` is a cooler mint now, 0.115 clear of its accent and
still phosphor. **The mechanical check recorded in section 7.5 only ever compared
accent against `risk`**, which is why this went unseen for months.

**Two warm skins are hand-picked and the search could not do better.** On an
orange or a pink page, any red bright enough to stay legible is within about 0.13
of the accent. That is the intrinsic cost of choosing a warm accent, not a
defect: Ember lands at 0.105 and Rose at 0.130, both still well clear of Ink's
shipped 0.066, and both unmistakably red.

Result across all eleven regenerated themes: **lowest contrast anywhere 3.97** (a
light skin's `text-3`, against Paper's shipped 3.28 for the same token),
tightest accent-vs-state **0.105**, closest pair of accents **0.119** where it
was 0.074.

**MONO TOOK THE HIGH CONTRAST JOB.** Its page stays `#000000`, so it is still a
true black theme, but the ramp is lifted hard: cards `#131313` against Ink's
`#0a0a0a`, hairlines `#3d3d3d` against `#262626`. The two are told apart by
MATERIAL as well as by the accent, which matters because an accent is one object
on a screen and the ramp is the whole screen. Its `[data-holiday]` override still
stands: `safe` is `#d0d0d0`, still dimmer than a working day's pure white, which
is the exact inversion that override exists to fix.

**The two light skins had the same fault one step further on.** Bloom's page was
`#fff7f8`, which is white with a rumour of pink in it. Both are properly tinted
now, with `text-3` lifted because the first pass put it at 3.05:1.

**Slate, Paper and Sand were deliberately NOT touched.** Slate is "cool and dim"
and Paper and Sand are the neutral lights: with fifteen skins, some of them being
quiet is the point, and making every one bold would move the "they all look
alike" complaint to a different group rather than answering it.

**Verified by rendering, not by reading hex.** A sheet carrying a real subject
row, meter, card, the three state words and the accent button was generated from
the shipped `globals.css` and screenshotted across all nineteen themes at two
widths. That is worth doing because the Browser pane serves no animation frames
and so cannot reach the app's own screens (see the entries below), but a static
page renders in it perfectly well. **`tsc --noEmit` and `eslint src` are clean.
The skins have still not been seen on a phone.**

### DONE: Ink is a true black now, and a neutral one (2026-09-06)

Reported as the default theme's background not being true black but a light
shade of it. It was: `#08080a`, and on an OLED phone every one of those pixels
was lit to draw a colour indistinguishable from off. `ink-0` is `#000000`.

**The bigger half of the complaint was the HUE, not the level.** The ramp above
the page carried a faint blue cast (`#0e0e11`, `#16161a`, `#1f1f25`, and the
hairlines and all three text levels with it), which is what makes a dark app
read as dark navy rather than as black, and it is far more obvious once the page
beside it is a true zero. Every neutral in Ink is now a pure grey.

**THE STEPS ARE SET IN PERCEPTUAL SPACE, NOT BY EVEN CODE VALUES, and that is
the part worth keeping.** sRGB is steep at the bottom: an even `00 / 0a / 14 /
1e` looks like even spacing written down and is not one. Measured in L*:

| | ink-0 | ink-1 | ink-2 | ink-3 |
| --- | --- | --- | --- | --- |
| before | 2.23 | 4.05 | 7.40 | 11.99 |
| after | 0.00 | 2.74 | 6.32 | 11.26 |

So a card separates from the page by **2.74** where it used to separate by
**1.81**, and the top of the ramp lands within a step of where it always did,
which is what stops "darken the page" from quietly flattening every screen into
one tone. **Naively subtracting the same 8 code values from each rung would have
done exactly that**: it would have taken 1.81 of separation down to about 1.1
and left the first card almost sitting on the page.

Every hairline and text level was re-checked rather than assumed. Nothing lost
contrast: `text-1` 18.22 to 19.26, `text-2` 7.45 to 8.13, `text-3` 3.80 to 4.18,
the accent 6.38 to 6.69, and `line` pulls 15.16 of L* off the page against
12.23 before. A darker ground gives everything on it slightly more room.

**Ink only, on request.** Slate, Terminal and the eight hue skins keep their
tinted pages, because the tint reaching the surfaces is the entire reason those
are different rooms rather than one room with a different dot in it (see the
skins entry). Stone is excluded by its nature: `ink-0` there is a photographed
plaster wall. **Mono was already `#000000`** and stays, so Ink and Mono now
share a page colour and are told apart by the accent (orange against white) and
by whether the state colours carry hue at all.

**Five places hardcode the page colour outside the token, and all five had to
move together** or the app flashes the old near-black on launch: `THEMES` and
`BARS` (the status bar, applied before paint from two separate files),
`layout.tsx`'s `themeColor` metadata, the manifest's `theme_color` and
`background_color`, and `global-error.tsx`, which is hand styled precisely
because the thing that failed may be what supplies the tokens.
`timetableImage.ts`'s fallbacks moved too, though those only apply if a token
read fails.

**The app icon's tile was deliberately left at `#0a0a0c`.** It is not a theme
surface: a pure black tile has no edge against a dark home screen wallpaper.

**Verified**: `tsc --noEmit` and `eslint src` clean, and the live computed
tokens on the running dev server read `#000`, `#0a0a0a`, `#141414`, `#1e1e1e`
under `data-theme="ink"`. **The rendered screens were NOT put in front of a
human eye here**, and that is an honest limit rather than an oversight: the
Browser MCP pane serves zero animation frames (the trap already recorded twice
in this file), so it cannot get past the GSAP launch overlay, and reaching the
authed screens means spending a real portal sign-in against the `SI503` cap.
Look at Home and Attendance on a phone before trusting the card separation.

### DONE: The page turn was switched off, not calmed down (2026-09-06)

Reported as the page flip not happening on a laptop. **It was not happening, and
the cause was `prefers-reduced-motion`.** `turn()` opened with
`if (!el || prefersReducedMotion()) { then(); return; }`, so with the setting on
there was no transition of any kind: the next chapter replaced the current one
between two frames. Confirmed by the user turning the setting off, at which
point the flip appeared.

**This is the third time this exact mistake has been made in this app** (the tab
bar drag, then pull to refresh, now the deck), so it is worth stating as a rule
rather than as an incident: **reduced motion takes the TWEEN away and never the
function.** It means "do not swing a page through three dimensions at me", not
"give me a hard cut", and a cut between two full screens is its own kind of
disorienting. The turn **dissolves** now: opacity only, 340ms, `then()` called up
front so the next page is already underneath. Verified with the setting forced
on: opacity 1 to 0 over 21 frames and **`transform` never leaves `none`** for a
single frame, which is the assertion that matters.

**Then the spread's turn, which was running the whole time and could barely be
seen.** Three measured faults, all spread-only:

- **THE HINGE SAT EXACTLY ON THE VANISHING POINT.** The stage's
  `perspective-origin` computed to `720px 346.5px` (the centre of a 1440 wide
  viewport) and the leaf's hinge computed to `720px 346.5px`, the same point in
  both axes, because on the spread the spine IS the centre of the screen. A
  plane rotating about an axis through the vanishing point cannot keystone, so
  the leaf did not lift or lean, it **squashed horizontally into the spine**,
  which is the silhouette of a door seen precisely edge on and of no page ever
  turned. The eye now stands off toward the page being turned onto (26% for
  forward, 74% for back) and the perspective is shortened to 1150px, since
  1500px across a 1440px pad is very nearly orthographic. **The phone is
  deliberately untouched** and re-measured to prove it: its leaf hinges at
  `x=22` while the eye is at ~195, so it has always keystoned, and it keeps
  1500px and a centred origin.
- **Cream on cream.** The turning face measures `rgb(246,241,228)` against a pad
  of `rgb(246,241,228)`, byte identical, so the only thing separating a moving
  leaf from a still page is a gradient reaching 0.42 alpha at its far edge. The
  faces had to be tinted red and blue before the leaf was unambiguously visible
  in a screenshot. Left alone for now; recorded because it is the next thing to
  reach for if the turn still reads weakly.
- **Over half the turn is a blank rectangle.** The swap fires at 46%, so about
  360ms of the 660ms is the back face, which is featureless by definition.

**Two traps for anyone measuring this again.** The Browser pane runs
`requestAnimationFrame` **zero times** while hidden (measured: 0 in 2.3s), so
GSAP never ticks, nothing animates, and abandoned stages pile up in the body: it
looks exactly like a dead animation and is not. Use the chrome-devtools MCP.
And **GSAP captures `requestAnimationFrame` at import**, so overriding
`window.requestAnimationFrame` later does not freeze a tween, it only freezes
your own sampler. To photograph a frame, stretch `TURN` instead.

### DONE: The sign-in landing was crashing, and the wait got a field (2026-09-06)

**Every sign-in ended on the error boundary.** Not the wait: the LANDING, the
screen that says "Signed in", your name, and your first four numbers. Found
while rebuilding the wait, and reproduced against the **unmodified** file to be
sure it was not newly introduced.

    TypeError: Cannot read properties of null (reading '_gsap')

The exit was written `tl.to([status.current, sweep.current?.parentElement ?? null], ...)`
and by the time that effect runs both refs are null, because `done` flipping is
what unmounts the waiting block and **React detaches a removed subtree's refs in
the mutation phase, before layout effects.** So the timeline was handed
`[null, null]`.

**A bare null target is safe in GSAP and an ARRAY containing one is not.** That
is the whole trap, and it is worth remembering because it inverts the instinct:
measured directly, `gsap.to(null, ...)` logs "target not found" and carries on,
while `gsap.to([null], ...)` throws. So the defensive looking `?? null` inside
an array is exactly what crashed it.

**Filtering the nulls was not the fix**, because it would leave the exit
animating nothing, which is what it had always been doing: that tween has never
once played. `waiting` state holds the block in the DOM past the flip so it has
something to leave with, and drops it when the exit ends. **The two halves are
stacked in one grid cell**, not listed one after the other, or they overlap
during the handover and shunt each other down the page on the exact frames both
are animating. Same device the multilingual greeting uses.

**The wait itself is `components/onboarding/NumeralField.tsx`**, on request: the
old screen was a status line and a hairline with a bar sweeping along it, which
was true and read as a spinner with better manners. Four planes of drifting
figures now stand behind it, in the shapes a student actually sees here
(percentages, day orders, marks out of sixty, class times).

- **Every value in it is invented and nothing counts toward anything**, because
  the one thing a loading screen must not do is imply a progress it cannot know.
  It is weather, not a gauge. The honest sweep stays.
- **Depth needs four things moving together, never one**: a nearer plane is
  larger, faster, dimmer AND going the other way. Change only the speed and it
  is a list scrolling. Measured over 700ms: 36, 16, 8 and 4px, alternating.
- **The nearest plane is the DIMMEST.** A big pale figure sliding past reads as
  close and out of focus; a big bright one reads as the thing you are meant to
  be looking at, and that is the status line in front of it.
- **The field is WIDER than the screen** (`-inset-x-24`). Sized to the viewport,
  four figures were sheared off on the same vertical line at the screen edge,
  which does not read as a photograph bleeding, it reads as text overflowing.
- **The plane's alpha is on each figure, not on the column**, and that is forced
  rather than tidy: a child cannot be more opaque than its parent, so with the
  alpha on the column the one accent figure was capped at 0.06 along with
  everything else and the field's only point of colour was not perceptibly
  coloured.
- **A scrim across the band the words sit in.** The field is quiet enough to be
  atmosphere and still not quiet enough to have a headline read across it.
- Reduced motion keeps the composition and loses the drift. Verified static:
  all four columns at `transform: none`, and the landing still arrives with
  every fact row at full opacity.

**SHARING A GRID CELL INTRODUCED A BUG OF ITS OWN, and it is the reason to
measure a handover rather than look at it.** Stacked, both halves are mounted
for the length of the exit, and the landing had no entrance at all, so it
rendered at full opacity from its first frame: measured, **fifteen consecutive
frames with "Almost there" and the student's name laid over each other, both
fully opaque.** A crash had been traded for a pile-up. The header now fades in
at 0.16 as the line leaves, and the rows follow at 0.3. Measured after: **one**
frame where both are over 0.35, at the 0.43 / 0.47 crossover, which is a
dissolve rather than an overlap. Header and rows are animated separately, so no
element has two owners writing its opacity.

**Verified through a temporary `/dev-sync` route** carrying invented facts, at
430 and 1440, in both motion settings, then removed. Reaching this screen for
real means signing in, and this file is emphatic about what that costs. Under
reduced motion the landing is checked to arrive with the header at opacity 1 and
no transform and every row visible, since nothing here may depend on an
animation having run.

### REMOVED: Saturday classes, built and then scrapped on request (2026-08-30)

A whole Saturday timetable was built (`lib/saturday.ts`, `components/SaturdaySheet.tsx`,
an entry point on Calendar, a branch on Home, a notification path, and a Saturday-aware
`termHolidays`) and then **removed entirely on request**: "scrap the entire saturday
thing, i think no need to show in my app". **Do not rebuild it unless asked.** It is
recoverable in full from commit `ae12dfd` if it ever is.

**Two fixes from that work were deliberately KEPT**, because neither is about Saturday:

- **`attendance/page.tsx` had duplicate React keys.** Rows were keyed `code-slot`, and a
  course has separate Theory and Practical attendance rows **that can share both**, so
  React saw two `21CSC302J-A` children and is free to drop one: a whole subject silently
  missing from the screen the app exists for. The key carries the category and the index
  now.
- **`lib/__devFixture.ts` marked only Sunday as off**, so its Saturdays carried day orders
  and the fixture was not the portal. Verified against the real captured planner: all 26
  of its Saturdays carry `dayOrder: null`.

**What was learned, worth keeping even though the feature is gone:**

- **The portal genuinely publishes no Saturdays.** All 26 Saturdays in the real captured
  planner carry `dayOrder: null`, holidays included. It is not hiding them.
- **THE PLANNER IS WIDER THAN THE TERM.** The real one runs **1 July to 31 December while
  teaching runs 21 July to 7 December**: three weekends before classes start, three after
  they stop, and a 24 day tail with no day orders at all. Anything that treats
  "in the calendar" as "in the term" will be wrong on those dates. This bit the Saturday
  work twice and would bite any future feature keyed on `dayOrder == null`.
- **`dayOrder == null` is TRUE for a date the calendar has never heard of**, so a guard
  written as `today?.dayOrder == null` silently accepts every date past the end of term.
  That one shipped a notification path that would have fired for ever.
- **Every non-interference test needs a control that must fail.** A suite asserting a
  feature changed nothing passed while reading `projection.after`, a field that does not
  exist (`overallAfter` does), so it compared `undefined === undefined` and proved
  nothing. Only a deliberate assertion that something DOES move exposed it.

### DONE: The swipe composites instead of repainting (2026-08-21)

Reported as the swipe between tabs being stuttery on both iPhone and Android,
and wanting it instant. Three separate faults, and **none of them was the
timing**, which is where the previous four passes at this all went.

**THE GESTURE WAS IN A FIGHT WITH THE BROWSER FOR ITS FIRST TEN PIXELS.**
Nothing in the app declared `touch-action`, so the scroller owned both axes
until JavaScript said otherwise, and the swipe said nothing until the axis lock
at 10px. That is the exact trap `PullToRefresh` is already documented as having
fallen into: **iOS decides at the START of a gesture whether the page is going
to scroll and ignores every later `preventDefault`**, so a horizontal drag with
any vertical component at all was handed to the scroller for good, and the page
then scrolled underneath while we translated sideways. Two owners, one gesture.

`[data-shell]` declares **`touch-action: pan-y`** now: vertical is the
browser's, horizontal is ours, and neither has to ask. The `preventDefault` is
kept as the belt to those braces, and the slop is down to 6px.

- **Written twice on purpose**, `pan-y` then `pan-y pinch-zoom`. Nothing in
  this app disables zoom, and a browser too old for the keyword would throw
  away the whole declaration and hand both axes back.
- **It is safe to claim the whole column** because the one horizontal scroller
  in the app, the skins strip, lives in a `Sheet` portalled to the body and is
  not a descendant. The tab bar keeps its own `touch-action: none`.

**THE DRAG WAS REPAINTING THE SCREEN ON EVERY FRAME, and this is the measured
one.** `gsap.quickSetter(el, "x", "px")` renders a **2D `translate()`** unless
the cache says otherwise: GSAP only reaches for 3D part way through a tween
(`use3D = force3D === "auto" && ratio && ratio !== 1`), and a quickSetter always
passes ratio 1. A 2D translate on an unpromoted element is not a compositor
move, so the browser re-rasterised a screenful of text for every pixel the
finger travelled.

Measured over an identical 670ms drag, at 6x CPU throttle:

| | before | after |
| --- | --- | --- |
| Paint events | 66 | **8** |
| Paint time | 16.2ms | **2.5ms** |
| RasterTask events | 190 | **0** |
| Raster time | 3.3ms | **0.0ms** |
| frames drawn | 38 | 39 |

**Frame times were IDENTICAL in both runs** (median 16.7ms, worst 17.7, zero
over 32), and that is the point rather than a disappointment: this is a raster
cost, not a main thread one, so a desktop GPU absorbs it completely and a phone
does not. **CPU throttling cannot show this bug.** Count paints.

The fix is `gsap.set(dragEl, { force3D: true })` once per gesture, plus a
standing `will-change: transform` on `main`, plus `force3D: true` on `pageIn`'s
tween. The standing promotion is deliberate: `main` is translated on every
navigation and every swipe, so promoting and demoting it each time would
re-rasterise the screen twice per tab change, which is worse than one permanent
layer. It is safe because `main` is opaque and holds nothing `position: fixed`
(every overlay is portalled to the body already, for the neighbouring reason
that PullToRefresh's transform would otherwise contain it).

**THE SCREEN MOVED AT A DIFFERENT SPEED FROM THE FINGER, FROM THE FIRST PIXEL.**
The follow was a flat 45% of the finger's travel, and a flat fraction is the one
thing a drag must never be: the eye reads it as the app being slow, at any frame
rate. It is `LIMIT * (1 - e^(-d / LIMIT))` now, which is the finger's own travel
near zero and never passes LIMIT however hard it is pulled. Measured: 8px of
finger gives 7.8px of screen, 20 gives 18.5, the 68px commit point gives 52.9,
and 200 has settled at 102. Instant where it is judged, resistant where it
matters.

**Writes are coalesced into one per FRAME**, in the swipe and in the pull. A
phone digitiser samples faster than the screen draws, so a handler that wrote as
it was called set the same properties two or three times between paints and only
the last was ever seen.

**`PullToRefresh` read `scrollTop` on EVERY touchmove**, which is a layout read
interleaved with the transform writes both gestures make on the same frames, and
a read after a write is what forces style and layout to be recalculated there
and then. It is read once, at touchstart. Nothing is lost: changing the scroll
position takes a movement, so it cannot change between touchstart and the axis
lock, and a gesture that starts mid page belongs to the scroller either way.

**TWO REAL BUGS FELL OUT, both the same one, and both were live.**
`touchcancel` was wired straight to `touchend` in the screen swipe and in pull
to refresh. So a cancelled swipe past the threshold NAVIGATED (verified against
the old code: a `touchcancel` at 150px changed the route), and a cancelled pull
past the threshold FETCHED, spending a real sign-in against the `SI503` daily
cap on a gesture the student never completed. The tab bar's own drag was
corrected for exactly this a week ago and the other two were missed. **Anything
here that acts on release needs a separate cancel path.**

**Two things that turned out not to be the problem, recorded so they are not
chased again.** The outgoing snapshot in `captureOutgoing` looks expensive and
is not: `main` is 82 to 151 elements on these screens, and cloning, inserting
and laying it out measures about 2ms. And the `body:has(a[href][aria-current])`
rules Stone uses to colour each tab cost **0.1ms** when the selection moves,
measured by deleting the four rules at runtime and re-timing: `:has()` on the
body reads like a document wide invalidation and Chrome handles it fine.

**Also promoted, and measured:** the masthead figure `recedeOnScroll` fades. It
is the largest type on the page and its opacity was rewritten on every scroll
frame unpromoted. Over an identical 670ms scroll, RasterTasks went **63 to 5**
and paint time 6.5ms to 4.0ms. `ScrollEdge` got the same treatment, for the same
reason. And `ScrollTrigger.config({ ignoreMobileResize: true })`, because a
mobile browser resizes its own viewport as the address bar hides and shows, and
ScrollTrigger treats that as a reason to remeasure the whole document in the
middle of the scroll that caused it.

**What is left, honestly.** A warm tab change still costs one to three frames
over 32ms at 6x throttle (median 16.7, none over 50), and that is the arriving
screen's React render, not the transition. And **the numbers above are a desktop
at 6x CPU throttle**: the raster savings are exactly the part that cannot be
measured here, so the phone is where this has to be judged.

**DEPLOY BEFORE TESTING.** `capacitor.config.ts` points the native shell at
`https://skipp.life`, so the iOS and Android apps run the DEPLOYED site and none
of this reaches a handset until the frontend ships. An installed iOS PWA also
does not reload on resume (see the entry on that below), so open it fresh.

### DONE: Marks is a contents page again, one line per subject (2026-08-17)

Reported bluntly: "this marks page i hate it, its too much info and too clumsy".
It was, and the count is the argument. **Every subject stacked six blocks**: the
title and score, a meter, the component list, a line about the internals still
to come, a six column grade table, and a two line caption explaining that table.
Six subjects is roughly forty lines each, and **the caption was repeated
verbatim under all six**. Nothing in it was wrong. It was all shown at once,
which is what made it unreadable.

**One line per subject now: title, score, grade.** The rest is the answer to a
question about ONE subject, so it waits until that subject is tapped. Measured
on a 390px phone: the whole page is **844px, exactly one screen**, against a
scroll of several thousand before.

**One open at a time.** Letting every row stand open rebuilds the wall it
replaced, so opening a second closes the first. Verified: open row 0 (panel
226px), open row 1 and row 0 returns to 0, tap the open row to close it.

**The grade table and its caption moved inside the disclosure**, where the
caption is stated once instead of six times. The "on track" badge that used to
sit beside it is gone: the row above already states the grade, and repeating it
inside the thing the row opens is the same duplication in miniature.

**GPA was removed on request.** It was a projection built on projections (a
grade each subject is on track for, itself assuming every remaining internal
mark) quoted to two decimals next to a figure that is simply counted. The
stacked fraction stays as the screen's one poster figure.

**The disclosure animates on `grid-template-rows`, not a height tween**, so it
opens to its own natural height with nothing having to measure the content
first. The inner element owns the `overflow: hidden`, or the panel is not
actually zero high when closed.

**TITLES WRAP, THEY DO NOT TRUNCATE, and the fix is a flexbox subtlety worth
keeping.** SRM course names are long: "Formal Language and Automata" and
"Database Management Systems" were both cut to "Formal Language …" on a phone,
which is the one thing a subject line may not do, since the name is what you are
scanning for.

The dot leader is `flex-1`, so its **basis is 0, and flexbox weights shrinkage
by basis: it therefore never shrinks**. A `min-w-6` floor on it was consequently
taken straight out of the title, and in the card themes, which spend another
28px on padding, that squeezed the title box to 90px while "Mathematics" needs
103, so the word spilled across the dots. The leader carries **no minimum**: it
grows into whatever slack the row has and collapses to nothing when there is
none. Decoration yields, content does not.

Measured at 320 and 390 across Ink, Brutal, Clay, Stone, Terminal and Paper:
**no title spills in any theme at either width**, no horizontal overflow, and
every tap target is 55px or more. At 390 in Ink the single line rows still get
real leaders (44 to 89px) while the two wrapped rows correctly get none, so the
contents page reads as one wherever there is room for it.

### DONE: The pull was invisible on iPhone, and it was never the gesture (2026-08-16)

Reported as pull to refresh working on Android and not on iPhone, with the app
also feeling less smooth there. **The gesture was working perfectly on iOS the
whole time. Nothing was drawn, so there was nothing to see.**

**Reproduced on a real iPhone simulator**, in Safari AND in a genuinely
installed home screen web app, which is the environment that matters. An on
screen readout (rebuilt from the `?pulldebug` idea in the entry below) printed
what WebKit actually saw:

    reduced=false standalone=true
    START st=0 doc=HTML bodyST=0 winY=0
    MV1 dy=12 canc=true -> claim -> prevented=true -> axis=y mode=pull
    END pulled=116 engaged=true thr=68 fire=true

Every part of the gesture was right: iOS handed us the touch, `preventDefault`
took, the threshold armed, and the refresh actually ran. **This contradicts the
two entries below it**, which assumed iOS was stealing the gesture. That was
true once and is not the current fault, so do not go back to fighting
`touch-action` and first-touchmove claiming: those fixes are in and they work.

**The bug was that the indicator painted at `opacity: 0` on every frame.**
Measured directly: at a pull of 88px, where the opacity should be 1, the
computed value was 0, while the badge's `translate` was landing correctly at the
same instant. So the page moved under the finger with a blank band above it,
which reads as a broken gesture rather than a missing decoration.

**The cause is the standing rule in section 8, in a new disguise: the badge's
opacity had TWO owners.** It was born with an `opacity-0` class and then written
by `gsap.quickSetter(dot, "opacity")`. Chrome resolved that in GSAP's favour and
WebKit did not.

**The distinction that matters, because three other places do this safely:** a
real `gsap.to` / `gsap.set` tween DOES win over the class (the nav pill, the nav
dot and `ProfileMark`'s ring all carry `opacity-0` and are visibly fine on
iOS). It was **`quickSetter` specifically** that failed to apply, and only for
`opacity`: the transform quickSetters on the same element worked. If a
quickSetter is ever reached for again, check it on a phone rather than in
Chrome, and prefer a plain style write.

**The fix is one owner and one write.** The badge's transform and opacity are
set straight on the element, the `opacity-0` class is gone and the initial 0 is
inline, so nothing can outrank it. Both writes use `translate3d`, so the badge
and the scrolling content get compositor layers instead of being re-rasterised
each frame, which is the one part of this that is also a smoothness fix.

**Verified on the simulator after the change: peak opacity 1.00**, against 0 on
every frame before it. The tab bar drag from the entry below was checked on real
WebKit at the same time and navigates correctly.

**Honest limit: the general "not smooth" report is NOT settled by this.** A
simulator runs on the Mac's GPU and is not a frame rate proxy for a handset, so
what is fixed here is a real drawing bug plus the compositing of the pull. If
the app still reads as sluggish on a real iPhone, that needs a frame sampler on
the device itself, not another fix aimed from here.

**Two notes for anyone testing iOS again.** The install gate correctly appears
in Safari and not in the installed app, so it has to be dismissed before the
authed screens are reachable; and **HMR does not reach an installed web app**,
so a code change needs the URL opened afresh rather than a resume, which is the
same "an installed iOS PWA does not reload" trap recorded further down.

### DONE: The shell stopped rebuilding itself, and the bar became draggable (2026-08-15, later)

Reported as the app not being snappy, with the animations feeling laggy. The
tuning was not the problem and had not been for a long time: **every tab change
was tearing down and rebuilding the entire chrome**, and every entry in this
file about the transition is an attempt to hide that from the eye rather than
remove it.

**All six screens were sibling routes each rendering their own `AppShell`.** So
a tap unmounted and remounted the masthead, the tab bar and its
`ResizeObserver`, pull to refresh and its four listeners, the sidebar, the
profile mark (a hash, a generated face and an SVG), the install gate, three
sheets and their localStorage reads, on exactly the frames the transition needed
to animate. Every piece of module scope bookkeeping in the app (`lastPlacement`,
`riseAt`, `cooldownUntil`, `transitionEndsAt`) exists to survive that remount.

**The fix is a route group.** `app/(app)/` with a `layout.tsx` holding the
shell, which does not change a single URL: `(app)/dashboard` still serves
`/dashboard`. React now keeps the shell mounted and swaps only `children`.
**Verified by stamping the DOM**: after navigating, the `nav`, `header` and
`main` nodes come back with the same stamps they were given before, where
previously all three were new elements.

**This is what the earlier notes stopped one step short of.** They diagnosed it
exactly right ("it is the arriving page MOUNTING, not the transition", "no
amount of tween tuning touches that") and then went on tuning tweens. The
conclusion was correct and the action did not follow from it.

**A layout cannot take props from its page**, so two things had to move:
- **The section name is derived from the pathname** in the shell, with Home's
  date as the one special case.
- **`components/ShellAction.tsx` portals a screen's own control** into the
  masthead. Only Schedule has one. The slot is published through a module store
  read with `useSyncExternalStore`, matching `useSeenNotice`, because the
  compiler lint rejects setState in an effect and refs attach bottom up, so the
  page commits before the layout on the very first mount.

**A guard that was correct became a bug the moment the remount stopped.**
`BottomNav`'s `placed` ref meant "has THIS mount placed the indicator yet", and
a component that mounts once answers yes for ever: the selection would have
moved to the second tab and then frozen there permanently. It is keyed on the
**pathname** now. **Anything holding per mount state in this shell needs the
same read**, because "per mount" and "per navigation" are no longer the same
thing.

**Then the timings, which were only affordable because the lump was gone.**

- **`PAGE` 0.62 to 0.3.** The old note says 0.46 was tried and measured worse,
  which was true and is no longer: compressing a fixed lump of mount work into
  fewer frames drops more of them, so the length was buying the mount somewhere
  to hide. There is nothing left to hide.
- **The arriving screen eases on `expo.out`, not the spring.** `back.out(1.7)`
  spends its last third overshooting, which reads as weight over 620ms and as a
  twitch over 300.
- **`revealIn`'s blur is gone, and that is performance rather than taste.** It
  animated `filter: blur(10px)` to zero on up to seventeen elements at once on
  Home, on every arrival. A filter forces each element onto its own offscreen
  buffer and re-rasterises it every frame, so it was the most expensive thing in
  the app running at the moment there was least to spare. Transform and opacity
  only now, which is the rule the greeting and `pageIn` already hold themselves
  to.
- **The stagger is a TOTAL, not a per element gap** (`stagger: { amount }`). A
  per element gap silently made the busiest screen the slowest, which is
  backwards: Home has seventeen reveal targets and was spending 0.84s of stagger
  alone.
- **`revealRows` is one `ScrollTrigger.batch` and is no longer deferred.** Both
  halves were the same bug. A trigger per row measured the document N times, and
  the fix at the time was to hold them all until the transition ended, which
  traded jank for lateness: rows below the fold could not begin until the slide
  was over. `transitionEndsAt` is deleted.

**Measured at 4x CPU throttle**, matching this file's earlier benchmarks:
median frame 16.7ms, p95 17.6ms, **at most one frame over 32ms per change and
none over 50**, against the 42.5ms worst frame recorded before. Content settles
in about 450 to 500ms where it used to take ~1.3s. Calendar is the exception at
~980ms and that is its own mount cost, not the motion: it builds a 180 day grid,
and its frame health is the same as everywhere else.

**THE TAB BAR IS DRAGGABLE.** Put a finger on it and slide, and the selection
comes with you; release on the section you want. Tapping is untouched.

- **It is MAGNETIC, not free.** The indicator tracks the nearest tab rather than
  sitting wherever the finger is. That is not a simplification, it is what keeps
  it honest across nineteen themes: Brutal fills the pill and Clay rounds it, and
  a filled block straddling two tabs states a selection that does not exist.
  Every frame of the drag shows a real, choosable answer.
- **Nothing re-renders React.** Positions go straight to the two marker elements
  through GSAP and the tab under the finger is marked with a data attribute the
  stylesheet reads, so crossing five tabs costs five tweens and no renders.
- **`aria-current` is deliberately NOT moved during the drag.** It belongs to
  the route you have not left yet, and moving it before release would be a lie.
  Two unlayered rules in `globals.css` light the tab being offered and put the
  route's own tab back down, or two tabs read as chosen at once.
- **The bar carries `touch-action: none`**, which is the reliable way to claim a
  horizontal drag on a sticky element: iOS decides at the START of a gesture
  whether the page scrolls and ignores every later `preventDefault`.
- **`useSwipeNav` now ignores touches starting inside `[data-nav]`.** The bar
  sits inside that gesture's scope, so without it a finger moving along the bar
  was read as a swipe between screens at the same time, and both navigated.
- One haptic tick per tab crossed, so it can be felt as well as seen.
- **A tap leads too**: the selection springs to the tapped tab before the route
  changes, so the eye is already at the destination when the screen arrives.
  Placing it afterwards made the indicator look like it was catching up with a
  decision already taken.

**TWO REAL BUGS WERE FOUND BY TESTING THE GESTURE, AND BOTH ARE THE USEFUL
PART.**

- **Reduced motion killed the whole gesture, not just its animation.** An early
  return on `prefersReducedMotion()` sat above the tracking, so with the setting
  on the bar engaged, lit the tab it was already on, and then ignored the finger
  and refused to navigate on release. Reduced motion takes the TWEEN away and
  never the function: it places instantly instead. **This is the same lesson
  pull to refresh already had to learn** and it was reintroduced anyway, so it
  is worth checking on every new gesture: a control that follows your finger is
  feedback, not decoration.
- **`touchcancel` was wired to the same handler as `touchend` and committed the
  navigation.** A cancelled gesture is one taken away rather than finished (a
  system edge swipe, an incoming call, a second finger), so it would have
  navigated people to tabs they never released on. It abandons and puts the
  indicator back on the open route.

**Verified against the real account with the backend deliberately DOWN**, so no
sign-in was possible at any point: all five tabs, the labels, the Schedule
control appearing in the masthead and leaving with the screen, `/profile` deep
linked with the indicator correctly hidden (no tab matches it), scroll resetting
to the top on a tab change, no hidden content, no horizontal overflow, no
console output. Drag verified in both directions, released at its origin,
cancelled, and under real reduced motion. Checked visually in Brutal, where the
filled pill lands squarely on one tab mid drag while the route is still the
previous screen.

**A note for anyone verifying this pane again.** The temporary `?fixture=1`
bypass in `SessionContext` plus `lib/__devFixture.ts` is how the authed screens
were driven without spending a sign-in; both were removed afterwards. Rebuild
them rather than reloading the authed dev app against a live backend. And this
Chrome reports `prefers-reduced-motion: reduce`, so an `initScript` patching
`matchMedia` is needed for any motion measurement, and it only applies to the
NEXT navigation: a later `navigate_page` silently drops it, which is exactly
how the reduced motion bug above came to be noticed.

### DONE: A day off is the loudest date in the grid (2026-08-15)

Reported as holidays being hard to spot quickly, blamed on the dot being small.
The dot was a symptom. **The holiday numeral was `text-2`, which is DIMMER than
a working day's `text-1`**, so the one square you scan a month for receded while
every ordinary Tuesday stood in front of it. The ranking was upside down and the
6px dot was carrying the entire signal alone.

A holiday numeral is now **`text-safe` and semibold**, and the dot goes to 8px in
the same green. Calendar grid only: the list underneath already says everything
in words and needs no colour.

**Green rather than the accent, and that is forced rather than chosen.** The
accent already means two things on this grid, the selected date and today's
underline, so a third use would have made all three mean nothing. `safe` is
defined and already hue-tuned by every one of the nineteen themes, and green
says "free" with no explanation. **Selected still wins over holiday**, so a
selected holiday is an accent numeral over a green dot and is still marked.

**MONO NEEDED ITS OWN ANSWER, and it is the reason to check every theme.** Mono
is greyscale on purpose: its `safe` is `#d4d4d4` against a working day's pure
white `#ffffff`, so the green fix would have reinstated the exact inversion it
was written to remove, in that one theme. The numeral carries `data-holiday` so
the theme can speak, and Mono says it with weight instead of hue: semibold at
full `text-1`. **A state colour is not automatically brighter than body text;
check the theme where colour is deliberately absent.**

**Colour is never the only signal.** The dot stays and the `aria-label` still
says "holiday", so nothing depends on separating two hues.

Verified by screenshot in Ink, Stone, Mono and Paper, on a temporary `/dev-cal`
route carrying the real cell markup (since removed): green reads clearly on both
the dark and the light ramp, and Mono reads by weight.

**A tooling trap that cost real time, and it is the same one already recorded
for the Stone work.** `getComputedStyle` on EXISTING elements in the Browser MCP
pane returns stale values, because the pane runs no rAF and defers style recalc
while hidden. A sweep of all nineteen themes confidently reported every theme
identical and white, contradicting a screenshot taken minutes earlier; a
freshly inserted element measured correctly in the same instant, which is what
gave it away. **Screenshot, or reload first. Do not trust a computed style read
after changing a theme in place.**

### DONE: Students can write back (2026-08-14)

`components/FeedbackSheet.tsx`, `lib/feedback.ts`, `lib/api.ts`'s `sendFeedback`,
and on the backend `POST /feedback` with `models/feedback.py` and
`core/feedback.py`. Five stars, three chips (Bug / Idea / Other) and a box.

**REQUIRES `SKIPP_FEEDBACK_WEBHOOK` ON THE BACKEND, SET FOR PRODUCTION.** It is
a Discord webhook URL. Unset, the route answers a typed `503 feedback_off` and
the sheet says so, which is deliberate: **a feedback box that accepts a message
and drops it is worse than no feedback box**, because the student believes they
have been heard. Note the trap this project has already been bitten by once: a
Vercel env var is set per environment, and setting it for Development and
Preview is not setting it for Production.

**Discord rather than a table, and that is what keeps section 3 intact.** The
backend still has no database. Feedback is forwarded and then forgotten by this
process; the record lives in a channel, which is somewhere a person reads rather
than somewhere student data accumulates.

**IT IS THE ONE ROUTE THAT CARRIES NO PASSWORD.** It never signs in and never
touches the portal, so it cannot spend anybody's `SI503` daily cap. It gets its
own limiter (`_feedback_rate_check`, 8/hour per IP) with its own key prefix, so
it can neither eat the sign-in allowance nor be rationed by it. Verified: eight
sends leave no `acct:` or `ip:` bucket behind.

**The identity is filled in, never typed**, from the snapshot the app already
holds: name, section, registration number, program, semester, plus theme and
whether they are installed. **And the sheet says so above the send button.**
This is the only thing in Skipp that leaves the device attached to a person, so
it has to be stated rather than discovered.

**Send the PORTAL name, never `displayName`.** Caught by actually sending one:
the first live message arrived as **`From: there`**. A display name is a
nickname somebody picked for their own greeting, it identifies nobody, and
`SessionContext` falls back to the literal string `"there"`. Null is honest, and
the backend answers it with "not identified".

**`allowed_mentions: {"parse": []}` is load bearing.** A webhook carries the
permission by default, so without it an `@everyone` typed into the box by a
stranger would be honoured.

**A rating alone is sendable; only the rating is required.** The whole point is
the lowest possible friction, and a one tap answer from many students is worth
more than a paragraph from three. The description therefore has to survive an
empty message, since **Discord rejects an embed with an empty description**.

**Colour maps to the app's own state colours** (red 1 to 2, amber 3, green 4 to
5), so a bad review is recognisable in the channel before it is read.

**The prompt schedule is one date in localStorage, and every path pushes it
forward.** `skipp.feedback.due`, read through `useSyncExternalStore` like the
other first run flags.

- **A returning device is due IMMEDIATELY, a new one waits a week.**
  `seedFeedbackSchedule()` runs beside `claimIfNewDevice()` on the entry screen,
  and for the same reason: a saved session is the only thing separating a
  student who already had Skipp from one arriving for the first time, and a
  minute later both have one. The two read that signal for OPPOSITE purposes,
  which is worth noticing: notices are claimed as seen for a new device, while
  the feedback prompt is held back for one and due at once for a returning one.
  That is what makes the whole existing user base get asked on this push.
- **An unseeded device is never due.** The failure mode of this feature has to
  be a prompt that does not appear, not one that ambushes a first launch.
  `ensureFeedbackSchedule()` in `AppShell` is the net for a device that reached
  a signed in screen without passing the entry screen, and it treats them as
  new.
- **Both seeders are idempotent**, so neither can reset a snooze already earned.
- Dismissing counts as an answer: coming back tomorrow because they said nothing
  today is how a prompt becomes a nuisance.

**The prompt is LAST in `AppShell`'s one-at-a-time order**, behind the install
gate and both notices. Every other sheet there is telling them something and
this one is asking them for something, and being asked for an opinion in the
same breath as being handed news reads as a survey. It would also be asking what
they think of a change they had not seen yet. Its date is not consumed when it
loses, so it simply comes round next launch.

**The prompt latches during RENDER, not from an effect.** Sending calls
`snoozeFeedback()`, which moves the date, which makes `open` false again: fed
through directly the sheet would be torn away in the same frame Send was pressed
and nobody would ever see the thank-you. `useEffect` + `setState` is rejected by
the compiler lint (it was written that way first and caught), so it uses the
same derived-state shape as `usePresence` in `ui/Overlay.tsx`.

**The stars keep `hover` and `value` separate**, and `shown = hover || value` is
what lets the row preview a rating under the finger and still fall back to the
committed one. Each is a 44px target, so the row is 220px and needs no spacing
of its own. **Rating down works**, which is the case a naive implementation gets
wrong: verified 4 then 2 leaves exactly two filled.

**The textarea carries `data-field`**, because anything you put something into is
cut into the wall in Stone rather than standing on it. The marker goes on the
BOX, and here the textarea is the box. **Honest limit: the square corners and the
inset recess were both confirmed applying, but the recess BACKGROUND measured as
`ink-2` rather than the theme's `rgb(0 0 0 / 0.2)` and the cause was not pinned
down.** Rule enumeration through the dev server's injected CSS came back empty
for an element that demonstrably matches, so the measurement itself is suspect.
Worth one look on a production build; it is legible either way.

**Verified.** 34 assertions against the real route with a local stand-in webhook
(no Discord, no portal): the unset webhook, the payload shape, mentions
disabled, empty message, both colour ends, five refused inputs, a failing
webhook, the limiter, and that no sign-in bucket is touched. 11 more against the
real `lib/feedback.ts` (jiti, stubbed localStorage): returning vs new device,
idempotency, the snooze, and that private mode throws nothing. Then the whole
loop end to end in a browser against a local backend, which is what caught the
`From: there` bug.

**Not verified: the sheet on the signed-in Profile screen.** It was checked
through a temporary `/dev-feedback` route (since removed) because reaching
Profile means signing in, and this project's notes are emphatic that reloading
the authed dev app spends real portal sign-ins. The row is built to the same
shape as the skins door directly above it.

### DONE: The Stone announcement, and notices became keyed (2026-08-14)

`components/NewThemeSheet.tsx`, plus `lib/whatsNew.ts` generalised from one
hardcoded flag to a keyed store (`NOTICE.holidays`, `NOTICE.stone`). The
alternative was a second copy of the same subtle rules, and the new-device claim
is exactly the part that is easy to get wrong, so it exists once.

**IT APPLIES THE THEME LIVE rather than describing it.** "Try now" switches
immediately, so the app repaints behind the open sheet and the sheet itself
changes with it: you judge a look by looking at it. The skins picker already
works this way. The footer then becomes "Keep it" and an **Undo** that restores
whatever they were on, because an announcement that changes something and
offers no way back is a trap.

**The previous theme is STATE, not a ref.** It decides what the footer renders,
and the React compiler lint rejects reading a ref during render, correctly: a
ref change would not repaint the buttons. The setter is functional
(`setPrevious((p) => p ?? theme)`) so a second press cannot overwrite the
original with "stone" and strip the way back.

**The attendance line only appears when it is TRUE for them**, keyed on
`attendanceState === "gated"`, which the app already knows. Once the portal
publishes, the line stops appearing on its own rather than going stale. Same
principle as the holidays notice showing their real long weekend rather than an
example.

**The preview is the material, not a picture of it**: the swatch paints
`/textures/wall.webp`, the actual file the theme ships.

**Order is stated, and one at a time.** The install gate is a full screen
takeover, so nothing may rise underneath it. Between the two notices the newest
wins, because a student who has neither should hear the current news first;
whatever is not shown this launch waits for the next.

**The launch hold is now shared** (`useNoticeHold`). It was duplicated logic
with a module-scope `riseAt`, and sharing it across notices is correct rather
than merely convenient: it is one fact, when the launch is over, not one per
sheet.

Verified end to end on the real account: the sheet rises on Ink after the hold,
"Try now" switches theme and status bar to Stone with the sheet repainting in
place, the footer becomes Keep it / Undo, Undo restores Ink and its bar, and the
notice is marked seen only on close, never on Try.

### DONE: Stone, the fourth full look (was Concrete) (2026-08-13)

Troweled dark plaster with four colours on it, built from a reference
photograph of a charcoal microcement wall. `THEMES` gains `concrete`,
`structural: true`, and it is the fourth tile on Profile.

**IT TOOK THREE MATERIALS TO GET THERE, and the wrong turn is the useful
part.** A first dark version was rejected as "not stone". That was diagnosed as
a darkness problem, on the reasoning that at `#16171a` there are only about
twenty levels of grey between the wall and black, so texture has nowhere to
live. A full daylight grey version was built on that basis. **The diagnosis was
wrong, and the reference photograph settled it:** that wall is dark AND
unmistakably stone, because its texture spans roughly `#232322` to `#6e6e68`.
**Range is what makes stone, not lightness.** The first attempt varied by about
six levels; this one varies by fifty. The base went back to dark and the
mottling is what actually got rebuilt.

**No tie holes and no formwork seams.** Those belong to board-formed concrete,
which is a different material from a troweled render, and the reference has
neither. The four coloured plugs that used to sit in the bores went with them:
colour now lives only in the bars, the tab indicator, the day orders and the
launch, which is sharper than scattering dots across a wall where they read as
dirt.

**THE TEXTURE IS THREE SCALES**: broad patches, a medium mottle and a
per-pixel grain. A single fine noise was built first and reads as television
static, because a plastered wall varies at trowel size as well as at grain
size. Every mottle is drawn as flat black or flat white with the turbulence
used as an **alpha mask** (`feColorMatrix` zeroing the colour channels and
driving alpha from luminance, with an offset that keeps only the extremes). An
opaque grey noise can only wash a dark wall toward mid grey, which is exactly
how the first version lost its range; this darkens and lightens independently,
so the surface runs from near black to plaster highlight without the base
moving.

**THE WALL IS THE PHOTOGRAPH. Do not draw it again.**

It was drawn procedurally four times, with layered CSS gradients and
feTurbulence noise: a subtle version, a "fog" version, a high contrast
`type='turbulence'` version that read as camouflage, and a daylight grey one.
Every round was rejected, and the last exchange is the one that matters: "bruh
i am getting mad. i want that exact wall. u r a world class designer, why are u
not putting the exact wall i showed u".

**The mistake was never a noise parameter. It was answering a photograph with
an imitation.** Procedural noise cannot become a specific photograph, so every
round was really asking for an approximation to be accepted. The fix was to use
the image: `scripts/make-wall.mjs` prepares it and `public/textures/wall.webp`
is the result, 820px and 100KB, downloaded only by a student actually running
this theme.

Three things in that script are load bearing:
- **The lighting is flattened out with a high pass** (the crop minus a heavily
  blurred copy of itself). The photograph is lit from one side, and tiling a
  baked-in gradient makes the repeat obvious as regular blocks of light and
  shade. The theme's own raking-light gradient supplies the light instead,
  which is what lets one fixed light run down a page of any height.
- **`sharp` does not compose chained `.linear()` calls**, a second replaces the
  first. Two stacked corrections gave a tile at mean 91.6 instead of the
  intended 58, which is why the tone is now measured and mapped in one pass.
- **The tile is darker and calmer than the crop's raw statistics** (mean 52 and
  stdev 20, against the crop's 81.5 and 40.7). Matching the numbers exactly was
  tried and looked like bright grey grunge: the wall in the photograph only
  reads as dark because it sits beside a pale chair and a lit floor, and the
  high pass strips the large calm dark passages and leaves only grain.

**The lesson: when the user supplies a reference image, use the image.** Do not
reimplement it and then ask whether the imitation is close enough.

**Licensing:** the source is a Shutterstock asset. Shipping it needs a licence
that covers redistribution inside an application. Flagged to the user.

**Four ideas carry the look:**
1. **The wall is lit.** One fixed raking light, bright at the top left, falling
   into shadow at the bottom right. It never moves: a light that swings on
   scroll repaints every frame, which is the one thing these notes say costs
   frames on a phone.
2. **Content floats on smooth planes**, and the separation is MATERIAL, not
   tone: the plane is smooth where the wall is troweled, with a lit top edge
   and a real shadow. That is why a plane can sit within a few steps of the
   wall in colour and still read as lifted. Separating by brightness alone
   would have meant pale cards on charcoal, which reads as paper taped to a
   wall. **This reverses the theme's own earlier no-cards decision**, on
   request, so Stone now hits every collision the card themes hit and takes
   the same documented answers: `[data-rule]` and `[data-spine]` hidden, the
   `.bleed` negative margins taken back inside a plane, and **`[data-optional]`
   dashed**, since the spine that used to say so is gone.
3. **Type is razor flat. Not one `text-shadow` anywhere.** An earlier version
   had the type standing off the wall with a cast shadow, and that is what made
   it read as dated rather than sharp.
4. **The four colours are precise bars**, never dots and never squares.

**Named Stone, renamed from Concrete (2026-08-13).** The id changed too, so
`LEGACY_THEMES` gains `concrete: "stone"`. That map is the reason a rename is
safe at all: without it every student already on the theme silently gets Ink
back on their next launch, because `normalizeTheme` falls through on an
unrecognised value. Verified with the old value still in localStorage: stored
`concrete`, applied `stone`, status bar `#32322e`.

**A stale registry entry was caught doing that rename.** `bar` and `swatch` in
`THEMES` were still the pale greys of an abandoned daylight version of this
theme, so the phone's status bar and the Profile tile advertised a light theme
for a dark app, and the bar would have flashed pale on every launch. **`bar`
has to be the wall's own colour**; nothing enforces that, so it has to be
checked whenever a palette moves.

**The four were lifted for a dark surface.** Microsoft tunes those colours for
white, and on charcoal plaster they sat dull:

| | as published | on the wall |
| --- | --- | --- |
| red | `#f25022` | `#ff5f33` |
| green | `#7fba00` | `#9ad628` |
| blue | `#00a4ef` | `#2ab8ff` |
| yellow | `#ffb900` | `#ffc21f` |

Hue is held in every case; only value and saturation move. The states were
pushed the same way, so a verdict stays at least as legible as an identity
mark, and `text-2` and `text-3` each went up one step because a mottled wall
eats low contrast type in a way a flat one does not.

**Colour needs AREA, not just saturation.** Raising the hues alone was not
enough: the marks carrying them are tiny. The section bar went 3px to 4px and
0.95em to 1.05em, the tab indicator 3px to 4px, and an unselected day order
came up from 0.45 to 0.62 while the Calendar's 9px figure went to full opacity.
A 9px numeral at 45% has almost no colour left to read.

**THE WALL HAS ONE ORIGIN AND ONE LIGHT, and both halves of that were bugs.**

Reported as "why can i see a seperation in the bg in the sides". `main` is
capped at `max-w-md` and centred, so past 448px the body shows down both sides,
and body and main were each tiling the plaster from their OWN top left. The
pattern restarted at the column edge, and again across main's top edge under
the masthead. **Invisible on a phone**, where the cap is wider than the screen
and no strip exists, which is why every mock and every phone screenshot missed
it.

Two separate causes, and fixing only the first would not have worked:

1. **Tile phase.** `background-position: center top` on every surface that
   paints the page colour. Centring the x phase makes body and main agree,
   because main is centred inside body and the two boxes share a centre line.
   `main` additionally pulls its vertical phase up by the masthead's height
   (`calc(-3.5rem - env(safe-area-inset-top))`), since it starts below it.
2. **The raking light.** It used to live inside `--wall-image` at
   `100% 100%`, which resolves against whichever element is painting it: the
   body lit the whole document height while main lit its own box, so the two
   disagreed at the column edge even once the texture lined up. It is now a
   single `position: fixed` layer on `body::after`, above the content and
   inert. One room, one light.

**`background-attachment: fixed` was tried first and cannot work here.**
`pageIn` leaves an inline transform on `main`, and **a transformed element
becomes the containing block for its own fixed background**, so the fixed
attachment silently degrades to scroll on the one element that needed it.
Measured as no improvement at all. This is the same family as the
transformed-ancestor trap that forced the overlays to be portalled, and it is
worth remembering that it applies to backgrounds as well as to
`position: fixed` children. It would also have been dead on iOS Safari, which
treats fixed attachment as scroll regardless.

Verified by sampling pixels across the boundary against open wall as a control,
because plaster is noisy and eyeballing proves nothing: left edge 12.19, right
edge 11.34, open wall 11.49. Before the fix the same measurement read 16.8
against a baseline of 11.3.

**The sticky action was left ALONE, deliberately, after four attempts.** It
paints `bg-ink-0`, which in this theme means the wall from ITS OWN origin part
way down the page, so the plaster phase does not match the wall behind it.

**That mismatch is the least bad option available, and the constraint is
real: a sticky element cannot be aligned.** Its background is painted relative
to its own box, and once it sticks it stays visually put while the wall behind
it scrolls, so any static alignment drifts the moment you scroll. Perfect
alignment is impossible here, not merely fiddly.

What was tried, and why each was worse:
- **Translucent black at 0.84 and again at 0.97**, so the wall would show
  through darkened. The notification copy behind read straight through and
  collided with Sign out. Anything opaque enough to hide content is opaque
  enough to hide the texture, so you cannot have both.
- **Opaque near-black.** Came back as "a black shadow round the sign out
  button", correctly: the wall averages about 52 in value and the band sat at
  12.
- **Opaque at the wall base tone.** No bleed and no shadow, but a smooth patch
  on a grainy wall.

The verdict was that the ORIGINAL was less noticeable than any of them, and it
is: a grain phase offset is subtler than grain against no grain. **Do not
"fix" this again without a new idea.** A phase difference in noise is close to
invisible; every attempt to remove it traded it for something louder.

**CONTROLS ARE SQUARE, AND TOLD APART BY EDGES rather than by silhouette:** a
bright line along the top where the raking light catches, a dark line along the
base where it falls away, and a real shadow beneath. Those two inset lines read
as the thickness of the object, which is what turns a plain rectangle into
something with an edge. Pressing removes the lit edge and sinks the shadow
inward.

**A CHAMFER WAS BUILT HERE FIRST AND FAILED. Do not reintroduce it.** One
corner clipped at 12px on a 404px button is 3% of its edge: too small to
register as intent, asymmetric enough to read as a rendering fault. The verdict
was "looks like a bug and some error in ui. its not even that visible", and
that is exactly right. **Detail has to be either bold enough to be obviously
deliberate or absent; a subtle asymmetry is the worst of both.** The deeper
mistake was reaching for a novelty silhouette when this theme's identity is
material and light.

Dropping `clip-path` removed two problems that came with it. **It clips the
focus ring away**: the global indicator is `outline: 2px` at
`outline-offset: 3px`, painted outside the border box, so every clipped
control had an invisible keyboard focus ring and needed an inset replacement.
And a `box-shadow` is clipped too, so the raised plates had needed
`filter: drop-shadow` just to have a shadow at all. Square needs neither.

**Square here is not Brutal.** Brutal is 2px black rules and hard offset
shadows on cream; this is a soft real shadow and a lit edge on charcoal.

**Half the controls were pills, and that is what made the theme look half
finished.** `Button` follows `--radius-control`, but `IconButton`,
`Segmented` and `Chip` hardcode `rounded-full` straight from Tailwind. They
carry markers now (`data-icon-btn`, `data-segmented`, `data-segment`,
`data-chip`, plus `data-sheet`, `data-mark-tile`, `data-mark-ring`) so the
shape is set in the theme and Ink, Brutal, Clay and Terminal keep their pills.
The optional checkbox needed no marker:
`[role="checkbox"] > span[aria-hidden]` already identifies it.

**Anything you put something INTO is cut into the wall**, and a recess is dark
at the TOP because the light comes from above. That one inversion is what
separates a hole from a slab, and it is what fields and the segmented track
use.

**The accent button is brass**, lit harder along its top edge than any stone
control because polished metal catches far more, falling to a dark base. It is
a lighting model, not decoration.

**The Profile display-name input was deliberately left alone.** It is an
underlined inline control rather than a boxed field, so there is no box to
treat, and boxing it would make an editable line look like a form.

**A disabled primary button is `opacity: 0.35`**, which on this wall looks
like a washed out gold rectangle and was twice mistaken for a rendering bug
during review. It is the `disabled:opacity-35` in `Button`, doing its job.

**`--ms-screen` is the device worth reusing.** Each tab owns one of the four and
the current screen supplies the colour for every identity mark on it: the bar
beside a section label, the tab indicator, the travelling dot. Keyed off
`body:has(a[href="..."][aria-current="page"])` rather than off a route, because
CSS cannot see a pathname, and that one selector covers the bottom bar and the
side rail without either knowing about it. Home keeps plaster dust, which is
what makes it the centre: five tabs, four colours, and the odd one out is the
quiet one rather than an invented fifth hue.

**NO FONT SWAP, and that is a correction.** A Segoe-alike (Open Sans, behind
real Segoe UI for Windows) shipped here first and it MOVED THE NUMBERS.
Measured against Ink on identical markup: the same figure went 33.4px wide and
73 tall to 29.8 wide and 76.5 tall, which dragged the title, the meta line and
the meter down a pixel and changed where a right-aligned numeral sat. That was
the reported "text doesn't fit and align properly". Terminal can swap the face
because mono is uniform by definition; this app is columns of percentages that
have to line up. **A theme may change the material, it does not get to move the
figures.** After the revert, the only thing that differs from Ink on the same
markup is the section label's colour bar.

**The meter height is not touched, and that was also a revert.** It was raised
to 5px to read as a groove, which broke the screen's whole device: the
threshold tick is positioned `-top-[3px] h-2` against a 2px bar, so a taller
bar left the tick hanging above it instead of crossing it, and the column of
aligned ticks down the page is what lets a short subject be seen without
reading a number.

**Extreme scale contrast** comes from overriding `--text-poster` and
`--text-label--letter-spacing` inside the theme block, which works because
Tailwind v4 utilities resolve those custom properties at use time. **The label
is not made smaller, only tracked out**: shrinking 11px uppercase to 10px to
look precise costs legibility for nothing.

**Measured, on a 3555px page scrolled ~2700px:** median 16.7ms, p95 17.6ms,
worst 17.7ms, **zero frames over 32**, identical to Ink on the same page, and
the one-time raster is within noise of Ink's. Nothing is
`background-attachment: fixed`, there is no `filter` and no `backdrop-filter`,
so the wall rasterises once and is never touched again during a scroll.
**Honest limit: measured on a desktop at 1x, not on a handset.**

**Adding a fourth look cost the onboarding theme chapter 29px**, which it did
not have: that chapter had already been trimmed to fit the shortest phone
exactly, so a fourth 44px pill put it over. The 29px came back out of gaps and
margins only, never off a touch target. Verified after: **scrollHeight equals
clientHeight at 375x667**, all four pills at 44px, no name truncated, no
horizontal overflow. A 568px-tall viewport still scrolls, and did before this
too, so that is not a regression.

**Two markers were added to components**, so the theme stays in CSS:
`data-nav-dot` on the travelling dot in `BottomNav`, and `data-do` on the
Calendar day cell, which already rendered its day order as text but carried
nothing a theme could address.

**The four are deliberately never a 2x2 pinwheel, anywhere.** That arrangement
is Microsoft's actual trademark and this app has its own mark. Same four
colours, different arrangement: a bar beside a label, a tab indicator, one
letter each across the launch wordmark. Do not "complete" it into a quad.

**Verified live against the real account (2026-08-13), on ONE sign-in.** The
backend log shows exactly one `POST /refresh` for the whole sweep of six
screens, no 429, no `IN108`, no `SI503`. That is the pattern to copy: sign in
once, then move between tabs by clicking the nav (client side), and let the
encrypted snapshot serve everything. `STALE_MS` is an hour, so even a full page
reload rehydrates from cache and costs nothing.

**One real bug was found by doing it, and it was invisible in every mock.**
`data-do` is carried by TWO different elements: the Schedule day-order picker
button, and a Calendar day cell. The rule colouring the picker's numeral,
`[data-do] > span:first-of-type`, therefore also hit the Calendar, whose first
span is the DATE. The whole month grid had its dates recoloured by day order
and dimmed to 45%: 4 red, 5 green, 6 blue, 7 yellow. Fixed with
`:not([data-day])` on both picker rules. **Anything addressing `data-do` has to
say which of the two it means.**

Also confirmed live: the four colours per tab (Marks blue, Attendance green,
Schedule yellow, Calendar red, Home and Profile the neutral plaster default),
the day-order colours in both the picker and the grid, cards, the dashed
optional class, no horizontal overflow anywhere, and no tap target under 44px.

**Attendance and Marks could not be judged**: both are genuinely empty on the
portal this term ("Not published yet" / "No marks yet"), so their poster
figures never rendered. **The Marks poster is still unverified** and it is the
one most likely to overflow, being a stacked fraction under a `--text-poster`
raised to 26vw. Check it when marks publish.

**Two false alarms worth recording, because both wasted time.** A capture taken
mid page transition shows two screens composited at once (the outgoing snapshot
sits at `z-index: 1`), which reads as catastrophic overlap; and `fullPage`
screenshots mangle sticky elements. Settle for ~2.5s and screenshot the
VIEWPORT. Separately, sampling a screenshot at guessed coordinates "showed" the
wall through an opaque button; measuring the element's real box gave 2176
samples of a single colour. Measure the box, then sample.

**A measurement trap worth keeping.** The poster figure is a `display: block`
span carrying `.optical`, whose negative margin makes its own bounding rect
WIDER than the column. Measuring that rect reports an overflow that does not
exist. Measure the text with a `Range`, not the element.


### DONE: On a laptop the pad is OPEN, and the tape is actually stuck (2026-08-11)

Two reports: the entry deck was not properly aligned on desktop, and the tape
was not stuck down. Both were real and neither was a matter of taste.

**The pad was one sheet stretched to the window, and a stretched sheet is not a
bigger notebook, it is the same notebook zoomed.** Measured at 1440: the writing
sat in the left quarter of a 1418px page, THE LOT's index rules ran 1352px under
250px of text, the mint attendance note became a 1400px banner with its 75% tick
a thousand pixels from the figure it judges, the theme pills put a name and its
swatches 1300px apart, and the page number sat at the far left with the arrow
that turns the page at the far right.

**So past `lg` the wire moves to the MIDDLE and the pad is a spread.** The left
page takes the chapter's contents, the right page takes the enormous word and
the controls, and each is a proper measure by construction rather than by a cap.
This is deliberately not the capped column that was rejected twice before (see
the 2026-08-09 entry): the spread still fills the window edge to edge.

**Only ONE page turns, which is what a page turn is.** Going on, the right page
lifts and falls left across the spine; going back, the left page comes the other
way, so the hinge is the page's inner edge and a different edge per direction.
The page that stays put swaps underneath, and that is not a compromise: the
sheet's entrance writes the new page on line by line, so what you see beside the
turning leaf is the next page being written.

**A cloned page has to bring the paper with it.** The pad owns the stock and the
feint, not the pages, so the first spread turn flipped a pane of glass. The
clone gets `background` and the feint written onto it, and each page now rules
itself rather than sharing one feint down the pad.

**The chapter word is one word per line on the spread**, which is what lets it
be 160px instead of 90px and what gives the right page a reason to exist. The
fit therefore measures the LONGEST word there and the SUM of them on a phone;
`scrollWidth` cannot tell those apart and is useless inside `overflow-hidden`
anyway, which this deck already knew.

**Do not wrap `children` in an intermediate div.** Every chapter is written as a
`h-full` column and `height: 100%` needs a parent with a definite height. The
page box has one in both layouts (a flex child on a phone, a stretched grid item
on the spread); a wrapper between them has an auto height and collapses the lot.

**The 768 to 1023 band needed its own answer** and would have been missed: it is
still one page, a thousand pixels wide, with the same rules running past the
same text. It gets a `md:max-w` measure on both halves, so a wide page reads as
a column of writing with a wide right margin.

**The tape: it is torn at the ENDS and straight along the SIDES.** The old clip
path did exactly the opposite, ragged along the length and guillotined at the
ends, which is the silhouette of a torn strip of paper and of nothing else. Tape
comes off a roll, so its long edges are the width of the roll and the only rough
edges are the two you made tearing it off. It is also **translucent** now, at an
alpha you can see the card through, because every strip here straddles a note
and an opaque one reads as a sticker cut to length.

**And the real bug behind "not stuck": `Sticky` applied its `className` to the
outer positioning wrapper.** That is the element a sibling `Tape` is measured
against, so a caller passing `px-5 py-5` meaning "roomier note" instead inset the
card 20px inside its own box, and the tape at `-top-3` ended up about 32px clear
of the card it was holding down, touching nothing. It hit the attendance sheet
and the install offer. Padding is a `pad` prop now, and `className` positions.

**Four pieces of stationery, and metal is metal.** `Clip`, `Pin` (a closed safety
pin), `Tack` and `Staple` in `entry/paper.tsx`. Everything else in the kit takes
the chapter's ink because a person wrote it; a paper clip was already on the
desk, so it stays steel on every sheet. The tack is the exception, because its
head is plastic, which is why it is the piece that can sit anywhere.

Three things the drawings needed, all found by rendering them at 3x rather than
squinting at a screenshot:

- **The staple's legs are its whole silhouette.** Drawn as a crown alone it is a
  short grey bar, indistinguishable at size from a dash of pencil.
- **The pin's shaft BREAKS where the paper is**, and the two punctures sit on the
  shaft's own line. Set even slightly off it they read as two marks beside a pin
  rather than as the holes it went through, and an unbroken shaft is a pin lying
  on the page.
- **The tack's barrel has to be clearly longer than the dome is wide**, or the
  whole thing is a balloon on a string.

**None of them carries `data-stroke`.** That marker draws a path on as though it
were being written, and a stapled corner arriving stroke by stroke looks like a
doodle of a staple. They take `data-paper`, so they drop onto the page and
settle, which is how they got there.

**The right page gets ONE object, passed in by the caller.** `Notebook` takes a
`mark`, rather than drawing stationery itself, for two reasons: no two chapters
should be held down the same way, and the shell must not import the paper kit,
which imports it back. That cycle has taken this deck to the error boundary once
already.

**Two doodles are hidden past `lg`** (chapter one's and the sign off's): they aim
at the advance, which is now on the other page, and an arrow crossing the gutter
to point at empty paper is exactly the fault they were last rewritten to fix.
The one on the attendance sheet stays at every width, because it aims at "Skip a
class", which does not move. The sign off also lost a stray `px-[var(--gutter)]`
that had it indented 22px past every other chapter.

**The spine is a different drawing from the shut pad's.** Open and flat you see
the coil crossing the gutter as diagonal bars, each rising from a hole in the
left page to the next hole in the right, with the holes drawn OVER the bar's
ends: a wire whose tip stops short of a hole is a wire lying on the page. A
first pass reused the shut pad's 30px pitch with a bar rising 14px across the
gutter, and nearly flat bars stacked that close merge into one striped band, so
the binding read as a zip fastener. Pitch 34, rise 22, and a crease deep enough
that the wire sits in something.

Verified at 320, 390, 900, 1024, 1280 and 1440. On the phone the words still
come down to 56 to 62px at 320 exactly as before, no sheet spills in either
direction, no tap target is under 44px, and the deck numbers 01 to 07. On the
spread every word fits its page, nothing crosses the spine, there is no
horizontal overflow, and with reduced motion forced OFF all 5 paper objects, 4
written lines, 8 strokes and the chapter word finish visible.

### DONE: The spread's page turn, which was not reading as one (2026-08-11)

Reported straight after the spread landed: the page flip does not come on
desktop. It was running. It did not LOOK like anything, and three separate
faults stacked up to make that true.

**The leaf lost every page margin on its first frame.** `--page-top`,
`--page-out` and `--page-in` are declared inline on the pad, and the turning
leaf is a `cloneNode` appended to `document.body`, OUTSIDE the element that
declares them, so they do not inherit. Every `p*-[var(--page-*)]` on the cloned
page then computed to zero: measured 0px against the real 84px and 58px. The
enormous chapter word jumped to the spine the instant you pressed the arrow,
which reads as breakage rather than as motion. The clone is handed the pad's own
computed values now. **Any cloned subtree carries its classes but not the custom
properties they resolve against.**

**A leaf had one face, so half of every turn was the word backwards.** Rotated
past 90 degrees a single element shows its own content mirrored. It is two
elements now, a front and a blank back at `rotateY(180deg)`, each with
`backface-visibility: hidden`, so exactly one is ever facing you: the page you
are turning until it goes edge on, then the reverse of it.

**And it had no shading at all.** Flat cream rotating over flat cream has no
depth cue, so it read as a rectangle sliding rather than a page lifting. Each
face carries a gradient that ramps with the rotation, darkening from the free
edge back toward the binding, and the leaf throws a cast shadow across the page
it is coming over. **On a phone this never came up because the clone is the
whole sheet and covers everything; on the spread the leaf is one page moving
across another in the same colour, which is a completely different problem.**

**The page the leaf came from is hidden while the leaf stands in for it.** It
swings about the spine, so it uncovers the real page from the outer edge inward,
and that page still holds the old contents until the swap: the chapter word was
on screen twice at once, once on the leaf and once ghosting out from under it.
Hidden, what gets uncovered is blank paper, which is what the next page actually
is until it is written on. Restored at the swap, and again in `onComplete` as a
net, since a timeline killed before the swap would otherwise leave half the
spread invisible for good.

**Honest limit on this one:** the construction was verified by building the
identical DOM by hand and holding it at 58 degrees (margins measured back at
84px and 58px, one face visible, no doubled word), but **the motion itself was
never run here**. See the note below: this pane serves zero animation frames, so
the timing and the cleanup are reasoned rather than measured, and this is the
entry to re-read first if the turn misbehaves on a real machine.

**A note for anyone measuring the turn here.** The Browser MCP pane runs
**`requestAnimationFrame` zero times** while it is hidden, measured: 0 frames in
2.3 seconds. GSAP is driven by rAF, so nothing animates at all, a `turning` flag
stays set and a leftover clone sits in the body for ever, which looks exactly
like a broken animation and is not. Build the frame you want statically and
screenshot that instead. The pane also serves a stale frame after the viewport
changes, and re-applying the same `resize_window` is what fixes it.

### DONE: The way in is a spiral notebook (2026-08-10)

The whole entry deck is one spiral bound pad now: cream stock, faint rules, a
wire down the left edge, and sheets you turn. `components/entry/Notebook.tsx` is
the shell, `entry/paper.tsx` the kit it is written with, `entry/inks.ts` the pens
and `entry/pages.ts` the page count. `Welcome`, `InstallGate` and the six
onboarding chapters are all sheets in the same pad.

**Two earlier attempts were rejected and both failures are the useful part.** A
premium orb and glass deck was built and reverted wholesale on request. Then a
first notebook was rejected in detail: "the spiral is missing, only the holes are
there", plus blank space and weak animation. **The spiral was the real one.**

**The sheet is INSET from the screen, and that is the whole trick.** The first
pad drew the paper edge to edge and put the coils on top of it, which gives a
column of punched holes and no wire: a ring needs somewhere to go BEHIND the
paper and come back, and if the paper fills the screen there is no behind. So the
desk shows down the left, the sheet starts after it, and each ring is drawn in
two halves, one tiled layer under the sheet and one over it, with the punched
hole between them. Nothing else makes it read as bound rather than as
perforated.

**The page turn animates a CLONE appended to `document.body`**, hinged on the
wire, and swaps the page at 46% while the sheet is edge on. Same reasoning as the
tab transition already recorded here: React only ever has one page mounted and
these are separate components, so a sheet animated inside the tree is torn out
mid rotation the moment its owner unmounts.

**One pen per page, and the tool is part of the writing.** `inkStyle()` gives
marker, pencil, pen and fine; pencil is a grain image knocked through
`background-clip: text`, which is why it looks drawn rather than faded. Caveat is
loaded as `--font-hand`. **Numbers never take it**: it has no tabular figures, so
the attendance figure and the page number stay in Geist.

**The enormous chapter word survived the move onto paper.** It was dropped in the
rebuild and reported missing ("those bigggg words at the bottom"), which settled
that it is the deck's identity and not decoration: it sits at the foot of every
sheet, in that page's own ink, at 4.2rem stepping to 7.5rem on a laptop.

**It is fitted by measurement, and both halves of that were wrong at first:**

- **Measure the heading's OWN content box**, never the parent's `clientWidth`,
  which includes the page margins and hands the word about 70px it does not
  have. Every word measured as fitting and none was ever shrunk.
- **Measure again after `document.fonts.ready`.** A layout effect runs while
  Caveat is still a fallback face, and the fallback is narrower, so a word that
  will overflow is judged to fit. At 320 that was four of the eight sheets.
  After both: WELCOME, ON HOME, THE LINE and YOUR LOOK come down to 56 to 62px
  and the short ones keep the full size.

**The pad was shrinking under the reader.** The install offer is conditional, so
the pad is eight sheets on a phone and seven on a laptop, and `useDeckPages()`
asked the offer's own hook. But turning past that sheet SNOOZES the offer, which
switches the hook off, so the deck ran 01, 02, then back to 02 and signed off on
07 having just been an eight page pad, losing a rung off the rail on the way. The
answer latches when the sheet actually mounts, in a module scope store, for the
usual reason: the three screens mount at different moments, so a memory held by
any one of them just captures the answer after the dismissal. **It latches on
the sheet being shown, not on the first answer**, because the first client render
is the hydration one and the server always says no.

**Two faces were missing from the welcome crowd**, and they were not missing:
the crowd is composed at 360x372 and placed in percentages, and the box was
302x532, so it stretched vertically and squeezed horizontally until neighbours
buried each other. The box carries `aspect-ratio: 360 / 372` now. Measured after:
eight faces, worst overlap 8%.

**Blank sheets, and the rule that fixed them.** THE LINE had 298px of dead paper
at its foot and the install steps had about 450. Content floats on **`my-auto`,
never `justify-center`**: a flex container treats auto margins as ZERO once free
space goes negative, so tall content top aligns and scrolls, where centring
pushes its own head under the Skip control. That is the exact trap the theme
chapter hit before, and this is the escape from it rather than a rule against
centring.

**Six colour discs cannot fit one row at 320** without going under the 44px touch
floor, so the last one was cut off the sheet edge. Wrapping fixed the clipping
and left one disc under a row of five, which reads as the overflow it is. They
are a 3x2 rack at every width: **making the two rows EQUAL is what turns a wrap
into a composition.**

Verified at 320, 390, 430 and 1280: every word fits with the hand loaded, no
sheet overflows in either direction, the numbers run 01 to 08 on a phone and 01
to 07 on a laptop with the rail matching, and the console is clean.

**A note for anyone screenshotting this deck.** The DevTools MCP serves a stale
frame on the first capture after a page changes, and the frame it serves is
missing the chapter word and sometimes the whole footer. Take a second shot
before believing anything is absent: it cost a false bug report here twice.

**Then it was opened on a real iPhone, and five things only a phone shows up.**

- **Two of the crowd arrived with no features.** Every face cut its eyes and
  mouth in the PAPER colour, which is right on a plain tile, where the head is
  drawn dark. The two accent faces have a pale head on a dark tile, so paper on
  pale was invisible. **Features are cut in whatever is behind the head**, which
  is the tile on those two: the ink at 88% over cream, written out as `#462B74`
  because the cut sits inside an already flattened fill.
- **The advance was the one object that did not belong.** A filled disc with a
  geometric chevron, in the same deep purple on all eight sheets, so it clashed
  with the teal and the green as well as reading as app furniture on a page of
  handwriting. It is **circled in the page's own pen** now, `PenArrow`, one
  stroke with unequal curves that overshoots at the join, nothing filled. The
  rail's live rung takes the page ink too.
- **The install sheet has no arrow at all.** An arrow means "the next page", and
  that sheet is not asking you to read on, it is asking you to leave and install.
  `Notebook` takes an `actionLabel`, and when a sheet names its own way on the
  round control is replaced by a written button: here, "Use in browser instead".
  Chrome's real install dialog stays in the page. **On iOS this sheet correctly
  has no button of its own**, so the named one is the only way past.
- **The doodles pointed at nothing**, which is the worst of both worlds: an
  instruction's weight with none of its content. `Arrow` takes `rotate` and
  `colour`, and each one is aimed at the control on its sheet ("Skip a class",
  the advance) in that page's ink. **A rotated box is bigger than the element**,
  so a negative offset that looked fine unrotated hung 17px into the sheet's
  `overflow-hidden` and lost its tip.
- **The sign off was set at the same size as ordinary writing** while sitting on
  the emptiest sheet, so it read as small rather than as calm. 2.5rem to 3.3rem.

One thing the fixes exposed: **`min-w-0 flex-1` on the rail**. Sized to its own
content, eight rungs plus the number and both controls measured 261px against
the 232px a 320 wide phone has, and the overflow pushed the advance 2px off the
screen. Verified after at 320, 375 and 390: nothing off screen, no control under
44px, no doodle clipped, every word still fits.

### DONE: The page is written on, not printed (2026-08-10)

Reported as the deck not looking live, and it was not a matter of taste: **the
pad had no content entrance at all.** The turn animated, the welcome crowd moved,
and everything else simply appeared. `entry/handwriting.ts` is the answer, and a
sheet now arrives the way a page gets filled: objects are stuck down, the writing
goes on line by line, and the marks that annotate it are drawn last, because you
underline a heading after you have written it.

**Markers on the kit, never per screen code.** Every sheet is composed from the
same paper kit, so the kit carries them and a new page is animated the moment it
is built out of `Sticky`, `Ink` and `Underline`:

| marker | what happens |
| --- | --- |
| `data-paper` | stuck on the page: drops in and settles |
| `data-tilt` | the drift and press layer inside it |
| `data-write` | writing, wiped on left to right (every `Ink`) |
| `data-stroke` | an SVG path, drawn from one end |
| `data-headline` | the chapter word, its own slower stroke |

**`Sticky` is three elements now, and that is the whole discipline.** The outer
is the entrance's (`opacity`, `y`), the middle is the drift's (`rotation`) and
the press's (`scale`), and the note keeps its own inline tilt. Collapsing any two
puts three owners on one transform, which is the trap this file records more
often than any other.

**A wipe, not a fade, and the inset is negative top and bottom.** `inset(-30%
100% -30% -2%)` to `inset(-30% -2% -30% -2%)`: clipping at exactly 0 shaves
ascenders and descenders off a hand face with long tails.

**The idle drift deliberately breaks the no-looping rule**, on the same terms
that made the sign in greeting worth breaking it for: sub-degree, slow, and it
rotates the NOTE rather than the line, so nothing being read ever moves. Each is
seeded and **seeked into its cycle** with `totalTime`, or a page of them breathes
in unison and reads as a page wobble.

**The press is delegated from the sheet root** rather than wired per component,
and writes **scale only**: the drift owns rotation on that exact element, and a
press that also wrote rotation would kill the loop and leave that note dead.

**It starts as the new sheet mounts, 46% through the turn**, so the writing is
already under way when the turning sheet lifts off it. Waiting for the turn to
finish is the mistake this project already made once and reverted: an arrival
that glides in and then sits there before anything moves reads as dead.

Measured at 4x CPU throttle: chapter turns median 16.7ms, worst 22.9 to 29.5ms,
**zero frames over 32ms**, which is unchanged from before the entrance existed.
The two cross-component turns still cost one frame each (66.8 and 48.7ms), and
that is the arriving screen MOUNTING, not the entrance. Verified with reduced
motion ON that all eight sheets are fully visible with nothing unrevealed, that
8 of 8 strokes draw and finish at zero, and that after leaving the deck no
drifting node is still being mutated.

**`gsap.set` and `fromTo` warn on an empty selection**, so both this module and
`playEntrance` guard every part. Not every sheet uses every marker, and the sign
in uses only some, so the console was filling with "GSAP target not found" on
screens that were working perfectly.

### DONE: A time field that could not be filled in on a phone (2026-08-09)

Reported as a validation error that would not go away. The error was the
symptom. **The field was impossible to complete on an iPhone.**

`TimeField` asked for `HH:MM` in one box and set `inputMode="numeric"` to raise
the digits keypad. **That keypad has no colon key**, and `toMin` accepted
nothing else, so on iOS there was no sequence of taps that produced a valid
time. The student in the screenshot was stuck at "9" because the next character
they needed did not exist on their keyboard.

This is the second swing at the same field and the first one caused this one:
the note above records the time inputs once "opened the alphabet", and the fix
was `inputMode="numeric"`, which traded the alphabet for a pad with no
punctuation. **The lesson is that `inputMode` decides which characters a phone
can produce, so it has to be chosen against the format being asked for.**

**The hour and the minute are separate boxes now**, so there is no separator to
type and no format to get wrong, and `toMin` takes two strings and parses no
punctuation at all. The AM/PM control is unchanged.

Four things the rebuild needed:

- **The error is cleared by any edit.** It was only ever set in `submit()` and
  never unset, so it sat under the form contradicting the field being fixed.
  Every field reports through one `edit()` wrapper, which is what makes that
  impossible to forget on a new field.
- **The caret advances when the hour cannot grow.** Two digits is always whole,
  and so is a single 2 to 9, since the hours run 1 to 12 and only a leading 1 or
  0 can begin a longer one. Without the second case, "2 o'clock" left the caret
  in a field it had already finished with.
- **The blur padding has to read the ELEMENT, not the prop.** The hour blurs
  itself by moving the caret on from inside its own `onChange`, before React has
  re-rendered, so the `value` in that closure is still the pre-keystroke one and
  "2" silently never settled to "02". Measured: it stayed "2" until the handler
  read `e.currentTarget.value`.
- **44px in both directions.** The inputs came out 44 wide but 22 tall. The
  height is padding pulled back out as negative margin, so the target clears the
  floor and the box keeps the 65px it had, the same trick the Schedule row uses.

Verified end to end against the real account: typed with digits only, "2" then
"20" then "3" then "10" lands a class at 02:20 to 03:10 PM between Discrete
Mathematics and Machine Learning, and the test class was removed afterwards.
Seven invalid cases (hour 13, hour 0, minute 70, empty hour, end before start,
end equal to start, no title) are each refused with their own wording and none
of them saves anything. Checked at 320 and 384 and in Brutal.

**Noticed and NOT fixed:** in Brutal a placeholder is nearly indistinguishable
from a real value, so the empty Class name field reads as though it already says
"Makeup lab". That is `placeholder:text-text-3` against Brutal's cream, it
affects every field in the app, and it wants a decision rather than a patch here.

### DONE: The entry deck's black bands, and the greeting under the numeral (2026-08-09)

Two reports from real phones, both invisible on a desktop.

**The entry deck sat inside two black bands on an iPhone.** Reported as "not in
full screen". The deck is `fixed inset-0` and paints its own field, so the
instinct is that the overlay is coming up short. It is not, and no amount of
covering the viewport would have helped: **the bands are not the viewport.**

Safari's own chrome owns the status bar and the toolbar, and tints them from
`theme-color` and from the page CANVAS. The canvas is not the overlay. It is
`body`, because `globals.css` paints `--color-ink-0` there and `html` carries no
background of its own, so the canvas stayed the app's near black while the deck
was warm brown.

`EntryChapter` had only ever set the meta. `Onboarding` had the meta AND
`documentElement`, but **not `body`, which is the one that actually supplies the
canvas here**, so it was half fixed in one place and not at all in the other.
Both now paint all three, and both hand them back on the way out. Verified: on
the welcome, meta, `html` and `body` all read `#331206`, then `#1B0B3B` on the
next chapter, and after leaving the deck both inline styles are gone, `body` is
back to `#000000` and the meta to the theme's own bar colour.

**This does not remove Safari's toolbar**, which nothing on the page can do. It
makes every surface the page controls the chapter's colour. The genuinely full
screen version is the installed PWA, which is what the install chapter is for.

**The greeting ran across the day-order numeral.** Reported from an S24 Ultra as
the layout overlapping. The numeral is an `absolute right-0` sibling of the
content column, and the greeting had no right bound at all, so it ran underneath
and, being later in the DOM, painted on top of it.

**It was the common case, not a long-name edge case.** Measured at 384px: six of
eight ordinary first names collided, by up to 82px, including the tester's own
by 59px. It had gone unnoticed because the numeral is `text-ink-2`, nearly
invisible on Ink, so on most themes the collision reads as slightly fuzzy text
rather than as a fault.

The greeting now reserves the numeral's column, and only while the numeral is on
screen, since a holiday has no day order and the line should get its width back.
Three things the fix needed that the first pass did not have:

- **`break-words`**, or a name too long for the reserved line overflows straight
  back into the numeral. Measured: `Venkateswaran` still hit it by 19px until
  this went on. It only ever engages at about 13 characters.
- **The numeral steps down to `8rem` below 360px.** At `11rem` it is 176px tall
  and about a third of the width of a 320px column, which left so little beside
  it that `break-words` split the GREETING itself into "Afterno / on,". Shrinking
  the reserve without shrinking the numeral just moves the problem.
- The reserve steps with it (`5.25rem`, then `7.5rem` past 360px).

Verified at 320, 384 and 1280: every name from 5 to 16 characters clears the
numeral, the verb never breaks mid-word, one line on desktop and two on a phone,
and no horizontal overflow anywhere.

### DONE: The welcome crowd is alive, and the face generator was half broken (2026-08-09)

Reported as the welcome screen being dull. It was not decoration missing, it
was three things, and the third turned out to be a real bug in shipped code.

**The crowd was frozen.** Eight generated faces at fixed rotations. The face
system's signature everywhere else is that it REACTS (`ProfileMark` blinks and
ducks on press), so eight motionless copies of that drawing read as wallpaper.
**It also had no entrance of its own**: the faces carried `data-in`, so
`EntryChapter` faded all eight up on the same uniform blur wave it gives a
paragraph of text. And it was **the only screen in the deck with nothing to
touch**, where chapter three skips a class and chapter four picks a theme.

Now it gathers, breathes, blinks and answers. `Welcome.tsx` owns all of it in
one `gsap.context`, reverted on unmount.

**The structure is what keeps it safe, not remembering the rule.** Three systems
write to each face, so each gets its own element:

    [data-face]   the drift only:      x, y, rotation
      [data-pop]  entrance and press:  scale, opacity, and the resting blur

Neither carries `data-in`, so the deck's generic entrance cannot touch the
crowd. Base rotation is set with `gsap.set`, never inline.

- **The gather** springs each face from `scale 0.55` on `EASE.pop`, staggered
  `from: "center"`. Measured: the middle pair lands at 349ms and the rest follow
  in symmetric pairs at 482, 616 and 766ms, every face overshooting to 1.113 and
  settling at exactly 1 and its own resting opacity.
- **The breath** is one yoyo per face, seeded from `hashSeed(seed)` and seeked
  with `drift.totalTime(phase * period * 2)` so the crowd never pulses as one.
  Near faces travel further and slower than distant ones, which is the parallax:
  measured y travel ranges from +/-2.1px on the furthest to +/-5.5px on the
  nearest, with all eight at distinct positions at any instant.
- **The blink is a timeline, and that is load bearing.** A recursive
  `gsap.delayedCall` is created inside a later callback, which is OUTSIDE the
  context's collection window, so `ctx.revert()` would not kill it and it would
  blink detached nodes for ever after the screen unmounted, which it does the
  moment Continue is pressed. Verified: after advancing, none of the 16 watched
  elements moved across 8 seconds, longer than the slowest 6.1s gap.
- **A press restarts that same timeline rather than tweening the eyes.** A
  second tween on `scaleY` with `overwrite: "auto"` would kill the loop and that
  face would never blink again. One owner per property, the standing trap.

**The resting opacity is written inline AS WELL AS by the tween**, and that is a
net rather than a duplicate. The entrance is a `fromTo` from 0, so a context
reverted mid-flight hands the element back to whatever was inline before it:
with this that is a visible face, without it the crowd is gone for good.

**Blur is the fourth depth cue and has to stay sub-pixel.** A first pass ran to
1.5px and the distant faces stopped being faces: they are also the smallest, so
the same blur eats far more of a 54px drawing than of a 124px one. It rests on
the inner span, never animated, so it rasterises once while the parent drifts on
the compositor. **Cost, measured at 4x CPU throttle against a static control on
the same page: median 16.7ms and p95 17.6ms in BOTH runs.** The animation is
free; the rare spike is ambient and present with the crowd frozen too.

**Then the console said `rotate(undefined 12 11)`, sixteen times, and that was
not new.** `faceFor` used SIGNED shifts (`h >> 2`) on a value `hashSeed` returns
as a uint32. A signed shift converts back to int32 first, so any hash with its
top bit set came out negative, and **a negative `%` stays negative in JavaScript
and indexes off the FRONT of the list**. Measured over 2000 registration
numbers:

| | broken | fixed |
| --- | --- | --- |
| tilt `undefined` (invalid SVG attribute) | 39.5% | 0 |
| no top | 58% | 25% |
| perfectly level head | 49% | 17% |
| distinct rendered characters | 488 | 566 |

So most students were bald and half were level, when the comment on `tilt` says
in as many words that a level head looks lifeless. Every shift is `>>>` now.
**This changes the character an existing registration number draws, once**: a
fair price, since the face is generated rather than chosen, nothing about it is
stored, and the property that matters, one number to one character, is untouched.
The crowd's eight seeds were re-checked against the fixed generator and are
better than before: all four tops, all three eye types, all four mouths, eight
distinct characters out of eight.

Also: the two accent faces are the only colour, `Advance` finally fires a haptic
(the welcome and the install offer were the two dead-feeling screens in a deck
where every other control answers), and `ProfileFace` now carries `data-head`
and `data-eyes` so a caller can drive it. `SideNav`, the other consumer, drives
nothing and renders exactly as before.

**A note on verifying anything on this screen.** The headless Chrome behind the
DevTools MCP reports `prefers-reduced-motion: reduce`, so every measurement
above needed `matchMedia` patched through an `initScript`. Unlike the entrance
system on the app screens, this deck has NO CSS start state (`globals.css` hides
`[data-reveal]`, `[data-word]` and `[data-draw]`, never `[data-in]`), so the
patch alone is enough here and no CSS has to be injected.

### DONE: Desktop fills the window (2026-08-09)

Reported as a lot of blank space down both sides on a laptop, the sign in screen
included. The content column was capped (`lg:max-w-5xl` in `AppShell`,
`lg:max-w-6xl` on the entry screen), so a 1440 window put ~200px of dead page on
each side of everything.

**The caps are gone past `lg`, replaced by a gutter** (`lg:px-10 xl:px-16`, and
`lg:px-12 xl:px-20` on the entry screen). **The masthead and the restore frame
had to move with it**: the masthead carried the same cap, and if the two columns
disagree the section label stops lining up with the content under it and the
skeleton sits in a different column from the screen that replaces it, so the
page jumps on arrival.

**This deliberately reverses the reasoning recorded when the desktop layout was
first built**, which capped the column on the grounds that stretching phone
composed content reads as the page zoomed rather than as more app. That is still
true of some of it, and the request was made twice with the caps in place. If it
is ever revisited, the alternative is a real two column composition per screen,
not a narrower cap: **a stash of exactly that exists** and was rejected.

**Nothing below `lg` changed.** Every edit is behind a breakpoint prefix, and the
phone was re-measured afterwards at 390: column still full width, calendar cells
still 52px, no overflow.

Two things needed a second pass once the width was free:

- **Calendar cells became a 3:1 letterbox.** At full width each is ~150px across
  while still 52px tall. They get `lg:h-[84px]`, height only, so the phone grid
  is untouched.
- **The entry greeting was lost in the wider column** and is `7rem` past `lg`.
  Sized by MEASUREMENT, not taste: all nine scripts render stacked in one grid
  cell, so one sample gives the widest of them, and at 7rem that is 506px in a
  613px column. A first attempt read 613 against 607 and looked like an overflow;
  it was the wrapper being measured rather than the words. **Measure
  `box.children`, not every span in the header.**

### DONE: A key that overwrote itself, and the sign-out loop it caused (2026-08-08, latest)

**The saved session was being destroyed by the app itself, and the symptom was
a student signed out on launch for no visible reason.** Each recovery cost a
real portal sign-in against the `SI503` daily cap, so the bug charged the
student every time it fired.

Diagnosed by measurement, not by reading: `skipp.cred` was intact and unchanged
at 101 bytes, IndexedDB held a valid non-extractable AES-GCM key, and
`crypto.subtle.decrypt` threw `OperationError`. Blob good, key good, pair
broken, so a DIFFERENT key had been written over the right one.

**`readKey()` closed half the hole and left the other half open.** Decryption
was made read-only so a transient miss could not mint a replacement, and the
comment on it says exactly that. But `getOrCreateKey()` still mints on a miss,
and `encryptJSON` calls it, and **`saveSnapshot` runs after every successful
fetch**. So one flaky IndexedDB read while caching a snapshot generated a fresh
key, `idbPut` wrote it over the good one, and the credential blob encrypted with
the old key became permanently unreadable. Nothing looked corrupt afterwards,
which is why it read as random.

**A key is now never minted over existing ciphertext.** If a blob is present and
the key cannot be read, the honest conclusion is that the READ failed, not that
this is a first run. Refusing costs nothing: the snapshot simply is not cached
that time, and every caller already treats persistence as best effort.

**`saveCredentials` clears both blobs first**, and that is what stops the guard
becoming a trap: a fresh sign-in is the one moment where replacing the key is
legitimate, and without the clear a device whose key really was lost could never
store a session again, blocked by ciphertext it could no longer read.

Verified with **6 assertions against the real module** (jiti, stubbed IndexedDB
and localStorage, no browser): the round trip, that a forced read miss during
`saveSnapshot` leaves the login intact and the blob byte-identical, that a clean
device can still mint a key, and that an orphaned blob reads as signed out and
can be signed into again. **The same test fails on the old code**, on exactly
the one assertion, which is what proves the fix rather than the intention.

**Two notes for anyone testing this by hand.** `indexedDB.deleteDatabase()` is
asynchronous and blocks while a connection is open: firing it and moving on lands
the delete AFTER the next key is minted and orphans the blob all over again, so
await `onsuccess` and check `indexedDB.databases()`. And Node 22 exposes a
read-only `crypto` global, so a test cannot assign `globalThis.crypto` (the same
trap `navigator` already has in the notify tests); it is already webcrypto, so
just use it.

### DONE: Schedule reads live, and the calendar opens (2026-08-08, latest)

**The clock was read once during render.** `nowMinutes()` sat in the component
body, so "Now" and "Next" froze at whatever minute the screen happened to mount
on and only corrected when something unrelated re-rendered: a class could sit
marked live long after it had ended. `useNowMinutes()` (`lib/useNow.ts`) ticks
**on the minute boundary**, not every 30s, because everything derived from it is
quoted in whole minutes and a mid-minute wake-up only re-renders the tree to
paint identical text. It lives in its own file so `lib/schedule.ts` stays a
plain logic module that node test scripts can import.

**The running class is marked in place and nowhere else**: a `LIVE NOW` chip, an
accent spine, and "Ends in 30 min" counting down.

**A sticky "next class" bar and a tinted panel behind the live row were both
built and removed on request.** Do not rebuild either. The bar duplicated a row
already on screen, and the tint was a second box competing with the dotted box
that now means optional. Removing the tint also removed a theme collision it had
needed a patch for: a rounded panel drawn behind a row reads as a misaligned
second box the moment Brutal turns that row into a hard bordered card. **Any new
decoration drawn behind a row will hit that same wall.**

**The optional control is a CHECKBOX and one word.** It has now been through
three shapes, and the failure of the first two is the useful part:
- "Make optional here" was a text button naming its own OUTCOME, so the row
  never said which state it was actually in. You had to read an instruction and
  invert it.
- A switch labelled "Attending" / "Optional" was rejected as confusing, and
  fairly: a switch needs a second word to say which way is which, so it makes
  you read a label to work out what the control means. **A ticked box needs no
  opposite.** Unticked simply means not optional.

**An optional class is dimmed to 25% and its SPINE BREAKS.** No box: two were
built and both were rejected, and the reason is in section 8. A box round the
row could only ever enclose the details column, leaving the times outside it, and
filled blocks are banned outright here because content is set as a page rather
than stacked in containers. The timeline already owns a device meaning "this is
your day", so the honest way to say "you are not in this one" is to break it
rather than to draw a container beside it.

The dash needs a **border**, not a background: a 1px element filled with colour
has nothing to dash.

**25%, and only the spine makes that safe.** 30% was once reported as unreadable
and was rightly raised, but the fade was carrying the whole meaning then and had
to stay legible enough to study. Now the spine says it first, so the details are
there to confirm rather than to decode, and the type is free to go further back
than it ever could before.

**The three material themes hide `[data-spine]`**, since their cards already do
the separating, so an optional class there would read as nothing more than a
faintly faded card. `[data-optional]` marks the row and each of them dashes its
own card edge instead. Clay draws no border at all normally, so it is given one
rather than restyled. **Any device built on the spine needs this same pass.**

**A day sheet on the Calendar was built and removed on request** (it listed the
day's classes, the free gaps and a styled empty state). Tapping a date does what
it always did: writes the day out above the grid. Do not rebuild it.
**Superseded 2026-10-31:** a date's classes were asked for again, as a small
popup at the date rather than a sheet. See "Tap a date, see its classes".

**On a holiday the NAME leads and "Holiday" is the supporting line.** The
category is already obvious from the coloured square; which holiday it is, is
what you tapped to find out.

**A holiday is marked with an accent dot** in the slot where a working day
carries its day order. One slot, three states: a day order, a dot, or nothing.
A tinted square behind the whole numeral was tried as a louder alternative and
removed on request; the dot is the version that stays.

Verified against a real account: all five day orders, mid-class, before the first
class, after the last, a holiday selected and unselected, 320 and 430 wide, and
the five themes.

### DONE: Holidays are visible on Calendar (2026-08-07)

Reported as "upcoming holidays needs to be added in the calendar page". A list
was already there, at the very bottom, titled "Coming up". **The real fault was
that the grid, which is the screen, could not show a holiday at all**: a holiday
has no day order, so it rendered exactly like a Sunday. Nothing above the fold
distinguished Independence Day from the weekend beside it.

**One slot, three states.** The cell already reserves a line under the numeral
for its day-order figure, and on a day off that line was empty. A working day
shows its day order, a holiday shows a **dot**, a weekend shows nothing. The
holiday's numeral also sits at `text-2`, between a working day and a weekend,
because a holiday is not a dead square: it is the one empty day worth going
looking for. Verified the dot lands on exactly the two August holidays and not
on any Sunday, and survives Brutal, Clay and Terminal at a real 4px.

**The list under the grid is scoped to the month on screen**, because that is
the question the month rail has just been used to ask. A first pass listed the
whole term there and was rejected: the section sits directly under a month you
navigated to deliberately, so answering with December is answering a question
nobody asked. The whole term lives behind **"See all days off"**, a sheet
grouped under month headings (`components/HolidaysSheet.tsx`), chronological
rather than ranked, because it is the thing you open when booking a train and a
list sorted by anything but time is a list you have to search.

**The section never disappears, not even in a month with nothing in it.** An
empty month is exactly when a student wants to know where the next break is, so
it names the next one and how far off it is. It also means the way through to
the full term cannot vanish with the list, which is what made "hide it when
empty" the wrong answer.

**The list says how long the break is, which the grid cannot.** A holiday on a
Wednesday is a day off; the same holiday on a Friday is three. `termHolidays`
in `lib/holidays.ts` walks out to both ends of the run of dayOrder-less days
around each one, so the count comes from the calendar rather than from guessing
at weekdays, which also handles two holidays landing back to back. The sheet
leads with the two numbers worth knowing: days off left, and how many of them
are long weekends.

**A run carries its dates, and that is the useful half.** "3 days off" does not
tell you WHICH three, and a run does not have to start on the holiday: Vinayakar
Chathurthi is a Monday, so the break really begins on the Saturday before it
(`Sep 12 to 14`). The month is only repeated when the range crosses one
(`Oct 31 to Nov 2`).

**`holidayName()` also renames what the portal calls things.** It writes
"Deepavali"; students say Diwali. The map is presentation only, keyed on the
cleaned lowercased name, so the planner text stays untouched wherever it is
parsed and a spelling can never affect which dates are days off. Home and
Schedule were each stripping the " - Holiday" suffix with their own inline
regex, so they now go through the same function: one name for one day, on every
screen.

**One row component, two views.** `components/HolidayRow.tsx` is shared by the
month list and the sheet, because a row that says "4 days off" in one place and
something else in the other is how two screens start disagreeing about one term.

**The update announces itself once** (`components/WhatsNewSheet.tsx`,
`lib/whatsNew.ts`), as a sheet rather than a takeover: it is a nice addition,
not a thing standing between a student and their attendance.

**It shows THEIR next long weekend, not a screenshot.** Somebody else's term is
an advert; your own four day break is a reason to open the calendar. With no
calendar from the portal it falls back to plain description rather than
inventing one, which is a real case (attendance and marks can be gated).

**Two things about it are load bearing:**

- **A brand new student must never see it.** They have never seen a Skipp
  without holidays, so "Skipp is updated" is an interruption during their first
  run announcing a change they cannot perceive. There is no record of which
  build a device last ran, so the proxy is **whether a saved session already
  exists**, and `claimIfNewDevice()` has to run on the ENTRY screen, before the
  password is submitted. A minute later a new student has credentials too and
  the two are indistinguishable. Verified both ways: a wiped device silently
  claims the flag and stays quiet through sign in, while a device with a saved
  session gets the sheet on next launch and never again.
- **It waits ~2.1s before rising.** The launch overlay is `z-100` and a Sheet is
  `z-50`, so without the hold it slides up entirely behind the splash and is
  simply THERE when the splash lifts. `riseAt` is at module scope for the usual
  reason: **AppShell remounts on every navigation**, so a timer owned by the
  component restarts on every tab tap and can be outrun indefinitely.

**Never two overlays at once.** The install gate is a full screen takeover, so a
sheet raised behind it would be dismissed unseen and marked as read. Whichever
is not shown this launch is still waiting on the next.

Three things that only showed up against the **real captured planner**, and
would all have passed against invented data:
- **Christmas read "24 days off".** It sits three weeks past the last working
  day, so its run swallowed the whole tail of the term. A run only means
  something if you have to come back from it: `resumes` checks that a working
  day follows, and those holidays now read "after the term" instead.
- **Ayutha Pooja and Vijaya Dasami are consecutive**, so both claimed the same
  four days. Only the first holiday in a run gets to announce it (`runLead`).
- **Independence Day 2026 is a Saturday.** A holiday that falls on a weekend is
  a holiday you do not get, and saying so is more use than saying nothing.

The run walk is clamped at today for a break still to come, so one already half
spent is described by what is left of it; a break already gone is measured
whole, since there is nothing left to clamp. Past holidays keep their place in
the month list, dimmed and marked "gone", rather than being dropped: a month you
have scrolled back to should still say what happened in it.

Verified with **31 assertions against the real captured planner** (jiti, no
browser and no portal sign-in), which is the only reason the three above were
caught. Invented holidays land on convenient weekdays and never sit past the end
of term.

### DONE: The install takeover, and real notifications (2026-08-03)

**The install prompt is a full screen takeover now**, `components/InstallGate.tsx`,
replacing the dismissible sheet (`InstallPrompt.tsx` is deleted). A sheet is what
you use to ask; this asks with the whole screen, because the installed app is a
different product: no browser chrome eating a fifth of the display, an instant
start from the local copy, and **on iOS it is the only context that can receive a
notification at all**.

**Placement is the part worth keeping.** It is offered to a SIGNED OUT visitor,
ahead of the onboarding deck. On iOS an installed app gets its own storage
container, so a student who plays the deck in Safari and only then installs does
the whole thing twice and spends a second sign-in against the daily cap. Offering
first means deck and sign-in happen once, inside the real app. It is still
mounted in `AppShell` for someone already signed in through a browser, and only
that path shows the "you will sign in again" caveat.

**It still never blocks**, per the earlier entry: there is no way to observe that
somebody made a shortcut, so a wall would trap anyone whose browser cannot
install. The way past is quiet, not absent.

Two layout bugs found by measuring, both invisible in a screenshot:
- **The content ran 899px against an 844px iPhone**, putting "continue in
  browser" at y=831 and off the bottom of anything shorter. The reading half
  scrolls and **the actions are pinned**, so the escape is reachable at any
  height. Verified on a 667px iPhone SE: link fully on screen, hittable, 44px.
- **The signature rule measured `height: 0`.** It is a flex child in a column
  that overflows, and a 1px box with no content has nothing to hold it open, so
  flex shrank it away while its accent tick still floated in mid air. It needs
  `shrink-0`. **Any hairline inside an overflowing flex column needs this.**

**Notifications are local, raised by the app itself** (`lib/notify.ts`,
`components/NotifyOnOpen.tsx`). No server, no push subscription, no stored
schedule. The app asks for permission once, then raises a notification when it
NOTICES something: a class within `CLASS_LEAD_MIN` (30) on open or foreground,
and what the portal recorded, from `installSnapshot`, the single door fresh data
enters by.

**A full Web Push scheduler was built and then removed on request** (backend
`core/push.py`, `/push/*` routes, an Upstash store, a per minute cron, VAPID).
Do not rebuild it without being asked. It worked and was tested, but it is a
real database of other students' class times, and the version people actually
want, attendance announced the INSTANT it changes, is worse still: it needs a
server polling the portal with every student's password, spending 24 to 48
sign-ins each per day against a hard cap (`SI503`) and a CAPTCHA (`IN108`). That
does not trade privacy for a feature, it locks students out of their own portal.

**So these arrive when Skipp is opened, not while it is closed**, and the
Profile copy says exactly that. The web cannot schedule a notification for later
on device: Notification Triggers never shipped and Safari never had it. What
this does buy is a notification that persists in the tray after a glance.

Three traps, all found by testing rather than by reading:
- **`navigator.serviceWorker.ready` never settles when no worker is
  registered.** It waits for one to activate, so it neither resolves nor
  rejects and a `try/catch` cannot save you: `await` on it hangs for ever. In
  dev the worker is registered in production only, so this hung every time.
  Use `getRegistration()`, which resolves either way. (It has to go through the
  worker at all because **mobile browsers do not support the `new
  Notification()` constructor**.)
- **Do not mark a class "announced" before the notification actually showed.**
  The first version recorded it up front, which permanently suppressed that
  class whenever nothing was raised, the ordinary case with notifications off.
  `notifyClassSoon` returns whether it showed, and only then is it recorded.
- **Permission cannot be revoked from JavaScript**, so "off" cannot mean
  revoking it. `skipp.notify` in localStorage is the real switch, and the only
  honest one: it stops us raising them.

Tags are per class per day, so opening the app five times in twenty minutes
updates one tray entry instead of stacking five. iOS refuses notifications
entirely until the app is installed, so the setting points at the install steps
rather than showing a dead switch.

Verified with **24 assertions against the real module** (jiti, stubbed
`navigator`/`localStorage`/`Notification`, no browser and no portal sign-in):
the window boundaries, the exact copy, the tags, silence while off, the
attendance wording, and that a missing service worker returns false rather than
hanging. Note Node 22 ships a read-only `navigator`, which has to be redefined
with `Object.defineProperty` to stub.

### DONE: The sign-in budget, defended in code (2026-07-30, latest)
**A CAPTCHA (`IN108`) was earned during UI work on this project, and it was the
tooling that earned it.** `apiBase()` resolves to `localhost:8000` in dev, a
local backend was up, and `SessionContext` background-refreshes on **every**
rehydrate whose cache is stale. Repeatedly reloading a signed-in dev page to
look at a logo is therefore repeatedly signing in to the real portal, silently,
with no spinner to give it away. **Reloading the authed app is not free.** Stop
the backend, or point `NEXT_PUBLIC_API_URL` at a dead host, before UI work.

That prompted four fixes, all in `SessionContext.tsx` unless noted:

1. **`STALE_MS` 15 min to 1 hour.** Faculty mark attendance a handful of times a
   day. A tighter window spends sign-ins fetching data that has not changed.
2. **`MANUAL_MIN_MS` (5 min) under pull to refresh.** `refresh()` had no guard at
   all, so ten pulls was ten real sign-ins. Worst case is now 12 an hour from a
   determined puller instead of unbounded.
3. **`COOLDOWN_MS` (30 min) after a refusal.** Every path swallowed rate limits
   with a bare `catch {}`, so a CAPTCHA'd student kept knocking on every launch
   and every foreground. **The limits only clear if we stop knocking**, so this
   is what separates a short cooldown from a lost day. `cooldownUntil` is at
   module scope deliberately: every navigation remounts the provider, and a
   fresh mount must not forget it is meant to be standing down.
4. **A rate limit no longer signs the student out.** HTTP 429 arrives as
   `AuthError`, and the rehydrate path did `if (e instanceof AuthError)
   clearCredentials()` while its own comment claimed rate limits were exempt. So
   being rate limited wiped the saved session, the student retyped their
   password, and that spent another sign-in against the limit they had just hit.
   Now gated on `isBadCredentials()`, which is `user_not_found` or
   `wrong_password` only.

**`refresh()` now resolves with a `RefreshOutcome`** (`updated` / `fresh` /
`cooldown` / `failed`) so the UI can say what actually happened.

**The pull arms, and answers on release** (`PullToRefresh.tsx`). Past the
threshold the arrow flips and the pill takes the accent, so the trigger point is
discoverable by feel; the outcome then appears in the pill ("Up to date, checked
2 min ago") and holds 1.25s before retracting. **It must never spin as though it
fetched when it did not**, or the one control meaning "go and look" stops
meaning anything. A tick is shown only for `fresh`, since a refusal is not a
success.

- **The state styling lives on an inner pill, not on the badge**, because GSAP's
  quickSetters own the badge's `y`, `scale` and `opacity`. Same standing rule:
  never let two systems write one property.
- Verified the gate arithmetic with a node script (10 cases: the 5 min floor,
  the 1 hour window, cooldown blocking both paths, and both resuming after it).
  No portal sign-in was spent doing it.

### DONE: New mark, a mortarboard on the line (2026-07-30, latest)
**A skip button was built first and rejected**: "i dont want a skipp button as a
logo, i want something creative to do with collage, studies". It was a clever
pun (Skipp is literally a skip button) but it read as a media app, which is the
wrong shelf entirely. Do not rebuild it.

**The mark is a mortarboard sitting on a rule.** The cap says college without a
word of explanation, and the rule under it is the app's own device, the same
hairline the 75% tick sits on across every screen. So it reads as "a student,
and the line they answer to".

- **The tassel is the only accent, and it does two jobs**: it is the detail that
  makes a cap a cap, and the one vertical against all those horizontals, which
  is what stops the mark reading as a flat stack.
- **The tuft has to be clearly wider than the cord.** At equal weights the two
  merge into one plain stick and the tassel stops reading as a tassel.
- **`lib/logo.ts` is the single source of truth for the geometry**, and
  `scripts/make-icons.mjs` imports it (through `jiti`, which lets a plain node
  script read the TS) and draws the PNGs with `sharp`. The icon and the mark on
  screen cannot drift, because the paths exist once. Re-run with
  `node scripts/make-icons.mjs` from `frontend/` after any change to the shape.
- **The maskable icon is now its own file.** The manifest pointed the maskable
  purpose at the rounded tile, so a platform cropping to a circle would have
  clipped an already rounded icon twice. `icon-maskable-512.png` is full bleed
  with the mark pulled further in.
- Verified legible down to **16px** by rendering the tile at 16 / 32 / 64 / 120.

**The wordmark carries its signature on the double p**: the second one is set in
the accent and the pair is tracked tight, which turns the odd thing about the
name into a deliberate detail rather than a typo people squint at. `Wordmark` in
`components/Logo.tsx`, used on the sign in and both onboarding headers, and the
launch colours its last letter to match.

**The launch plays the mark** (`Splash.tsx`): the rule draws and waits, the cap
drops onto it, and the tassel swings from the landing, pivoted where it is tied
on. Measured on a real run: cap `y` **-26 to 0** over 32 values, rule `scaleX`
**0 to 1** over 16, tassel **-24 degrees, overshooting to +6.6, settling at 0**
over 27. Total **1.79s**.

**Three traps worth keeping:**
- **A swinging SVG child needs `svgOrigin`, not `transformOrigin`.** The pivot is
  a point on the cap, not on the tassel's own box, and `transform-box: fill-box`
  would pin it to the box. `TASSEL_PIVOT` is exported for exactly this.
- **The launch cannot be screenshotted at speed.** It is over before a tool call
  lands, and GSAP is not on `window` in a bundled app so it cannot be slowed
  from an `initScript`. Either measure it from a sampler installed as an
  `initScript`, or add a temporary `tl.timeScale()` in the file, look, and take
  it out again.
- **Scope that sampler to the launch overlay.** A first attempt queried the
  document, kept matching the sign in header's static Logo after the overlay had
  gone, and `getComputedStyle().transform` of `"none"` is truthy, so it reported
  a frozen animation that was in fact running perfectly.

### DONE: The profile mark now asks to be pressed (2026-08-02)
Reported that students were not opening the profile at all, which hides the
themes, the display name, the data controls and sign out.

**It was an identicon, and an abstract pattern in a corner reads as
decoration.** It is a little generated CHARACTER now, head and shoulders with
eyes and a mouth: a face needs no explaining, it is obviously you and it is
obviously pressable. Drawn in the **accent** on a tinted tile, so it is also the
only coloured thing in an otherwise monochrome masthead.

`faceFor()` in `lib/mark.ts` picks a top (none, tuft, sweep, cap), eyes (dots,
arcs, wide), a mouth (smile, line, open, smirk), a few degrees of tilt and a
collar, **each from a different slice of the hash**, so adjacent registration
numbers do not draw near identical faces the way sequential ids otherwise
would. 400 numbers gave 282 distinct characters, and the same number always
gives the same one.

**It blinks when you press it**: the eyes squash to 0.12 and spring back with an
overshoot to 1.18 while the head ducks. That is the reason to press it twice,
and a control people press twice is a control they find. The blink needs
`transform-box: fill-box` on the eye group, since **an SVG group scales about
the viewBox origin by default** and the eyes would fly off the face rather than
close.

Features are cut in the page colour rather than drawn in a second hue, so they
survive at 36px where a thin stroke would vanish.

**An unread dot until it has been opened once** (`useSeenProfile` in
`lib/firstRun`, same `useSyncExternalStore` pattern as the intro flag). This is
the right kind of nudge because **it answers itself**: it appears once, it goes
the first time the page is opened, and it never comes back. The server snapshot
claims "seen" so it cannot flash on for somebody who has already been.

Verified: dot present on a fresh device, gone after one visit, flag persisted,
and still gone after navigating away and back.

### DONE: The profile mark is generated (2026-07-29)
`lib/mark.ts` draws a figure from the student's **registration number**, and
`ProfileMark` renders it as SVG. Every student gets a different mark, nobody
chooses anything, and nothing is stored: the same number always draws the same
figure, so it is a pure function of data already on the device.

- **Mirrored down the middle**, identicon style, because a symmetric figure
  reads as a mark at 32px where an arbitrary one reads as noise. 15 generated
  bits reflected into a 5x5 grid, with a single lit cell in the accent so each
  mark has its point of colour in its own place.
- **Seeded by the registration number, not the display name**, so renaming
  yourself does not change your mark.
- A seed that lands nearly empty gets a second pass rather than being rejected,
  which keeps the result a pure function of the number.
- **On press the cells collapse toward the centre and spring back**, staggered
  from the middle out. Measured: 1.00 to 0.30 on the way in, overshooting to
  1.12 and settling on release.
- **`transform-box: fill-box` on every cell.** An SVG element scales about the
  viewBox origin by default, which flings the cells across the tile instead of
  shrinking them where they stand.
- Verified over 400 registration numbers: 400 distinct marks, identical output
  for a repeated seed, 5 to 21 lit cells of 25.

### DONE: A finished day says so instead of fading (2026-07-29)
Reported as "why is day order 2 faded". It was not a rendering fault: day order
2 was **today**, every class on it had ended, and `Block` dimmed a past class to
60%. Confirmed it was nothing else by measuring: all five picker numbers were
byte-identical, and no course was marked optional.

**Past-dimming is gone from Schedule.** The label carries it instead:
"Today · finished" once the last class has ended. Dimming a day you navigated to
*deliberately* hides a schedule you opened in order to read, and the screen
defaults to the upcoming day order, so switching to today was the first thing
anyone would do and it looked broken.

`Now` and `Next` stay, because those are live and useful. The only thing dimmed
in the class list now is an **optional** course, and that says something about
the class rather than about the time of day.

### DONE: Swipe between tabs (2026-07-29)
`lib/useSwipeNav.ts`, attached to the AppShell root. Swiping left or right moves
along the tab bar, and past the threshold it hands over to the **same `pageOut`
the tab bar uses**, so a swipe and a tap end in an identical movement.

- **The screen follows the finger** at 45% of its travel, dropping to 16% at the
  ends of the bar where there is nowhere to go. The commit threshold (68px) is
  then discoverable by feel rather than by guessing.
- **Both touch handlers lock to an axis** on the first real movement.
  `PullToRefresh` previously engaged on any downward drift, so a sideways swipe
  that sagged would start a pull and eat the gesture. Vertical pull verified
  still working afterwards (followed the finger 10, 26, 42, 57px).
- **An open sheet or panel owns the gesture**, and so does a second finger.
- Tab order lives in `lib/tabs.ts`, shared with `BottomNav`, so the bar and the
  gesture can never disagree about which way is left.

**The trap, for the third time:** the effect ran once while `AppShell` was still
showing its restore frame, so `shell.current` was null, and a ref in the
dependency array never changes, so it never ran again. **The gesture silently
did not exist.** It takes a `ready` flag. Identical to the blank leave planner
(`useGsap` without `open`) and worth checking on any future hook that reaches
for a conditionally rendered element.

Verified with synthetic touches: swipe left commits, a 25px swipe springs back
to 0, a vertical drag leaves the page at x 0 and does not navigate, and swipe
right reverses.

### DONE: The transition ghost, and why swiping felt heavy (2026-08-02, latest)
Reported as lag, plus a precise observation worth more than any measurement I
had taken: **"the previous page stays for some time and then fades out."**

**It did, and it was a stacking bug.** The outgoing snapshot was pinned at
`z-index: 25` while `main` was static, so the page you had just LEFT painted on
top of the page you had just asked for, hung there at 45% opacity for the whole
620ms, and vanished when it was removed. Every "depth" tween I had been tuning
was happening in front of the new screen rather than behind it.

`main` is now permanently `relative z-[2] bg-ink-0` and the snapshot sits at
`z-index: 1`. **Permanently, not per transition**: doing it inside `pageIn` left
a window between the new page mounting and the tween starting, and in those four
frames the old page showed through. Measured after: **zero frames on three
different changes where the old screen could show through**.

**The swipe drag ran `document.querySelector` and `gsap.set` on every
touchmove.** A DOM query plus a full property parse per frame, while a finger is
moving. The element is resolved once per gesture now with a `quickSetter` bound
to it, which writes straight to the element and skips the parse. At 4x CPU
throttling the drag holds **17.9ms worst, 16.7ms median, zero frames over 32**.

**Two tuning attempts that made it worse, recorded so they are not repeated:**
- **Shortening the change to 0.46s.** The theory was that a shorter transition
  gives a hitch less time to be noticed. It measured worse (10 dropped frames
  against 8): the same work compressed into fewer frames drops more of them.
- **Removing the snapshot's opacity tween** to get it off the paint path. No
  measurable difference, so the fade stayed off on the simpler grounds that an
  opaque snapshot covered by an opaque screen is what iOS does anyway.

**What is left, honestly.** At 4x throttle a change still costs one or two
dropped frames, and it is the arriving page MOUNTING and running its entrance,
not the transition. No amount of tween tuning touches that; it would need the
screens themselves to render less on arrival. At 1x there is nothing to see.

### DONE: The whole app got a spring (2026-08-02)
Reported that the transitions and the animations generally did not feel fun.
Asked rather than guessed, and the answer was everything: the slide, the way
content lands, taps, and the small stuff. Character chosen: **springy and
playful**, with the leaving screen dropping back.

**`EASE.spring` (`back.out(1.7)`) and `EASE.pop` (`back.out(3)`)** are the new
vocabulary. Overshoot and settle is the difference between an app that moves and
one that enjoys being used, and they are deliberately mild: a nudge past the
target, not a cartoon.

**The transition has depth now.** The leaver scales to 0.92, dims to 0.45 and
travels only a THIRD of the distance while the new screen comes the whole way
over it on a spring. **Two things travelling different distances is what the eye
reads as depth**, and it costs nothing extra.

**Only the snapshot scales.** Scaling the arriving screen too was built and
measured, and it cost a frame or two per change: that is LIVE content, so every
step re-rasterises real text, where the leaver is a dead snapshot that rasters
once.

**Counters must NOT spring.** `back` overshoots past its target, so an
attendance percentage would visibly tick above the real number and come back.
`countTo` keeps `expo.out` for exactly that reason.

**Presses were 0.972, which is invisible.** That is why every control felt
inert. Down is now 0.94 on a fast flat curve, and the release springs past 1 and
settles: **the overshoot on the way back is the part that reads as physical.**
Haptics fire on press too (Android only, as ever).

**The blanket entrance deferral from the day before is reverted.** Holding the
whole entrance until the slide finished fixed the jank and made every arrival
feel dead, the screen gliding in and then sitting there before anything moved.
**Only `revealRows`' ScrollTrigger creation waits now**, since that is the part
that measures the document and costs the frames, while `revealIn` lands on time.

**The cost, honestly.** At 4x CPU throttling the worst frame is 42.5ms with
about one dropped frame per change, against 28.7ms and none for the old flat
translate-only slide. That is the price of the springs and the depth, and it is
a deliberate trade rather than an oversight. If it ever reads as stutter on a
real device, the first thing to try is dropping the leaver's opacity tween,
which is the only part still touching the paint path.

### DONE: The swipe was never the slow part (2026-08-01)
Reported as laggy and buggy. **Traced rather than guessed, and the transform was
innocent.** One tab change showed **56ms of forced reflow, 51ms of it inside
GSAP's `_getComputedProperty`**: that is the ARRIVING screen building its
entrance, `revealIn` plus `revealRows` plus every ScrollTrigger measuring, on
exactly the frames the slide needs. Three dropped frames on a desktop and far
worse on a phone, which reads as a stuttering swipe.

**`useGsap` now waits for the transition before it builds anything.** `pageIn`
records when the slide will end (`transitionEndsAt`, module scope because the
two screens are different React trees) and the hook holds off until then, so the
measuring happens on a still screen.

**Check the blank risk whenever an entrance is delayed.** Reveal targets start
hidden in CSS, so deferring their animation could have left every arriving
screen empty for 620ms, which would have been worse than the jank. Measured with
the real hiding CSS injected and reduced motion forced off: first content
visible at 2ms, **zero frames with targets present and nothing visible**.

The outgoing clone also carries `contain: layout paint` now. It is a dead
snapshot, so the browser should never reflow or repaint the live page on its
account.

Measured after, at **4x CPU throttling** to stand in for a phone: worst frame
28.7ms, median 16.7ms, **zero frames over 32ms**. At 1x it is 20.8ms worst.

**What this does NOT prove.** The reflow total is trace wide, so it cannot show
whether the work moved off the animating frames, only that the same work still
happens somewhere. And the lag was never reproducible here at any throttle. If
it persists on the device, the next honest step is a frame sampler running on
the phone itself rather than another fix aimed at a symptom nobody here can see.

### DONE: Screens turn over, not cut (2026-07-29)
Moving between tabs slides the screen you are leaving off one side while the
next comes in from the other, both on one tween each with identical timing, so
the two read as a single surface turning.

**The first version could not glide, structurally.** It animated the old screen
out, *then* navigated, *then* animated the new one in. Nothing was ever moving
at the same time and the mount sat in the gap, which is what felt like stutter.
React only ever has one screen mounted, so **the other one has to be a
snapshot**: `captureOutgoing()` clones `main` into a fixed, GPU-promoted layer
pinned to its bounding rect (which already includes however far a finger has
dragged it), then navigation happens in the same frame. `pageIn()` moves the
snapshot and the arriving screen together and removes the snapshot on complete.

- **Translate only, no opacity.** Transform stays on the compositor; opacity on
  a full-page element drags it back onto the paint path.
- The clone is pinned by `getBoundingClientRect()`, so a swipe continues from
  where it was released instead of restarting from zero.
- Measured across a transition: worst frame **21ms**, median 17ms, **zero**
  frames over 32ms, and no clone left in the DOM afterwards.

### DONE: The selection travels (2026-07-29)
Tapping a tab slides the selection from the tab you left to the tab you chose,
in every theme. `data-nav-pill` in `BottomNav` is one element sized to the
active tab; each theme decides what it looks like (Brutal fills it with accent,
Clay rounds it, Terminal outlines it in phosphor, the skins get a quiet chip).
The accent dot rides the same measurement, so it is one movement rather than a
dot sliding while a fill jumps.

**It had never actually travelled**, and there were three separate reasons:

1. **`BottomNav` remounts on every navigation.** Every screen renders its own
   `AppShell`, so the fresh bar had no idea where the indicator was and always
   placed it instantly. `lastPlacement` at module scope is what gives it a
   previous position to move from.
2. **React runs mount effects twice in development.** The second run saw the
   indicator already at its destination and overwrote the running tween with a
   zero-duration set. **`gsap.isTweening()` is false in the instant after
   `gsap.to()` is scheduled**, so guarding on it did not help.
3. **The guard's scope was wrong.** Keyed on the route at module scope, it
   survived a remount and left the *new* element unplaced entirely, with no
   inline styles at all. It has to be a **ref**, fresh per mount: a real
   navigation always places, a repeat run never interrupts.

**The pill sits at `z-0` with the links at `z-10`.** At `-z-10` it rendered
behind the bar's own background and was invisible, which in Brutal meant a white
icon on a white bar with the tab apparently missing.

Measured across marks to calendar: 19 distinct positions easing 26px to 384px.

### DONE: Seven themes (2026-07-29, latest)
`lib/theme.ts` holds the registry, `globals.css` holds one block per theme, and
Profile has a swatch grid. **Ink** is the original and the default.

**Tokens alone were not enough, and the reason is the design itself.** The first
attempt swapped colour, radius, shadow and border weight and every theme still
looked like a recolour, correctly called out. The app is deliberately
surface-less: **one use of `rounded-card` and two of the shadow tokens in the
whole codebase**, because the art direction is hairlines and type. Radius and
shadow tokens had nothing to act on.

So the primitives carry markers (`data-surface` on a row, `data-band` on a
section label, `data-meter` on a TrackRule) and the two material themes restyle
those in `globals.css`. The components stay single-source; the theme supplies
the structure. **A theme in this app has to add surfaces, not restyle them,
because there are almost none to begin with.**

`--border-w` joins the radius and shadow tokens, and Tailwind's `.border`
utilities are re-pointed at it by plain rules outside `@layer` (so they win, and
the 1px default leaves the existing look untouched):

| | palette | radius | shadow | border |
| --- | --- | --- | --- | --- |
| Ink, Slate, Mono, Paper, Sand | yes | | | |
| **Brutal** | yes | 0 | hard offset | 2px |
| **Clay** | yes | 18-34px | soft, with an inner highlight | |

Brutal turns every row into a bordered block on a hard offset, section labels
into filled slabs, and the meter into a chunky bordered bar. Clay turns the same
rows into soft filled cards with pill meters and rounded label chips.

**Two things broke on Schedule once rows became cards**, both worth knowing
before adding another material theme:
- **The timeline spine ran through the card**, striking a line through the class
  times. It is the hairline layout's device; a card border already separates, so
  `[data-spine]` is hidden under both material themes.
- **Every hairline is black in Brutal**, so the five day-order tracks merged
  into one continuous rule and swallowed the selection marker, which is also
  near-black. The tracks are faded to 18% and the marker is the accent at 4px.

**Terminal is the third full look**, and it was about an hour, because the
marker vocabulary already existed. The recipe, for a fourth:
1. write the idea as tokens (colour ramp, radius, shadow, `--border-w`),
2. write the rules against the existing markers,
3. sweep the six screens for the known collisions (connecting lines inside
   cards, hairlines merging when every line is one colour, `bleed` escaping a
   card, and never touching `transform` on a button),
4. add it to `THEMES` with `structural: true`.

The only question that decides the cost is whether the idea can be *said* with
the markers. If not, add the marker first, then follow the recipe.

**Type is the biggest lever and was untouched until Terminal.** `--font-sans` is
a token and `body` reads it, so a theme changes the entire feel of the app in
one line. Geist Mono was already being shipped on every page and used nowhere,
so Terminal costs no extra bytes. Its signature is not the colour: it is
monospace, `[ SUBJECTS ]` brackets on section labels via `::before`/`::after`,
segmented meters that read as characters, and `> ` prompts on buttons.

**Fifteen skins now, one per hue** (Ink, Slate, Mono, Paper, Sand plus Rose,
Ember, Gold, Fern, Teal, Azure, Indigo, Violet, and the light Bloom and
Meadow). Nineteen themes in total with the four full looks (Stone was added
2026-08-13, see the entry at the top of this section).

**Each hue tints the whole ink ramp**, not just the accent, the way Slate
already did. A set of skins differing by one small dot would have been the same
complaint as before: colour has to reach the surfaces to be a different room.
**As of 2026-09-07 the skins are generated in OKLCH and their pages are boldly
coloured**, because tinting the ramp at 3% lightness turned out to be the same
complaint in a better disguise. See the entry in section 11.

**There is deliberately no red skin.** Red is `risk`, and a red accent makes a
subject below the line indistinguishable from the furniture. Rose leans pink so
red stays free for trouble. Where an accent still crowds a state colour, **the
state moves, never the rule**: Gold darkens `watch`, Fern turns `safe` toward
teal, Rose and Ember push `risk` clear of the accent. Checked mechanically that
no theme has `accent` equal to `risk`. **That check was too narrow**: Terminal's
accent was byte-identical to its `safe` for months and nothing caught it. Compare
the accent against all three states.

**Only the full looks are tiles on Profile** (three then, four now).
Fifteen colours listed there took
over the page for a choice most people make once. The fourth tile opens
`components/SkinPicker.tsx`: a strip of discs you flick sideways, snapping to
centre, **applying whatever reaches the middle straight away** so the app
recolours live behind the sheet and you choose by looking at the thing rather
than at a swatch. It stays a scrolling list of real buttons rather than a rotary
dial, so a keyboard and a screen reader still work through it in order.

**Under the middle and selected are two different states**, and they part company
when a full look is on: the strip has to park somewhere, so it parks on Ink, but
ringing Ink there would claim a selection that is not in force. Prominence
follows `centred`, the ring and `aria-checked` follow the applied theme, and with
Brutal on nothing is ringed at all.

**The door is a full width row under its own "Skins, colour only" rule, not a
fourth tile.** As a tile it read as a fourth theme and hid the fact that fifteen
more colours were behind it, and it was sitting under "Full looks, rebuilds the
UI" while doing the opposite. A different shape reads as a door.

**The fan is five overlapping discs, each that theme's accent alone**, which
says "a collection" at a glance. The three tone swatch is right in a full size
tile but turns to mush sliced to the 20px a stacked disc shows. The lead disc is
your current skin and is the largest, and the sub-label names it, so the
selection stays visible on Profile; with a full look on it reads just
"15 colours". **A ring cannot mark the lead**: the lead is the current skin, so
an accent border is always exactly the colour of the fill beneath it.

**The picker is two groups**, because they are two different things: **Full
looks** (Brutal, Clay, "rebuilds the UI") above a rule, then **Skins** ("colour
only"). Saying so beats letting someone discover it by trying all seven.

**Both material themes reach every screen**, through markers on the shared
pieces rather than per-screen CSS:

| marker | Brutal | Clay |
| --- | --- | --- |
| `data-surface` (rows) | bordered block on a hard offset | soft filled card |
| `data-band` (section labels) | filled accent slab | rounded chip |
| `data-meter` (TrackRule) | chunky bordered bar | pill |
| `data-nav` | 3px slab, filled active tab | floating rounded bar |
| `data-btn` | offset shadow, presses in on `:active` | soft shadow |
| `data-day` (calendar) | a real grid of boxes | rounded cells |
| `data-spine`, `data-rule` | hidden, the card does the separating | hidden |

**Buttons change `box-shadow` on `:active`, never `transform`.** `pressable()`
already owns that element's transform, and two systems writing one property is
the standing trap in this codebase.

**Screens verified in Brutal and Clay:** Home, Attendance, Marks, Schedule,
Calendar, Profile. Anything added later needs the same pass: a theme that adds
surfaces will collide with any layout that draws its own connecting lines.

**Brutal deliberately breaks the house rules.** §8 says filled blocks are
banned and the accent is ink, never fill. Brutal is loud fill on cream with
black rules. That was the point of choosing "full separate looks": a theme
replaces the art direction rather than tinting it. Ink still obeys every rule.

**Glassmorphism was considered and rejected**, on the grounds that translucency
needs something behind it and a black app has no wallpaper to reveal, so it
degrades to grey panels. Neumorphism was rejected for contrast. Bento grid is a
layout, not a theme.

**Old preferences migrate.** `dark` becomes `ink` and `light` becomes `paper`,
in both `normalizeTheme()` and the pre-paint script; anything unrecognised falls
back to Ink. Verified by compiling the real module and running the script over
dark/light/valid/junk/null.

**The status bar colour is set before paint too.** It used to be applied only by
`setTheme()`, so a Brutal user got a flash of Ink's dark bar on every launch.

### DONE: The scroll edge (2026-07-29)
Content does not stop at the masthead, it fades out under it: one gradient to
the page colour over a now-sticky masthead, extending below the bar so the
effect ends softly rather than at a visible line. `ScrollEdge` in `AppShell`,
so every screen gets it.

**A backdrop-blur version was built and removed on request.** Do not add it
back. It also cost a `backdrop-filter` on a sticky element during scroll, which
is the sort of thing that costs frames on older phones for no functional gain.

**The effect has to live on the masthead itself, not on an overlay.** The
masthead sits inside PullToRefresh's transformed wrapper, which is its own
stacking context, so any sibling overlay raised above the scrolling content
would also cover the profile mark and stop it being tappable. Same containing
block problem as the portalled overlays, different symptom.

**Balance is the whole thing.** The ramp holds `ink-0` to 30% and thins by 70%:
opaque enough behind the bar to keep the label readable, thin enough that words
are still legible on their way out rather than snapping to black. Token based,
verified in the light theme.

### DONE: Reminders (2026-07-29)
`lib/reminders.ts` (the attendance diff plus the feed builder) and a read-only
Reminders section on Home. **`lib/alerts.ts` is deleted**: it was dead code the
audit found, and this replaces it.

**Everything here is derived. There is nothing to configure and nothing to
type.** User-written reminders were built and then removed on request, along
with the sheet that held them; the class lead time was a setting and is now the
constant `CLASS_LEAD_MIN` (30). Do not rebuild either without being asked. What
is left needs no input at all, which is why the section has no controls.

**In-app only, by necessity.** The web cannot schedule a notification for later
on device (Notification Triggers never shipped, Safari never had it). The
alternatives were a server holding push tokens and schedules, which breaks §3
and the disclaimer, or handing the job to the phone's calendar. If push is ever
revisited: iOS allows it only for an installed PWA.

Four sources, merged and sorted by tone:
1. **A class starting** within `CLASS_LEAD_MIN`.
2. **What the portal just marked.** `diffAttendance()` compares each snapshot
   against the last, keyed `code::category` because **a course has separate
   Theory and Practical rows sharing one code**. A subject with no previous
   reading is not a change, or a first sign-in would have every subject announce
   itself.
3. **Attendance standing**: below the line with the number needed, or exactly on
   it where one miss drops you.
4. **The rotation.** A holiday does not advance the day order, so "tomorrow is
   the next number" is often wrong.

**`installSnapshot()` in SessionContext is the single door fresh data enters
by**, so the diff is computed exactly once, at the moment it becomes true. The
cached-rehydrate path deliberately does not diff (same data as last time) but
**does seed the baseline**: without that, the first refresh of a session had
nothing to compare against and silently reported no change however much had been
marked.

**Trap:** `nextWorkingDay()` returns **today** when today is a working day, so
the rotation note first read "Wed, Jul 29 is day order 2" about the day you are
standing in. It needs the first calendar entry strictly after today.

Verified by compiling the real module and running `diffAttendance` over six
cases (no baseline, no change, attended, missed, two held one missed, and a
theory/practical pair). No portal sign-in was spent doing it.

### DONE: Install prompt, asked not enforced (2026-07-29)
`components/InstallPrompt.tsx`, mounted in `AppShell` so it appears once the
student is signed in and looking at their own data.

Chrome hands over a real install dialog through `beforeinstallprompt`. **Safari
has no equivalent**, so iOS gets written steps instead, chosen by user agent
(with the iPadOS-reports-as-Mac case handled via `maxTouchPoints`). Dismissal
snoozes for five days rather than forever, so one stray tap does not lose it.

**It does not gate the app, and should not.** The request was to block use until
a shortcut exists. Three reasons that fails:
- **There is no way to detect that someone made a shortcut.** The only
  observable fact is whether this page is *running* standalone
  (`display-mode: standalone`, or `navigator.standalone` on iOS).
- **On iOS a home screen app gets its own storage container.** Blocking a
  student until they install means signing in again inside the installed app,
  spending a second sign-in against the `SI503` daily cap, on an account that
  has already been CAPTCHA'd for signing in too often.
- Anyone on a laptop, or a browser without standalone support, would be locked
  out of their own attendance with no way through.

If it is ever revisited, the honest version is a **reminder that gets firmer**,
never a wall.

### DONE: Schedule moves with direction, Home greets properly (2026-07-28)

**Fading out and back in still read as a swap, not a movement.** A cross-fade
has no direction, so the eye has nothing to follow. The column now **travels**:
tapping a later day order sends the classes out to the left and brings the new
ones in from the right, and the reverse going back. Measured on a 2 to 5 switch,
`x` runs 0 to -17, then enters at +19 and settles to 0 while opacity runs 3.0 to
0.26 to 4.0. One continuous curve, about 600ms including the height tween.

**Schedule defaults to the same day Home features**, via the same `focusDay()`.
It used to sit on today's day order while Home had already rolled on to
tomorrow's, because `focusDay` moves on once today's classes are over and this
screen used the raw `todayDO`. Two screens describing the same day differently
is the bug; sharing the function is the fix.

Indicators, so the screen says which day it is showing without a sentence:
- The day-order tabs carry a **filled accent dot for today** and a **hollow ring
  for the day that comes next**.
- The label reads "Today" or "Up next, Wed Jul 29".
- On today only, the running class is marked **Now** and the one after it
  **Next**, with a brighter spine. Marking "Next" on any other day order would
  be a lie, so it is scoped to the day it belongs to.

**The greeting was in the wrong slot.** It sat in the masthead, which is an 11px
small-caps label, so "make it bigger" was really "stop putting a sentence in a
caption". The date went back to the masthead and the greeting is now a
`text-hero` line opening the cover, with the verb in `text-2` and the name in
`text-1` so the person is the emphasis. It is time-aware and **deterministic**
(`Morning` / `Afternoon` / `Evening` / `Late one` / `Still up`): copy that
reshuffles every render is a novelty once and noise thereafter.

### DONE: Day-order switching, and the launch (2026-07-28)

**Switching day order is a three-part move, and all three parts matter.**

1. **The entrance was re-running.** `useGsap` had `[activeDO, classes.length]`
   as dependencies, so every tap called `ctx.revert()`, which put every row back
   to the hidden CSS start state, then replayed `revealIn` plus `revealRows`
   (whose ScrollTrigger has to measure before anything below the fold appears).
   That was the one second blank.
2. **Then it still blinked**, because the outgoing classes vanished in a single
   frame and the new ones faded up from nothing. The empty frame between the two
   is what reads as a blink however smooth each half is. Now the rows on screen
   **leave first** (170ms, 16ms stagger) and the swap is committed in the tween's
   `onComplete`. A killed tween never fires `onComplete`, so a second tap
   mid-exit simply supersedes the first.
3. **The column's height is tweened across the swap**, because day orders hold
   different numbers of classes and the section beneath would otherwise snap.

`controlDO` (what was tapped) is deliberately **ahead of** `activeDO` (what is
drawn): the numeral and the sliding rule answer on the touch frame, the classes
follow a beat later. Measured across a switch: opacity
4.0 → 0.12 → 4.0 as one curve, height easing with a **2px** maximum jump per
frame.

Original diagnosis, kept because the dependency trap is the reusable part: `useGsap` had
`[activeDO, classes.length]` as dependencies, so every day-order tap ran
`ctx.revert()`, which put every row back to the hidden CSS start state, then
replayed `revealIn` plus `revealRows` (whose ScrollTrigger has to measure before
anything below the fold appears). The screen genuinely emptied and rebuilt.

The entrance is for **arriving** at a screen; changing day order is a
**transition**. So `revealIn` runs once (`[]`), the rows are no longer
`data-row`, and a dedicated `useLayoutEffect` on `[activeDO]` animates them with
`gsap.fromTo` in the same frame. Measured across a switch: row opacity
0.00 → 0.58 → 0.89 → 1.00 over ~400ms, continuous, never blank.

Also: the selected rule now **slides** between day orders (measured against the
active button's own track, so it cannot drift), and the poster numeral uses
`RollingNumber`, so 02 to 05 rolls rather than cuts.

**`components/Splash.tsx`** is the launch. Mounted in the root layout, so it
plays on a cold start and never on a client navigation: opening from the app
switcher is a fresh document, moving between tabs is not.

- The wordmark is split **per letter**, which the entry choreography avoids
  everywhere else. Showy is the point for five letters on an `aria-hidden`
  element for under a second.
- The rule beneath carries the **75% tick in accent**, so the launch is the same
  single idea the rest of the app is built on.
- It holds for a **fixed beat and leaves**, deliberately not waiting on the
  session: a slow portal must never be able to turn the launch into a hang.
- Verified by sampling: letters ease 37.7px to 0, the rule draws scaleX 0 to 1,
  the overlay holds to ~1.45s then fades, and the component unmounts itself.

### DONE: Overlays must be portalled (2026-07-28)
**`Sheet` and `Panel` render through `createPortal` into `<body>`, and that is
not a style choice.** Reverting it breaks the leave planner on every phone.

`PullToRefresh` writes a transform on its content wrapper (`gsap.quickSetter`)
the instant a finger touches the screen. **A transformed ancestor becomes the
containing block for `position: fixed` descendants**, so an overlay rendered
inside it stops being sized to the viewport and starts being sized to that
wrapper, which is as tall as the whole scrolling page.

Measured on the attendance screen, with the transform present:

    panel height   1522px   (the full page)      viewport   693px
    footer top     1433px   (740px below the fold)

So the calendar appeared but **"See impact" was unreachable**, and the tab bar
showed through where the footer should have been. It only happens after a touch
event, which is why it is invisible on a desktop and why it survived the audit.
After the portal: panel 693px, footer at 604px, whole flow verified through to
the forecast.

**The general rule: anything `position: fixed` that lives under `AppShell` must
be portalled.** PullToRefresh wraps every screen.

### DONE: Home cover retuned, display-name override guarded (2026-07-28)
From real-device screenshots:

- **The cover reserved 62dvh and hung its content off the bottom**, so the top
  of Home was a dead band under the masthead. Now 42dvh.
- **The day-order ghost numeral was bled 36px off the right edge**, which cut
  the second digit of a two-digit string clean in half. It now sits at the edge
  and the `padStart(2, "0")` is gone: "2" reads as a day order, a "0" beside a
  sliver reads as breakage. A crop is only a crop when the shape survives it.
- **A student was greeted by another student's name.** Not a leak: display-name
  overrides are keyed `skipp.name.<reg>`, and one had genuinely been saved
  against the friend's registration number while testing. `setDisplayName` now
  refuses to store a value equal to the portal's own first name, so pressing
  Save without editing cannot mint an override that outlives the session it was
  typed in. Clearing one is empty field plus Save (which only became possible
  once the empty-disables-Save bug was fixed).

### DONE: A display face on the entry screens, and the domain in the field (2026-07-31, latest)
**`@srmist.edu.in` is printed after what you type**, in `LoginForm`'s `Field`
via a `suffix` prop. The portal wants the full email and appends the domain
itself (see the login flow notes), so showing it is honest as well as clearer:
students no longer have to guess whether to type it.

**The input is sized to its own text so the domain hugs it** and the two read as
one address. A full width input parks the suffix against the far edge, where it
reads as a separate label rather than the rest of your address. A hidden sizer
span carrying the same text at the same size is measured, and the width is
written **straight to the element in a layout effect**, not held in state: a
measurement driving one style is not worth a re-render, and `setState` in an
effect is rejected by the compiler lint. Verified the suffix tracks the typing
(input 21px, 63px, 90px as the Net ID grows) and stays inside the box.

**Bricolage Grotesque is the display face, on the entry screens only.**
`--font-display` in `@theme`, loaded in `layout.tsx`, applied as `font-display`
on the sign-in and both onboarding roots so everything on those screens
inherits it, including the Net ID you type and the domain.

**It is deliberately NOT wired to `--font-sans`.** Doing that is one line and
restyles the whole app, and the data screens do not want it: attendance
percentages, marks and the timetable rely on tabular figures lining up, and
that is Geist's job here. Entry screens are the pitch and get a voice; the app
stays neutral. Confirmed after the change that `/dashboard` (body, headings and
every `.tnum`) is still Geist.

That makes **three faces with three jobs**, and the separation is the point:
Geist for the app, Bricolage Grotesque for the way in, Space Grotesk for the
maker's signature alone.

### DONE: The sign-in cover, and why it looked empty (2026-07-31, latest)
Reported from a 6.7 inch phone as "garbage on mobile, users will think this is a
normal boring app". It was neither a missing graphic nor a taste problem, it was
**two measurable layout faults**:

- **The headline was set at `text-hero`, which is 2.375rem (38px).** In a 430px
  column with acres of space around it, 38px reads as a caption, not a cover.
  It is `text-display` (56px) now. Checked it cannot overflow: the widest word
  measures 166px against a minimum column of about 272px at a 320px viewport.
- **`justify-between` plus `mt-auto` hung the header off the top and the form
  off the bottom**, so every pixel a taller phone added became dead band. The
  header is now `flex-1` and centres its contents, so extra height goes to the
  type instead of to a void.

Also: the screen asked for a password without ever naming the product. There is
a line under the headline now saying what Skipp is.

**This is the second time this screen has been called boring, and the first time
the cause was also not decoration** (see the entry below: the headline was not
rendering at all). **Reach for the measurements before reaching for graphics.**
The rejected graphic field stays rejected.

**The straggler sweep runs twice now** (`lib/motion.ts`), and the second pass is
not optional. It fired once at 900ms, which since the new launch animation lands
**while the overlay is still up** (~1.8s): anything mid-tween at 900ms is skipped
by the `isTweening` guard and never looked at again, so an entrance created late,
or reverted by a re-render after that sweep, would stay invisible permanently.
Second sweep at 2400ms.

### DONE: The sign-in is the greeting (2026-08-01, latest)
Rebuilt to carry the same weight as the new way in. **The multilingual hello is
now the hero**, set at display scale (clamp to 4.5rem, 70px on a 430px phone)
and cycling through the seven languages. "Know before you bunk" drops to a small
caps eyebrow above it, and the product line sits underneath.

**A sign in screen has one job and one moment, and the moment is being greeted.**
Selling the product to somebody who has already opened the app is the wrong use
of the biggest type on the page.

`Greeting` now takes a `className` so its caller sets the size; it kept its own
crossfade, where every word is stacked in one grid cell and the outgoing and
incoming overlap so combined opacity never drops below one.

**The greeting is set in the ACCENT**, which is the one token that differs
across all eighteen themes, so the look somebody just chose in the deck pays off
the instant they land rather than waiting for the dashboard. Verified the colour
really does follow: Ink orange, Terminal phosphor, Rose pink, Meadow deep green.
**Continue went from `outline` to `primary`** because the greeting now owns the
accent, and two accent objects on one screen is exactly the muddle the one
action per screen rule exists to prevent.

**Nine languages, cycling on their own**: English, Tamil, Hindi, Telugu,
Malayalam, Kannada, Odia, Bengali, Marathi. The tap to change was built and then
removed on request; a greeting should welcome, not ask to be operated. The
script is named beside it so you know what you are looking at.

**The handover is transform and opacity only, and that is the fix for a real
glitch.** A clip reveal with a blur was built first and stuttered every time a
word came back around: the finished word had its `clipPath` and `filter`
cleared with `clearProps`, so the next time it left it had to animate FROM
`none`, which does not interpolate, and it snapped. **On an animation that runs
forever, every property must hold a real value at both ends of every cycle.**
Transform and opacity always do, and they stay on the compositor.

**Each word is animated whole, and that is not laziness.** Splitting a word per
character is the obvious way to make this showier and it would be wrong: Indic
scripts build a syllable from a base plus combining marks, and slicing the
string by JS characters tears those into glyphs the language does not have.

Verified over a full lap of all nine: combined opacity never leaves the range 1
to 1.56 so there is never a blank frame, **no leftover clipPath or filter is
left on any word**, and the box top and height never move (97px).

**Two things have to be sized by the widest and deepest script, not the Latin
one:**
- **Leading.** At `leading-[0.9]` the Kannada and Malayalam descenders ran into
  the label below. At 1.15 the tightest gap across all seven is 12px.
- **The type ceiling.** At `clamp(..., 6rem)` the Malayalam greeting measured
  **428px against a 409px column** and overflowed. Capped at 5.25rem, the widest
  is 380px and every script fits.

### DONE: The sign-in greets you, in seven languages (2026-07-31)
`components/Greeting.tsx` cycles "hello" above the headline through the
languages this campus actually speaks: English, Tamil, Hindi, Telugu, Malayalam,
Kannada, Bengali. Verified it runs the full set in order and loops.

**It is the one looping animation in the app, and that is a decision, not an
oversight.** The standing rule was that nothing loops beside a password field,
because motion that never stops becomes a distraction after the first visit. The
user chose to break it for the greeting specifically. It is kept slow, low
contrast, and it never moves anything the eye needs in order to type.

**The first version was rejected as rough and misaligned, and it deserved to
be.** It faded one word out, swapped the text, then faded the next in, on a
single element. **That leaves a frame with nothing on it**, and that gap is what
reads as rough however smooth each half is on its own. The rebuild:

- **Every greeting is rendered, stacked in one CSS grid cell** (`gridArea:
  "1 / 1"`). The box is therefore always as wide and as deep as the largest
  word and can never resize mid-transition. Sizing a box to its current word
  makes the cover twitch on every change, because Indic scripts are deeper than
  Latin ones.
- **Outgoing and incoming overlap**, same duration, started together. Measured
  over 361 frames across two handovers: **combined opacity never drops below 1**
  and peaks at 1.56 at the crossover. There is no instant where the greeting is
  dimmer than one full word.
- They travel 42% of their own height on a soft ease and scale 0.94 to 1, so it
  is a drift rather than a jump.
- Measured over 8s: greeting box fixed at 24px, headline fixed at one position.
- **Only the Latin greeting is in the display face.** Bricolage carries no Tamil
  or Devanagari, so the Indic scripts fall back to the system face deliberately
  rather than to a mangled substitute.
- `aria-label="Hello"` is fixed on the element, so a screen reader announces it
  once instead of chattering on every swap.

**The rule under the headline fills as the form is completed**, half per field,
in the same language as every other measurement in the app. Measured 0px, 224px,
448px as the two fields are filled.

**The progress mark is a separate element from the `[data-draw]` rule**, and has
to be: the entrance tween owns that element's `scaleX`, and this only ever sets
a `width`. Two systems writing one property is the standing trap here.

**The count is reported from the change handlers, not an effect**, since
`setState` in an effect is rejected by the compiler lint.

### DONE: Sign-in stays type only (2026-07-28)
A graphic field was built for the sign-in screen (repeated hairline tracks with
the 75% tick, the Attendance measurement device as texture) and **removed on
request**. Do not rebuild it.

The screen is the wordmark, the headline, a rule and the form. Nothing else.
What made it look plain was never the absence of graphics: the headline was not
rendering at all on a real phone (see the reduced-motion entry below). With the
type back, the type is the design.

### DONE: The reduced-motion blind spot (2026-07-28)
Bugs reported from a real phone that **no test in this project could ever have
caught**, and the reason is worth keeping.

The entrance system hides content in CSS and reveals it with GSAP. The hiding
rule sits inside `@media (prefers-reduced-motion: no-preference)`. **The headless
Chrome behind the DevTools MCP reports `reduce`**, so in every screenshot ever
taken here the content was never hidden in the first place, and a reveal that
failed to run looked identical to one that worked. On a real phone the rule
applies, and a reveal that does not run leaves the screen **blank**.

To reproduce a phone, patching `window.matchMedia` is NOT enough: that only
changes what JS sees. The CSS start state must be injected as well:

    html.js [data-reveal], html.js [data-mark], html.js [data-enter] { opacity: 0 }
    html.js [data-word] { transform: translateY(110%) }
    html.js [data-draw] { transform: scaleX(0) }

Two real failures it was hiding:
- **Plan a leave opened blank.** `PredictModal`'s `useGsap` did not list `open`
  in its deps, and its scope lives inside `Panel`, which renders nothing while
  closed. On the first run the element did not exist; nothing changed after, so
  `revealIn` never ran for the mounted panel. Verified by inline opacity: four
  `data-reveal` targets, none written to. **A `useGsap` scope inside a
  conditionally mounted overlay must depend on whatever mounts it.**
- **The sign-in headline never appeared.** The words sat frozen at the tween's
  *from* value (`translate(0px, 41.8px)`) while the mark and the fields in the
  same timeline finished. The exact GSAP interaction is **not isolated**; what
  is certain is that `useGsap`'s cleanup calls `ctx.revert()`, which strips
  GSAP's inline styles and hands the element back to the hidden CSS state.

**`revealStragglers()` in `lib/motion.ts` is the guard**: 900ms after load,
anything still hidden and not being tweened is written to its final state. It
does not use `clearProps` (the first version did, which removed the inline
transform and handed the element straight back to the CSS rule that hides it).
It turns "invisible forever" into "a beat late".

**The rule this establishes: never let visible content depend on an animation
having run.** If a reveal is decoration, its failure must be cosmetic.

Also in this pass:
- Home greets by name (`Hey, <name>`) and the date moved into the cover.
- The custom display name could be set but never cleared: an empty field
  disabled the only button that writes it, making it a one-way door. Empty is
  now a valid submission and restores the portal's name.

### DONE: Production audit, mobile layout fixed (2026-07-28)
A full audit against the deployed build. **Two layout bugs broke the chrome on
every screen of every notched phone, and neither was visible on a desktop**,
which is why they survived so long. Both are measured, not eyeballed: the
numbers below come from a simulated 59px/34px inset.

- **The masthead collapsed to zero height.** `AppShell`'s header was
  `h-14 pt-[env(safe-area-inset-top)]`, and with `box-sizing: border-box` a
  59px notch inset consumed the entire 56px box (content box 0px, label
  spilling 6px out). The inset now pads a **wrapper**, so the 56px bar sits
  below the notch. **Never put a safe-area inset on an element with a fixed
  height.**
- **The primary action sat under the tab bar.** `--nav-h` was a hand-kept 58px
  against a real nav of 65px (desktop) and 91px (home indicator), so
  `StickyAction` put "Plan a leave" 23px behind the bar. `BottomNav` now
  publishes its measured height through a `ResizeObserver`. Clearance went from
  -23px to +12px. **A constant that mirrors a computed layout will drift; make
  the layout publish it.**

Other fixes in the same pass:
- **Home split labs in two.** `mergeRuns` ran *after* the hero was sliced off,
  so a two-period lab showed period 1 as the hero and period 2 as a separate
  row below, and the countdown ran to the end of period 1. Merge first, then
  pick the hero.
- `apiBase()`'s "NEXT_PUBLIC_API_URL is not set" error was thrown **inside** the
  `try` that catches network failures, so it was replaced by the generic
  unreachable message. Resolved before the try now.
- `useLockScroll` used `overflow: hidden`, which **iOS Safari ignores**; sheets
  now pin the body with `position: fixed` and restore the offset.
- `Overlay`'s comment claimed both overlays trap focus. They did not. There is
  a real trap now, with focus restored on close.
- Custom class sheet: the day order was `useState(dayOrder)` on a component
  that never unmounts, so it kept the value from first mount; times accepted
  `25:99`; time fields opened the alphabet. All three fixed.
- `crypto.ts` base64 spread one argument per byte (`String.fromCharCode(...)`).
  Measured 28KB against a 120k-argument ceiling in Chrome, lower on Safari, so
  it was a crash waiting for a bigger snapshot. Chunked at 32KB.
- `SessionContext.refresh` is a `useCallback`. Its identity used to change with
  `refreshing`, which it sets itself, so `PullToRefresh` unregistered its own
  listeners mid-gesture.
- `timetableImage.ts` (~300 lines of canvas) is now a dynamic import.
- `RollingNumber` carried its value in `aria-label` on a generic span with all
  digits `aria-hidden`; it is real `sr-only` text now.
- Attendance's "Subjects" count described every tracked subject while listing
  only the ones above the line.

**Known and NOT fixed, needs a decision:** the backend is an open credential
proxy. Anyone with the URL can POST arbitrary credentials to `/refresh`; the
typed `user_not_found` vs `wrong_password` responses make it a Net ID oracle,
and every attempt burns the victim's `SI503` daily cap. CORS restricts browsers,
not curl. §3 anticipated this ("v2, add a Cloudflare Worker that HMAC-signs
requests"); deploying is what made it real. In-memory rate limiting is close to
useless on serverless, so the realistic options are a shared-secret header or a
KV-backed limiter.

**Dead code found, left in place:** `lib/alerts.ts` (`buildAlerts`) has no
importer, though §11 still describes it as a live Home feature. Also 16 unused
icons, `Divider`, `IndexRow`, `Meter`, `upcomingHoliday`, `projectSkip`,
`projectAttend`, and the three single-section fetchers.

### DONE: Onboarding, third build: fixed furniture, changing contents (2026-08-01, latest)
Two rebuilds were rejected first, and both failures are worth keeping because
they are opposite mistakes:

1. **A gradient-and-glass deck**: hero title, subtitle, feature cards, Next
   button, four times. "Looks generic and looks like ai vibe coded." **If every
   screen has the same silhouette it is a template**, whatever the colours do.
2. **A no-button version driven entirely by one drag.** Rejected for the right
   reason: "users will get confused if to pull or not". A gesture that is the
   only way forward puts the reader in charge of something they never asked to
   hold. **The button stays.**

What works, taken from studying the reference app's structure rather than its
look: **fixed furniture, changing contents**. Every chapter carries the same
bottom assembly (small caps eyebrow, enormous chapter word, mark and rungs left,
round advance right) and the space above it holds a completely different KIND of
object each time: a fanned stack of cards in real 3D, a numbered index of rules,
a live meter, a rack of colour pills, a closing statement. The furniture repeats
so the deck feels like one place; the contents never repeat so it never feels
like a template.

**The room colour is the attendance** in the third chapter, interpolated live
from the percentage. Measured across four presses: 87.5% olive, 82.3% amber,
77.8% amber-red, 73.7% red. The arithmetic is `predict(14, 15 + skipped, 75)`,
the app's own, so it can never quote a margin the attendance screen would
disagree with. **The interaction is a labelled button**, not a gesture.

**Two real bugs found while checking, both worth remembering:**
- **A child cannot be more opaque than its parent.** The meter's track carried
  `opacity: 0.26` on the wrapper, which dragged the fill down with it, so the
  bar read as full at every value. The alpha belongs on a sibling track, never
  on the element the fill lives inside. Same family as the GSAP-versus-CSS
  opacity trap already in this file.
- A fanned card stack overlapped across the very figures it was fanning, so the
  offset has to clear the line you are meant to read.

**The theme chapter offers both kinds**, because they are two different things:
the three that rebuild the interface as named pills, then six of the fifteen
colours as plain discs. **All eighteen at once was clumsy**, and a colour needs
no name to be judged, so the discs carry no labels and the rest are left to the
profile. Watch the two counts: an eyebrow reading "eighteen of them" over a
section reading "15 of them" is two true numbers arguing on one screen.

**The page behind has to be pinned.** The deck is a `fixed inset-0` overlay, but
the document under it still scrolls, and iOS bounces it into view at the bottom
edge, so the app's own black showed through and read as a gap in the onboarding
itself. `useLockScroll` (exported from `ui/Overlay.tsx`, which already solved
this for sheets) holds the body with `position: fixed`, since **iOS ignores
`overflow: hidden` on the body**. Verified the lock is released on the way out,
which matters more than the lock: a deck that forgets to unpin leaves the whole
app unscrollable.

**Choosing a look repaints that chapter in the look's own colours**, read from
the live CSS variables after the theme lands rather than from the swatch. A
swatch tells you the hues; it does not tell you what the app will feel like.
Verified: Brutal turns the chapter cream on black, Terminal near black on mint,
Clay lavender on navy. The pills and the round advance invert against whatever
is underneath, so a light theme never puts cream on cream.

**Six chapters now**, with `THE DEV` before the sign off: who made it, and that
it is one student rather than a company. That is not vanity, it tells a stranger
how much to trust the thing they are about to hand a password to. Links come
from `lib/creator`, so a blank URL there removes an icon instead of leaving a
dead one, and `rel` is `noopener` alone (never `noreferrer`, which makes
LinkedIn answer with a sign-up wall).

**The black band at the bottom was the `theme-color` meta, not a gap.** In a
standalone PWA **iOS paints the area around the web view from `theme-color`**,
so it kept showing the app's theme (black on Ink, cream on Sand) while the deck
was a different colour entirely. **No amount of covering the viewport fixes
that, because it is not the viewport**, which is why painting
`documentElement` and adding `min-height: 100dvh` changed nothing. The meta is
now set to the chapter colour and restored by re-applying the theme on the way
out (the only place that knows each theme's bar colour). The clue was that the
band matched the THEME rather than anything on screen.

**The theme preview had to show STRUCTURE, not hue.** Repainting the background
was not enough: Brutal, Clay and Terminal differ in how things are built, so all
three previewed as the same screen in a different colour, which is exactly what
was reported. There is a real app row in the chapter now carrying the markers
the themes hook into (`data-band`, `data-surface`, `data-meter`) and inheriting
`--font-sans`. Measured: Ink 18px radius / 1px border / no shadow, **Brutal 0px
/ 2px / hard 4px offset**, **Clay 26px / soft coloured shadow**, **Terminal Geist
Mono**. The pill captions were dropped once the preview existed, since it
demonstrates "hard shadows" better than the words do.

**A centred flex column that overflows pushes its own top out of reach.** With
the preview added, this chapter's first card slid under the Skip control and
could not be scrolled back to. Top aligned with explicit header clearance, and
the stage clips so nothing spills over the chapter word. The chapter was then
measured 37px over on the shortest viewport and trimmed by exactly that, from
padding, gaps and pill height rather than from the preview. All six now fit with
nothing spilling.

**The chapter word is fitted by measurement, not by a clamp.** "YOUR LOOK" is
nine characters and ran past the gutter into the controls in the corner. A fixed
clamp cannot know how long the next word is, so the word is measured and shrunk
only if it needs it: everything stays at 85px, "YOUR LOOK" drops to 83px.

Two traps in writing that fit: **`scrollWidth` is useless on an overflow-hidden
flex row** (it reports the clipped width, so nothing ever looked too wide), and
clearing an inline `font-size` deletes the size entirely if the clamp lives in
the style attribute. The clamp belongs in the class so the inline value is free
to be overwritten and cleared.

**Back is a permanent control, disabled on the first chapter rather than
hidden.** A button that appears and disappears makes the pair jump every time
you advance.

Verified: five chapters, the word and field changing per chapter, the meter fill
measuring 70% against a tick at 75% (it stops short, which is the whole product
idea drawn literally), a full look and a colour each applying live
(ink to terminal to rose), back actually rewinding a chapter, and the last
action landing on the sign in form.

### DONE: Investigative pass, and the fixes from it (2026-08-01)
A full sweep of both halves. Typecheck, lint, every screen walked for console
errors, tap targets measured, the pure logic exercised against edge cases, and
the backend checked for credential leakage (**nothing logs or persists them, and
the HTML dump is properly gated behind `SKIPP_DEBUG_LOGIN`**).

**Fixed:**
- **There were no error boundaries at all.** A single render throw took the whole
  app to a blank page with no way back, which matters more here than most places
  because these screens render scraped data whose shape SRM can change without
  warning. `app/error.tsx`, `app/global-error.tsx` and `app/not-found.tsx` now
  exist, in the app's own voice. **Next 16 names the retry prop
  `unstable_retry`, not `reset`** (read `node_modules/next/dist/docs`). Verified
  with a temporary throwing route: caught, styled, both actions over 44px.
  `global-error` is hand styled because the thing that failed may be what
  supplies the fonts and tokens.
- **Tap targets under the 44px floor this project sets itself**: "Make optional"
  on Schedule measured **84x18**, the masthead signature 65x27. Both now clear
  44px, with the extra height taken as negative margin so the row rhythm is
  unchanged (measured: rows still 107px).
- **`projectAttendance` double counted a repeated leave date** (verified: same
  date twice gave conducted +2) and **silently dropped rows on a key
  collision**, because two attendance rows sharing a code and lab-ness
  overwrote each other in a `Map`, so the projection landed on the wrong row.
  Dates are deduped and the map holds a list per key. Neither was reachable
  from today's UI; both were one refactor away.
- **`loadSeenAttendance` could return `null`.** `JSON.parse("null")` passes the
  truthy check on the raw string, and `diffAttendance` then threw on
  `seen[...]`, taking Home down.
- **Dead code removed**: 12 unused icons, `Card`, `Divider`, `Meter`,
  `IndexRow`, the three single-section fetchers (each did its own login, so
  keeping them invited a future caller to spend three sign-ins) and
  `projectSkip` / `projectAttend`. **`logoSvg` looked dead and is not**: it is
  imported by `scripts/make-icons.mjs`, outside `src/`.
- The temporary `?pulldebug` readout is gone.

**Rate limiting on the backend** (`_rate_check` in `main.py`), on all four
routes that spend a sign-in: 20/hour per IP and 10/hour per account. The
per-account ceiling is what protects a victim from a distributed probe; the
per-IP one closes the Net ID oracle. `x-forwarded-for` is read from the FIRST
entry, since taking the last lets a caller append their own and rotate freely.
Verified with the portal stubbed: refused at the 11th and 21st respectively, a
normal student's five sign-ins all pass, a spoofed chain does not reset the
count, and the table does not grow without bound.

**This is a floor, not the fix.** Counters live in process, and Fluid Compute
reuses instances so they do survive between requests, but they are per instance
and reset on a cold start. The open credential proxy still wants either a
shared secret in front or a KV backed limiter.

**A mistake worth recording: the first run of the limiter test hit the real
portal.** `TestClient` against the unmodified app means `_login_or_4xx` makes
real network calls, and about thirty bogus sign-ins went out before the pattern
of 429s gave it away. **Stub `_login_or_4xx` before exercising any route in
this file.**

### DONE: An installed iOS PWA does not reload (2026-08-01)
**The pull to refresh gesture was reported broken across four separate fixes,
and the behaviour never changed once.** Not after the z-index fix, which alone
should have made the indicator appear. **That pattern is not a code bug, it is a
stale bundle**, and it should have been suspected far sooner than it was.

**A home screen PWA resumed from the app switcher does not reload.** iOS
restores the previous page instance with the old JavaScript still in memory, so
a student can sit on a build from days ago. Every deploy was verified live and
correct; none of them had ever executed on the phone.

The service worker was not the culprit: it is network first with `skipWaiting`
and `clients.claim`, so it does serve fresh assets. The page simply never
re-ran.

`PWARegister.tsx` now calls `registration.update()` whenever the app comes to
the foreground and reloads on `controllerchange`, guarded so a first install
does not flash. `CACHE` in `sw.js` is bumped to `skipp-v2`, because **a byte
identical sw.js is never treated as an update**.

**The diagnostic lesson, which is the reusable part:** when a symptom survives
several genuinely different, individually verified fixes, stop fixing and ask
what would have to be true for none of them to have taken effect. "Works
everywhere I can test, unchanged on the device" is a delivery problem until
proven otherwise.

**Also live in this build:** a temporary readout behind `?pulldebug=1` that
prints what the phone itself sees (reduced motion, standalone, scrollTop,
whether the first touchmove was claimed and whether `defaultPrevented` held,
badge opacity and position). Remove it once this is confirmed closed.

### DONE: iOS decides on the first touchmove (2026-07-31)
**The gesture has to be claimed on the FIRST `touchmove`, before the axis is
locked.** Safari decides at the start of a gesture whether the page scrolls, and
once it has decided it **ignores every later `preventDefault`**. Our axis lock
returned early for the first 8px without preventing anything, which handed iOS
the gesture every single time: it started its own rubber-band, our transform
never got to draw, and the result was a blank band with no indicator.

**Chrome is forgiving about this and iOS is not**, which is why the gesture
measured perfectly in every synthetic test here and did nothing on a phone. A
synthetic `TouchEvent` in headless Chrome cannot reproduce it. **Treat "works in
the browser, dead on the phone" as this until proven otherwise.**

Only a downward drag from `scrollTop` 0 is claimed, so upward scrolling, mid
page scrolling and the horizontal swipe navigation are untouched. Verified by
reading `defaultPrevented` on the first move of four gestures: pull down at the
top is claimed, the other three are not, and the horizontal swipe still
navigates.

### DONE: The pull indicator was behind the masthead all along (2026-07-31)
**The indicator was `z-20`. AppShell's sticky header is also `z-20`.** Same
stacking context, and the header comes later in the DOM, so it painted on top.
The badge spent its entire travel (0 to about 64px) behind an opaque bar. Every
fix before this one was correct and completely invisible, which is why it kept
being reported as not working: position, opacity, ring and threshold were all
measurably right the whole time.

**Equal z-index is not equal.** Ties inside one stacking context are broken by
document order. The badge is `z-40` now, above the header (20) and the nav (30).

**`elementFromPoint` cannot check this.** The badge is `pointer-events-none`, so
hit testing skips it and reports whatever is underneath, which looks exactly
like being covered. Confirm paint order by reading the z-indexes, or by holding
the gesture open and taking a screenshot.

**The bottom bounce is the platform's again.** `overscroll-behavior-y` is
`contain`, not `none`: both stop the browser's own pull to refresh, which is the
only reason the property is here, but `none` also kills the rubber-band at the
end of the page. The hand-drawn replacement was deleted because it could not
handle the ordinary case, scrolling to the end and continuing in one motion:
that gesture begins mid page, native scrolling already owns it, and
`preventDefault` is ignored. Ours now claims only a downward drag from
`scrollTop` 0 and leaves everything else to the browser.

### DONE: Pull to refresh, third attempt, and the reduced motion trap (2026-07-31)
**The likeliest reason it kept reading as broken: `prefersReducedMotion()` was
switching off the indicator, not just the decoration.** `paint()` set opacity and
returned before touching the badge position, the scale or the progress ring, so
on any phone with Reduce Motion on the gesture had almost no visible answer. The
earlier `overscroll-behavior` fix then removed the native bounce too, taking away
the only feedback that was left.

**A control that tracks your finger is feedback, not flourish.** The badge, its
scale and the ring now move under reduced motion; only the page rubber-band and
the bottom bounce are dropped. Verified with the setting ON: badge travels 4.3,
17.2, 34.3px and opacity ramps 0.19 to 1 while the page correctly stays still.

**The bottom edge bounces, drawn by us.** `overscroll-behavior` cannot be kept at
one edge and suppressed at the other, and suppressing it at the top is what lets
pull to refresh exist at all, so the bottom is animated in the same component.
`onStart` no longer bails unless `scrollTop` is 0 (that blocked the bottom
gesture entirely); the edge is decided once per gesture into `pull`, `bounce` or
`scroll`. Measured: content follows the finger to a clamped -84px and springs
back to 0.

**It settles without crossing zero, deliberately.** An overshoot would carry the
content past its rest position and open a gap under the masthead. iOS's own
bounce decelerates back to rest rather than overshooting, so this matches it.

**Deploy note, learned the hard way:** `vercel --prod` from `frontend/` does NOT
deploy skipp-q1sf. That project has Root Directory `frontend` and is deployed
from the repo root; running it from inside the folder has no project link and
**creates a brand new project**. One was created and removed. The frontend goes
out through git.

### DONE: The pull and the marks page, second attempt (2026-07-31)
Both were reported as still broken after a first round of fixes. **The fixes
were live** (checked against the deployed build, not assumed), so they were
wrong rather than missing. Both first attempts treated a symptom.

**Pull to refresh: `overscroll-behavior-y` was set on `body`, but the scrolling
element is `html`.** So iOS rubber-banded the whole document on a downward drag,
opening a blank band far taller than our own 116px pull, with the indicator
nowhere near it. It is set on `html` as well now. **Setting it on body alone is
not enough.**

Second cause in the same gesture: `setBadge` positioned the indicator at
`pull - 40`, i.e. **40px above its own anchor**. With the anchor at the safe
area, a 59px notch keeps it hidden for most of the travel, so it only emerged
right at the end. It now travels *down* from the safe edge (`pull * 0.55`), and
opacity alone is what hides it at rest.

Verified with synthetic touches on the deployed build: badge -34 to 48px,
opacity 0.15 to 1, content following 6 to 88px. **That test only works with
`matchMedia` patched**: under the reduced motion that headless Chrome reports,
`paint()` sets opacity and returns before touching any transform, so the gesture
looks dead when it is working perfectly.

**Marks: centring was never the problem.** A screen that is most of a screen of
nothing reads as broken whatever it is aligned to. It is top aligned now and
**lists the subjects it is waiting on**, which fills the page with something
true and answers the obvious question, "waiting on what".

Two real bugs surfaced while doing it:
- **A duplicate React key.** A course with separate theory and practical
  assessments arrives as two rows sharing a code *and* a title, and
  `SubjectMarks` carries nothing to tell them apart. It also showed the same
  subject twice with no readable difference. Deduped by code.
- **The figure disagreed with the list**: `subjects.length` counted 9 rows above
  a list of 8 courses. Both come from the deduped list now.

### DONE: Three phone bugs, all invisible on a desktop (2026-07-31)
**The Net ID field was mostly untappable.** Sizing the input to its own text so
`@srmist.edu.in` would hug it (built earlier the same day) made the *tap target*
only as wide as the text: most of the field looked like an input and did
nothing. The input is full width again and the domain sits at the end of the
row. **A field you cannot tap is worse than a suffix that does not hug.**

- The whole box is now a `<label htmlFor>`, so touching anywhere in it focuses
  the input rather than only the pixels the text occupies.
- The example Net ID placeholder is gone; the label already names the field.
- **The orange box was the global `:focus-visible` rule** in `globals.css`
  drawing a ring around the input *inside* the field's own border: two nested
  rounded boxes, which is precisely what made it read as a small live target in
  a large dead one. `[data-field] :focus-visible { outline: none }` opts these
  fields out and the box border carries focus instead. **It has to be unlayered**
  like the rule it overrides, or the layered Tailwind utility loses to it and
  `focus-visible:outline-none` on the input silently does nothing. Same trap as
  the border weight tokens.

**Pull to refresh opened a blank band**, because the indicator was positioned at
`top-0` of a wrapper that starts at the very top of the viewport. On a notched
phone that is behind the status bar (59px inset on a 6.7 inch iPhone), and the
badge only travels to about 28px at the threshold, so it was never visible at
all. It is anchored at `env(safe-area-inset-top)` now. **Never position a pull
indicator against the raw top of a full height wrapper.** It also gained a ring
that fills with the pull, so the gesture is answered continuously rather than
only once it arms.

**The marks empty state had a dead band under it.** `justify-center` plus
`pb-16` centres the block inside a box 64px shorter than the screen, so it sits
above the middle and opens a gap beneath that reads as a layout fault. Padding
removed; it centres honestly.

### DONE: The 31st of every month was missing (2026-07-31)
Reported as "today July 31 shows no classes but it was day order 4". It was not
the timetable or the calendar screen: **the planner parser never had that day**.

**The portal emits malformed HTML.** It closes the second to last calendar row
and then writes the last row's cells with no opening tag at all:

    ... - </td></tr><td bgcolor='#80987d'>31</td><td>Fri</td> ...

A parser has to put orphan cells somewhere, and BeautifulSoup's `html.parser`
lifts them clean out of the table, so the row silently never exists. The
calendar came back as exactly **180 entries, 6 x 30**, which looks plausible
enough to pass unnoticed. It cost **the 31st of every 31-day month**: Jul 31,
Aug 31, Oct 31, Dec 31.

`_repair_orphan_rows()` in `services/academic_planner.py` reopens the row before
parsing. `</tr>` can only legally be followed by `<tr>`, `</tbody>` or
`</table>`, never by a bare `<td>`, so the substitution is a repair and cannot
damage well-formed markup.

Verified against the real captured planner: **184 of 184 days, none missing**,
and `2026-07-31 Fri dayOrder=4`, which is what the student said it was. Aug 31
comes back as day order 4 too; Oct 31 and Dec 31 correctly have none, being a
Saturday and out of term.

**The lesson for every other parser here: a count that looks tidy is not a
check.** 180 is exactly what a naive reader would expect from six months, and
that is precisely why nobody looked. Assert against the real date range instead,
which is how this was found.

**A cached snapshot keeps the old calendar** until it is refreshed, so fixing
the backend is not enough on its own: the student has to pull to refresh (one
sign-in) before the day appears.

### DONE: The deployed API 404'd every route, and why (2026-07-31)
**Symptom:** every route on the deployed backend answered FastAPI's own
`{"detail":"Not Found"}`, including `/health` and `/openapi.json`, while CORS
kept working perfectly. The frontend turned that bare 404 into "No account with
that Net ID", so it read as a broken login and cost a lot of time.

**Cause, measured rather than guessed:** the `vercel.json` rewrite sends every
request to the function as `/api/index/$1`, and **the app receives that prefixed
path**. A request for `/health` arrives asking for `/api/index/health` and
matches no route.

**The fix has to be middleware on the app, not a wrapper around it.**
`_StripMountPath` in `main.py` takes the mount prefix back off. An identical
wrapper was tried first in `api/index.py`, exported as `app`, and **had no
effect in production**: the runtime does not necessarily serve the object that
module exports, so a wrapper there can be silently skipped. Middleware
registered on the app provably runs, which is exactly what the surviving CORS
rejection proved. Locally there is no prefix, so it is a no-op under uvicorn.

**How it was found, after two wrong guesses.** A temporary catch-all route
returning `request.url.path` and the routing headers, deployed once, printed
`"path": "/api/index/health"` and ended the argument. Declared last so real
routes still win, and returning no credentials or portal data. **`vercel dev`
does not reproduce this**: it runs the function under plain uvicorn, answers
`/health` with 200, and would have talked you out of the real bug.

**Three signals worth recognising together next time:** FastAPI's own JSON 404
(so the app is running), CORS still enforcing the allowlist (so `main.py` is
loaded and middleware runs), and *every* path failing including `/openapi.json`
(so it is routing, not a broken route). That combination means the path is
wrong, nothing else.

Verified live: `/health` 200, `POST /refresh` 422 with field errors, preflight
200 for the real origin and 400 for a bogus one, and no diagnostic left behind.

### DONE: Deployable on Vercel, both halves (2026-07-28)
Frontend and backend both deploy to Vercel, as **two projects** off one repo
(root directories `frontend/` and `backend/`).

**The time budget is what makes serverless safe here** (`core/client.py`).
A serverless platform kills a function at a hard limit with no chance to clean
up, and a scrape killed mid-flight never reaches `Session.close()`. The Zoho
session stays open, two of those trip the portal's 2-session concurrent block,
and the student has no way to clear it or understand it. So the backend stops
itself first: `Budget` tracks a wall clock, an httpx **request event hook**
refuses a call it cannot pay for and clamps the ones it can (via
`request.extensions["timeout"]`), and `Budget.reopen()` grants a slice back so
the logout still runs on the way down. Surfaces as **504 `slow_portal`**.

- **`TIME_BUDGET + _LOGOUT_GRACE + headroom <= maxDuration`.** Defaults are 45 +
  6 against `maxDuration: 60`. Raise them together, never one alone, or the
  function dies during the very cleanup the budget exists to protect.
- **Two doors, not one.** A request the clamp cuts short raises
  `httpx.TimeoutException`, not `TimeBudgetExceeded`. `login()` converts it when
  the clock is spent, otherwise a slow first request returned 502 and skipped
  the logout entirely. Both paths go through `_abandon()`.
- **`TimeBudgetExceeded` must escape the catch-alls.** `_try_section` and
  `_enrich_with_day_orders` swallow everything by design; without an explicit
  re-raise a spent budget returned a hollow 200 with empty sections.
- Verified against a local stand-in portal that hangs: 504, gave up at the
  budget rather than the 25s ceiling, logout fired. No SRM traffic.

**Two things that would have broken any deployment:**
- **CORS rejected our own site.** The regex only matched `http://` localhost and
  LAN. Production origins are now named in `SKIPP_ALLOWED_ORIGINS` (comma
  separated), and naming them drops the LAN regex.
- **The API base guessed port 8000.** Without `NEXT_PUBLIC_API_URL` a deployed
  build called `https://<site>:8000` and every sign-in failed vaguely. It now
  throws a named error. **The build still passes without it**, so it is a
  runtime net, not a build check.

**Env:** frontend `NEXT_PUBLIC_API_URL`; backend `SKIPP_ALLOWED_ORIGINS`,
optionally `SKIPP_TIME_BUDGET`. Never set `SKIPP_DEBUG_LOGIN` in production, it
dumps portal HTML to disk.

**LIVE (2026-07-27).** Two projects under `nikhil-bs-projects-949cf06e`:
backend **`skipp`** (root `backend/`) at `https://skipp-rose.vercel.app`,
frontend **`skipp-q1sf`** (root `frontend/`) at `https://skipp-q1sf.vercel.app`.
`includeFiles` does pick up `core/`, `services/` and `models/`: `/health` and a
live portal round trip both work, so the two open questions above are answered.

**The one thing that actually broke the first deploy, and the lesson.**
`SKIPP_ALLOWED_ORIGINS` had been set, but only on **Development and Preview**,
never **Production**. So the backend booted with an empty allowlist, fell back to
the LAN regex, and answered every call from the deployed site with **HTTP 400
"Disallowed CORS origin"**. The frontend loaded perfectly and every sign-in died,
which reads as a broken app rather than a missing variable.
- **A Vercel env var is set per environment. Setting it is not the same as
  setting it for Production.** This is the failure `/health`'s `skippVarNames`
  was added to catch, and it caught it: the name was absent in production while
  the dashboard showed the variable as present.
- **Env vars apply at deploy time, so adding one changes nothing until you
  redeploy** (`vercel redeploy <url>`).
- Diagnosed from outside in one request each: `/health` showed
  `allowedOrigins: []`, and an `OPTIONS` preflight carrying the real
  `Origin` header returned 400. Neither needs a browser or credentials.

**Verified live after the fix:** preflight from `https://skipp-q1sf.vercel.app`
returns 200 with a matching `Access-Control-Allow-Origin`, an unknown origin
still gets 400, and `POST /refresh` with a bogus Net ID reaches the portal and
returns the typed `404 user_not_found`. All seven routes plus
`manifest.webmanifest` and `sw.js` serve 200.

**Preview deployments are still CORS-blocked by design.** Every preview gets a
fresh `skipp-q1sf-<hash>-…vercel.app` hostname that a fixed allowlist cannot
contain. Production is what the allowlist names. If preview testing is ever
needed, add a narrow regex for that project's hostname shape rather than
loosening the production list.

### DONE: Onboarding is the product, played (2026-07-28)
**The whole slide-deck onboarding is deleted** (`Intro.tsx`, `IntroPreviews.tsx`,
`IntroGraphics.tsx`, `playGraphic()`). Panels of copy with a Next button were
forgettable however well they were drawn, and two rounds of better artwork did
not fix that, because the problem was the format.

What replaced it: **the first thing a student does in Skipp is the thing Skipp
is for.** `components/onboarding/Onboarding.tsx` is a working bunk calculator on
a sample day. Tap a class and it comes out of your attendance: the figure rolls
down, the bar loses ground, the count in hand drops by one.

- **The numbers are rigged to teach.** 17 attended of 18 held, five classes
  listed, four to spare. So the fifth tap is the one that crosses 75%, the figure
  turns `risk`, the bar falls short of the tick, and the line reads *"Below the
  line. Attend 1 to come back."* Attendance %, margin, threshold and recovery are
  all taught without a sentence explaining any of them.
- **It uses `lib/predictor`'s `predict()`**, not its own arithmetic, so the
  opening can never quote a margin the attendance page would disagree with. If
  you change the sample constants, check the fifth tap still breaks the line.
- **`RollingNumber`** (`components/onboarding/RollingNumber.tsx`) is the signature
  detail: each digit is a column of 0-9 in a 1em clip, so only the digits that
  actually changed move. Non-digits (`.`, `%`) sit in the same 1em cells at 40%
  opacity, which is what keeps the decimal point and the unit on the digits'
  baseline. An overflow-hidden inline-block takes its **bottom margin edge** as
  its baseline, so a normally-set `%` beside it will not align.
- The action is `inert` until the first tap, so it is not a focus stop nobody can
  see, and "Sign in" is in the header throughout for anyone who does not want to
  play.
- **Fit is deliberate**: the whole decision has to be on one screen with no
  scrolling, verified at a 693px viewport. Adding a sixth class overflows it.

### DONE: The sign-in wait is staged (2026-07-28)
`components/onboarding/SyncSequence.tsx`. The portal round trip genuinely takes
several seconds (Zoho login, handoff, three Creator pages) and that was a
spinner. It is now the last movement of the opening, and `app/page.tsx` holds the
screen until it finishes rather than redirecting the moment `isAuthed` flips
(`phase !== "idle"` stands the redirect down; `LoginForm` reports the phase).

- **While waiting it ticks nothing off**, because nothing has arrived. It shows
  what is being attempted and a sweep on a hairline. No fake percentage, and a
  slow portal cannot make it lie.
- **The landing is the real snapshot**: the student's name, then courses, day
  orders, attendance and term days rolling into place. A gated section is left
  out rather than shown as a zero.

**Layout trap worth keeping from the deleted flow:** a `h-full` child of a
`flex-1` viewport does not resolve (percentage height against an indefinite
basis). If a `h-full` child looks top-aligned, check its parent is a flex
**container**, not just a flex item.

### DONE: Entry choreography (2026-07-27)
The entry screens perform with type, not decoration. `playEntrance()` in
`lib/motion.ts` is one timeline shared by the intro and the sign-in, so moving
through the intro and landing on the form reads as one sequence:

    [data-mark]  the small caps mark fades up
    [data-word]  headline words slide up out of their own clipping boxes
    [data-draw]  a rule is drawn left to right
    [data-enter] everything else arrives, staggered

- **`WordMask`** (`ui/editorial.tsx`) splits a line into words, each in its own
  clipping box. Word level, not character level: characters are showy, hurt
  screen readers, and need measurement. The trailing space sits *outside* the
  clip so lines still wrap.
- Start states are in `globals.css` under `html.js` and
  `prefers-reduced-motion: no-preference`, so nothing is hidden from a reader
  without JS or with motion turned off.
- **It runs once and stops.** No looping animation on a screen people visit to
  type a password.
- Measured live: words ease 41.8px to 0 over ~840ms, the rule draws from 420ms,
  and all values are constant after ~900ms.

**The trap, for the third time:** `data-enter` was first put on the `Button`
itself, which already owns its transform through `pressable()`. The entrance
tween and the press tween fought and the button stayed frozen at the entrance's
start state, invisible, while every sibling animated fine. The entrance now
animates a *wrapper*. **Never animate an element that another system already
animates.**

### DONE: Entry experience, first-run intro + typed sign-in errors (2026-07-27)
**There is no sign-up and there must not be one.** The app authenticates against
SRM with the student's own Net ID; it creates no account and stores nothing
server-side (§1 non-goals). A sign-up screen would either be a lie or would
reverse the project's strongest safety property. If asked again, say so.

- **`components/Intro.tsx`**: three panels on first launch only (promise, what it
  does, where the password goes), then the sign-in form. Swipeable, skippable,
  remembered in `skipp.seen-intro`.
  - The seen flag is read through **`useSyncExternalStore`**, not an effect: the
    React compiler lint rejects `setState` in an effect, and the server snapshot
    returns "seen" so a returning user never sees the intro flash.
- **Sign-in leads with the promise**, with the credential handling stated beside
  the form rather than as an opening disclaimer.
- **Typed failures.** The backend now sends `{code, message}` (`_fail()` in
  `main.py`); `lib/api.ts` carries a `FailureCode` on `AuthError`/`PortalError`,
  and `LoginForm.explain()` gives each case its own wording. **CAPTCHA and the
  daily sign-in cap are both HTTP 429 but need opposite advice** ("sign in on the
  portal once" vs "wait, your cached data still works"), which is why the code
  exists rather than matching on prose.
- Entry CTAs use the `outline` variant: the app treats the accent as ink, never
  as a filled slab.
- Verified live: a bogus Net ID returns `user_not_found` and renders
  "No account with that Net ID" with its own advice.

### DONE: Creator credit (2026-07-27)
The signature is set in **Space Grotesk** (`--font-signature`, loaded in
`layout.tsx`). It is deliberately the only place that face is used: a maker's
mark should not look like part of the interface. The rest of the app stays Geist.

"Crafted by Nikhil Balamurugan", in four places, all reading from one config in
`lib/creator.ts`. Fill or blank a URL there and the matching social icon appears
or disappears on its own; with no links at all the name renders as plain text
rather than a button, so the credit never offers a dead control.

- **Profile**: a sticky footer holding Sign out with the credit beneath it, so
  signing out is reachable without scrolling a long page to its end.
- **Sign-in screen**, under the disclaimer.
- **Hidden signature**: five deliberate taps on the masthead label swap it for
  the credit for four seconds. A slow series resets, so it is not hit by accident.
- Tapping the name reveals LinkedIn and Instagram marks (simplified, drawn to
  match `Icons.tsx`), staggered in with GSAP.
- **`rel` is `noopener`, never `noopener noreferrer`.** With the referrer
  stripped, LinkedIn answers with a sign-up authwall instead of the profile.
  `noopener` alone still closes the `window.opener` hole.
- The icon tray is **always mounted** and widens from `max-w-0`. Mounting it on
  open changed the line's width in a single frame, which a centred line reads as
  a jump; it now expands over 300ms.

Two fixes found while building it:
- **`StickyAction` stopped short of the tab bar**, leaving a strip for content to
  scroll through. It now anchors to `bottom: 0` with the bar's height as padding,
  so its backing runs behind the bar. This also fixed the attendance CTA.
- **`fitName` sized the profile name by viewport**, but the text is bound by the
  448px column, so it overshot past that width. It now takes the smaller of a vw
  term and a pixel cap derived from the column. The per-glyph constant is 0.6em,
  measured from this face at this weight rather than guessed.

### DONE: Timetable download as a full grid PNG (2026-07-27)
`lib/timetableImage.ts` draws the **whole timetable** to a canvas by hand and
saves it: day orders down the side, periods across the top, the way a timetable is
pinned to a wall. (A first pass exported only the day being viewed, which is not
what a timetable is.) Chosen over screenshotting the DOM (html2canvas) because it
needs no dependency, is independent of scroll position and viewport, and can be
laid out landscape instead of following the app's phone column.

- Columns come from every `hour` used by any day order, so a day with an extra
  late period still gets a column. Size is computed from the period count, so
  nothing ever clips.
- Labs are drawn in the accent; a footer note says so.
- Colours are read from the live theme tokens with `getComputedStyle`, so a light
  mode user gets a light picture.
- `await document.fonts.ready` before drawing, or the first export lands in a
  fallback face.
- Built from `attendingDayOrders`, so optional courses stay out of it.
- **Custom classes are included, drawn as a dotted blue box.** They carry a real
  time but no period number, so `placeCustom()` spans each one across every
  column its time actually overlaps (a 09:00 to 10:00 class covers P2 and P3),
  falling back to the nearest column if it sits outside the official day. Inside
  the box: the name the student typed (not the auto-abbreviation, which collapses
  "Samsung" to "S"), then the exact time and the room.
  - The blue is deliberately **not** a theme token. It exists only in the export,
    to mean "yours", because the accent already means "lab" there.
  - Boxes are drawn after the official cells so the outline sits above the grid.
  - **Column-snapped, not pixel-proportional.** Proportional edges were tried in
    principle and rejected: periods are unequal in length and a short class would
    produce a box too narrow to hold its own label. The exact time is printed
    inside instead, which is the honest answer.
- Staff ids stripped, and the student's name is title-cased, since the portal
  shouts it and a shared image should not.
- **Do not revoke the object URL straight after `a.click()`** (the first version
  did). Chrome can cancel the download before it has read the blob; it is revoked
  after 10s instead.
- The masthead gained an optional `action` slot for screen-level controls, which
  is where the download button lives.
- `target="_blank"` on the anchor as well as `download`: a browser that ignores
  `download` would otherwise navigate the app away to the image.
- Verified by intercepting `URL.createObjectURL`, rendering the blob back into the
  page and screenshotting it: 4828x2464 across 12 periods and 5 day orders.

### DONE: Grade prediction, corrected to SRM's real model (2026-07-27)
The first version of this shipped with a wrong model. Corrected after studying
the approach ratio'd takes (reading its AGPL source for the domain rules only,
per §9; no code or design was copied).

**The model, in `lib/grades.ts`:**
| Course | Internal | Exam |
| ------ | -------- | ---- |
| Theory | 60 | conducted out of **75**, scaled to 40 |
| Practical | 60 | conducted out of **40**, scaled to 40 |
| Internal-only | 100 | none, grade settles on publication |

**Two mistakes the first version made:**
1. It read `maxTotal` as the eventual internal total. It is the maximum
   **published so far**. Mid-term a subject shows 23/25, which is 23 of an
   eventual 60, not a 25 mark course. `remainingInternal = 60 - publishedMax`
   now carries that, so best-possible stays honest early in the term.
2. It quoted requirements out of the 40 mark weighting. A student sits a **75
   mark paper**; "you need 38 out of 75" is the sentence that helps, so
   requirements are scaled back up to the paper they actually write.

Also: internal-only courses are detected by `publishedMax > 60` and reported as
settled; `predictGpa` gives a credit-weighted GPA (O=10 down to C=5) over the
grades each subject is on track for, deduped by course code so a theory plus
practical pair is not counted twice.

**Honesty note in the UI:** when internals are outstanding, requirements assume
the student takes every remaining internal mark, and the caption says so.

Verified with a node script: mid-term 23/25 gives best possible 98 and needs 62
of 75 for an O; 41/60 theory needs 38 of 75 for a B+ with O out of reach; the
same marks as a practical need 20 of 40; an internal-only 88/100 settles at A+.
UI checked against a temporary fixture, which was then removed.


Requested feature. Note this supersedes the marks target calculator that was
built and then removed on 2026-07-25: it answers the same question, but from the
portal's own numbers rather than from user input.

- **`lib/grades.ts`** is pure and testable. `forecastGrade(scored, internalMax)`
  returns the projected grade, the best grade still reachable, and the marks
  needed in the final for each grade.
- **The final's weight is derived, not asked for**: SRM courses total 100, so
  `finalMax = 100 - internalMax`. A subject marked out of 60 internally leaves a
  40 mark final; one already out of 100 is fully internal, so its grade is
  settled and the UI says so instead of showing requirements.
- **Scale (confirmed with the user, do not change without asking):**
  O 91 / A+ 81 / A 71 / B+ 61 / B 56 / C 50, F below 50.
- Projection assumes the final goes as well as the internals have
  (`scored + finalMax * scored/internalMax`).
- EPS guards on the ceil, same reason as `predictor.ts`: floating point turns a
  clean 20 into 20.000000000000004.
- Verified with a node script over strong/mid/weak/zero internals, a fully
  internal lab, and a 50/50 split. 41/60 projects B+, needs 20 for B+, and O is
  correctly out of reach at 50 marks of a 40 mark final.
- UI verified against a temporary fixture (marks are unpublished this term), then
  the fixture was removed. **If marks look wrong when they land, check the
  `finalMax = 100 - internalMax` assumption first.**

### DONE: Optional courses made structural, dimmed not struck (2026-07-27)
Closing the category of bug rather than the instance.

- **`SessionContext` now exposes `attendingDayOrders`**: the day-order grid with
  optional courses already removed. **Anything that computes attendance takes
  this**; `timetable.dayOrders` is the raw grid and exists only for the schedule
  screen, which has to show optional classes so they can be unmarked.
  `attendingOnly()` lives in `lib/schedule.ts`.
- `projectAttendance` no longer accepts `optionalCodes` at all. It is handed the
  filtered grid, so there is no longer a way to call it wrongly. Home switched to
  `attendingDayOrders` too, which removed its manual `.filter(!isOptional)`.
  Two consumers previously had to remember the rule independently; now neither can
  forget it.
- **Optional classes are dimmed (30%), not struck through.** A strike reads as
  "cancelled"; these classes still happen, the student just does not attend them.
  The meta line names it ("DM · Optional · CLS824") and the spine fades with the
  block.

**The same trap caught us twice in one day:** `revealRows` writes an inline
`opacity: 1` on every `[data-row]`, which beat the `opacity-30` class when both
sat on the same element. The reveal now targets the `<li>` and the muted class
sits on the block inside it, so the two opacities multiply instead of fighting.
Rule: **never put a GSAP-animated property and a CSS class for that same property
on one element.** (The attendance masthead fade was the same mistake.)

### DONE: Leave planner, decision-led + optional courses excluded (2026-07-27)
- **Bug: optional courses were counted in the leave projection.** `classesByKey`
  walked every class on the day order and `projectAttendance` never received
  `optionalCourses`, so marking a class optional changed the timetable and the
  home strip but **not** the forecast. It now takes `optionalCodes` and skips
  those courses, since a class the student does not attend cannot be affected by
  taking the day off. `PredictModal` passes `optionalCourses` from the session.
  Verified live: with `21MAB302T` marked optional, a day-order-5 leave left it at
  3/3 while every other class on that day order moved.
- The forecast now leads with the **decision** in the same language as the
  attendance page: "Margin after this / 1 class still in hand" at poster scale,
  with the before/after percentages demoted to the supporting line, and each
  subject row hanging its margin/required figure on the right.

### DONE: Fixed the attendance masthead fade (2026-07-27)
Reported: scrolling down on Attendance faded the percentage and it never came
back. Measured: it returned to opacity **0.012**, darker than the 0.12 it fades
to, and compounded on each pass.

Cause: **two systems owned the same property.** The masthead was a `data-reveal`
target (so `revealIn` animated its opacity) *and* the `recedeOnScroll` scrub
target. The scrub captured whatever opacity the reveal had left behind as its
start value, so each re-run started from the faded value.

Fixes, all in `lib/motion.ts` and the attendance masthead:
- The masthead is **no longer a `data-reveal` target**. `recedeOnScroll` owns its
  opacity outright. **Never let two tweens write one property.**
- `recedeOnScroll` is now an explicit `fromTo` with `immediateRender: false` and
  `overwrite: "auto"`, so the start value is declared rather than captured.
- `invalidateOnRefresh: true`, because positions are first measured while the page
  is still settling.
- `start` moved from `"top top+=90"` to `"top top"`. The old start was already
  partly past at rest, so the figure sat at 83% opacity before any scrolling.
- Verified over repeated cycles: 1 at rest, 0.12 scrolled away, back to 1.

### DONE: Polish pass (2026-07-27)
Layout frozen, hierarchy kept. Refinement only. Two real bugs surfaced, both of
which had been invisible in every screenshot:

- **`gsap.quickTo(el, "scale", ...)` does not apply.** quickTo handles plain
  properties (opacity worked) but not the `scale` transform shorthand, so
  `pressable()` had been a no-op on **every button in the app** since it was
  written. Fixed in `lib/motion.ts` with `gsap.to(..., { overwrite: "auto" })`.
  **Do not reach for quickTo on transforms.**
- **A Tailwind `scale-*` class fights GSAP.** Tailwind v4 compiles it to the
  standalone `scale` property, which composes on top of GSAP's `transform` and
  cancels the animation. Rest states for animated transforms are set with
  `gsap.set()`, never in the markup.
- **`border-line-strong` did not exist**, so a batch of hover states silently did
  nothing. Added `--color-line-strong` to both themes.
- **Verification note:** the headless Chrome behind the DevTools MCP reports
  `prefers-reduced-motion: reduce`. Every screenshot in this project is therefore
  the reduced-motion path, which is good proof that the fallback works, but the
  animated path must be checked by navigating with an initScript that patches
  `window.matchMedia`, and by using the MCP's real `hover`/`click` (synthetic
  `dispatchEvent` does not trigger React handlers here).

Typography and rhythm:
- Poster scale cut roughly a quarter (`clamp(3.5rem, 22vw, 9rem)`), mega/display/
  hero all reduced, leading loosened. The big type was overpowering the
  information it introduces.
- `ProfileMark` replaces the circular avatar: a squircle with a ring held off it
  that collapses onto the tile on press.
- **Attendance rows now lead with the decision**: the actionable figure is the
  hero (`5 MARGIN`, `1 REQUIRED`) and the subject percentage drops to the meta
  line. The term-to-date percentage keeps its masthead, per the user's note that
  the total was already right.
- Day-order picker distributed across the column with a selection rule.
- Buttons: roomier horizontally, real hover/active states, `outline` variant for
  actions floating over content.

### DONE: Art direction pass, one poster object per screen (2026-07-26)
Direction from the user: stop optimising layout, start making moments. Magazine
cover, not dashboard. Every screen now carries **one colossal object, and they are
deliberately of different kinds** so no two screens read alike:

| Screen | The object |
| ------ | ---------- |
| Home | the live countdown |
| Attendance | the percentage |
| Schedule | the day-order numeral |
| Calendar | the month |
| Marks | the score, set as a stacked fraction (or the count awaiting) |
| Profile | the student's name |

- **`--text-poster`** in `globals.css` is `clamp(5rem, 30vw, 13rem)`. Sized in vw so
  the object always reaches for the page edges. **One per screen, never two.**
- **`.optical`** pulls display type left by 0.055em so its glyph edge, not its side
  bearing, aligns with the gutter. Without it a poster numeral looks indented
  against everything beneath it.
- **Filled blocks are banned.** An earlier pass used a solid orange band on Home and
  a solid paper block on Attendance; the user found both ugly. The accent is now
  **ink, never fill**: rules, text and outlines only. `Feature` was deleted, and the
  primary button uses `variant="outline"`.
- **`TrackRule`** replaced every bar-in-a-box. A hairline track, a fill to the value,
  and a tick at the threshold. On Attendance every row shares the tick position, so
  the ticks **align into a column down the page** and a subject that falls short is
  visible as a rule that stops before it. That device is the screen's identity.
- **Type is sized to content where content varies.** `fitName()` on Profile picks the
  largest size at which the longest word still fits (~0.55em per glyph). A numeral
  can be cropped for effect; a surname cut mid-word just reads as breakage.

### DONE: Home rebuilt as a countdown cover (2026-07-26)
Home is no longer a summary of the app; it is a cover for one moment. Three beats:
1. **The cover.** A live countdown is the hero, set against the day-order numeral
   blown up to 13rem and bled off the right edge (labelled "Day order", so it is
   information rather than ornament). `components/Countdown.tsx` writes both units
   straight to the DOM through refs, so a screen that ticks every second **never
   re-renders React**. It is always two stacked units (`16h` solid over `31m`
   ghosted) so the composition keeps its shape whether the wait is four days or
   four minutes. Only the leading unit animates; the trailing one just ticks.
2. **A full-bleed accent band** carrying attendance. This is the only orange on
   the screen.
3. **The rest of the day**, led by large tabular times with the course name as
   support, which gives the section a rhythm unlike any other screen's list.
- `buildCover()` picks the moment: the end of the class you are in
  ("In class, ends in"), the start of the next one, or the return after a
  holiday/weekend ("Classes resume in", with the holiday named underneath).
- `mergeRuns()` collapses consecutive periods of the same course, because a
  two-period lab is one class to a student and rendered as two rows it looked
  like a duplicate-key bug.
- **Do not compute the countdown during render.** `Date.now()` in a render body
  is rejected by the React compiler lint (`react-hooks/purity`). The first value
  is written in `useLayoutEffect`, before paint, so the hero is never blank.
- Verified in all four states (next class, in class, holiday, nothing scheduled)
  by mocking the clock. **CLS 0.00, LCP 297ms** despite the per-second updates:
  tabular figures plus the fixed two-line block mean nothing reflows.

### DONE: Editorial pass, one rhythm per screen (2026-07-26, later)
The first redesign was systematic but monotonous: six screens, one composition
(eyebrow, title, hero figure, rounded card list). Rebuilt again so each screen has
its own structure. Logic still untouched.
- **`components/ui/editorial.tsx`** added: the content layer (see §8). `.bleed` /
  `.bleed-pad` in `globals.css` let a block break the page gutter to full width.
  Careful: `bleed` + `w-full` fight each other, since `w-full` resolves against the
  padded content box and leaves a gap on the right. Use `block` without `w-full`.
- **`text-mega`** (6.5rem) added for the one focal figure per screen.
- **ScrollTrigger** is now registered in `lib/motion.ts`: `recedeOnScroll` (the
  masthead figure recedes as the page scrolls under it, once per screen) and
  `revealRows` (rows arrive once, on enter, never re-animating on scroll back).
- **Nav is icon-only.** The five words along the bottom edge repeated what each
  screen's masthead already said.
- **The shell is now a thin masthead** (section name + avatar, 56px). Screens
  compose their own opening below it, which is what makes the rhythms differ.
- Fixed while doing it: home showed the next class as the hero **and** as row 01 of
  the list below (the list now starts after the hero); `1 classes in a row`
  pluralisation; the sticky CTA sat behind the tab bar.
- Re-measured: LCP 369ms, **CLS 0.00**.

### DONE: Full redesign, design system + GSAP motion (2026-07-26)
The prototype UI was replaced wholesale. Logic (session, predictor, schedule, crypto,
alerts, parsers) was NOT touched; only presentation.
- **Design system** in `globals.css` (`@theme`): ink ramp, 3 text levels, one accent,
  semantic states, a 7-step type scale, `radius-control/card/sheet`, two shadows, and
  motion tokens. Screens compose `components/ui/` primitives; nothing is styled ad hoc.
- **GSAP replaces Framer Motion entirely** (framer-motion uninstalled). All motion goes
  through `lib/motion.ts`: `DUR`/`EASE` tokens, `useGsap` (scoped `gsap.context`, cleans
  up on unmount), `revealIn` (the standard staggered entrance, opt in with `data-reveal`),
  `countTo` (one counting figure per screen), `pressable`. **`prefersReducedMotion()` is
  checked in exactly one layer**: every helper settles to the final state instead of
  animating, and pull-to-refresh keeps working without the rubber-band.
- **`html.js` is set by `THEME_INIT_SCRIPT` before paint** so `[data-reveal]` can start
  hidden without ever hiding content from a no-JS reader. Do not remove it.
- **IA changes:** home is now hero (next class) + attendance status + agenda + only
  actionable alerts; the duplicate chip strip and quick-cards are gone. Attendance leads
  with the figure and a worded verdict. Marks shows a real empty state instead of a wall
  of `0/0`. Calendar gained a "Coming up" holiday list.
- **Deleted:** `Ring.tsx` (the green ring the brief banned), `NumBadge.tsx`,
  `StatePanel.tsx`. Replaced by `Meter`, plain type, and `StateView`.
- **Fixed while redesigning:** the profile name field kept the "there" fallback because it
  was seeded before the snapshot arrived (now reset during render); the portal's ALL-CAPS
  names and `Engineering(CS)` are tidied for display; faculty staff ids are stripped from
  the timetable.
- **Measured after:** LCP 361ms, **CLS 0.00** (was 0.04; fixed by replacing the restore
  spinner with a skeleton that matches the real layout). No target under 44px. No
  horizontal overflow at 320, 390, 768 or 1280.

### DONE: Light theme, SVG icon set, copy cleanup (2026-07-25)
- **Dark/light mode.** `data-theme` on `<html>`; `globals.css` redeclares the colour tokens under
  `html[data-theme="light"]`. `lib/themeScript.ts` holds `THEME_INIT_SCRIPT`, inlined in
  `layout.tsx` `<head>` so the saved theme applies **before paint** (no flash); it must stay free
  of React imports, since `layout.tsx` is a server component and importing a module that pulls in
  `useSyncExternalStore` there is a build error. `lib/theme.ts` (client) exposes `useTheme()` via
  `useSyncExternalStore` (server snapshot "dark") and `setTheme()`, which also rewrites the
  `theme-color` meta. Choice persists in `skipp.theme`. `<html suppressHydrationWarning>` covers
  the attribute the pre-paint script adds. The control lives in an "appearance" card on `/profile`.
- **New tokens** `line`, `line-strong`, `ring-track` replace every hard-coded `white/x` alpha,
  which would otherwise disappear on a white background.
- **No emoji.** All emoji and box-drawing glyphs are gone, replaced by inline SVG in
  `components/Icons.tsx` (bottom nav, alert feed, timetable rows, predict modal, pull-to-refresh,
  state panels, avatar fallback). `lib/alerts.ts` now carries a typed `kind` instead of an emoji
  string, and the dashboard maps kind to an icon component.
- **No dashes.** Em/en dashes removed from UI text, comments, docstrings and docs across frontend,
  backend and README. Watch out: in `# noqa: BLE001` comments a comma makes ruff read the following
  word as another rule code, so those use parentheses. Time ranges now read "02:20 to 03:10".
- Verified live in both themes on every page, plus a reload (theme persists, no console errors).

### DONE: Predict simplified, overall card de-cluttered (2026-07-25, later)
Three changes on request, all in response to "why would I predict a day that is already over":
- **Leave-only.** The **attending** and **od·ml** tabs are gone; every selected date is a leave.
  `projectAttendance` now takes `leaveDates: string[]` instead of `selections: Record<string,
  DayKind>`, and `DayKind` is deleted. If od/ml ever comes back, it is an attended+1 conducted+1
  variant, see git history.
- **Past days are not selectable.** `isOpen(date)` requires a working day AND `date >= today`, and
  the month strip only lists months from the current one onward (falling back to the full list if
  the whole term is in the past, which is what happens when the clock sits outside the term).
- **Attendance overall card** no longer shows "N classes to spare". It shows the ring plus
  `attended/conducted` and the subject count. The per-subject rows keep their big can-skip and
  required numbers, which is where that number is actionable.

### DONE: Day-order timetable + calendar (Phase 4, 2026-07-22): the big feature
SRM runs a **Day Order** system (1-5, rotating; holidays don't advance it), not weekday-based.
Built + validated against a real capture AND a friend's app (exact match on DO2/DO3):
- **Data sources (3 Creator pages, fetched in ONE login by `/timetable`):**
  - `My_Time_Table_2023_24` → student courses (slot per course).
  - `Unified_Time_Table_2025_batch_2` → the slot × day-order × time grid (batch-specific;
    this student is **Batch 2**). `services/unified_timetable.py`.
  - `Academic_Planner_2026_27_ODD` → date → day order + holidays (HTML-entity-encoded month
    grid, 6 month-blocks × 5 cols `[Date,Weekday,Event,DayOrder,-]`). `services/academic_planner.py`.
- **Fusion:** `services/schedule.py` maps slot→course (theory letters A-G; lab ranges like
  `P37-P38-`/`L51-L52-` expand to grid P##/L## cells) → per-day-order timed class list +
  auto-abbreviations (initials, override map e.g. 21CSE742P→"DBMS"). `/timetable` returns
  `{student, courses, dayOrders[5], calendar[180]}`.
- **UI:** Home (today's day-order strip + "up next" hero), Timetable (day-order timeline w/
  breaks + DO 1-5 selector), Calendar (month grid w/ day-order superscripts + holidays).
  Page-name/batch/AY constants are hard-coded in `client.py`, TODO: discover from the menu.
- WARNING: "today's day order" needs the real clock to fall inside the term; `focusDay()` falls back
  to the first working day when it doesn't (the AY2026-27 data is "future" vs a real clock).

### DONE: PREDICT leave planner (2026-07-25): replaced the inline bunk simulator
Attendance page is clean again (overall ring + per-subject rings/lines at 75%, no threshold chips)
with a prominent orange **PREDICT** button → full-screen `components/PredictModal.tsx`:
month calendar (day-order dots, today ringed), **single day / date range** modes, total-days
+ confirm → a forecast view (overall before→after with a trend delta + per-subject after).
`lib/leavePredictor.ts` projects attendance: for each selected date → its day order → class
periods per subject → conducted+1. **Keyed by code + lab-ness**
(`::th`/`::lab`) because a course has separate Theory + Practical attendance rows sharing one code
(e.g. 21CSC302J), theory periods hit the theory row, lab periods the practical row. Verified live
(3 leave days: 95.2%→52.6%, CN 3/3→3/6=50%).
- Forecast shows **recovery classes** (the actionable bit): per subject below 75% → "attend N more to
  recover 75%" (mustAttend on the after-numbers), plus an overall "attend N more to get back to 75%".
- Modal + result both use pinned header/tabs/confirm (`shrink-0`) + a scrollable middle
  (`min-h-0 flex-1 overflow-y-auto`), the earlier no-scroll bug on short viewports.
- **Bunk planner+** (attendance page): adjustable target chips (75/80/85/90) recompute all numbers
  client-side (`lib/predictor.ts`, mirrors backend + EPS guards for float ceil/floor); per-subject
  expandable "if I skip N" simulator with projected % + safe/unsafe.
- **Marks target calculator** (`components/MarksCalculator.tsx` on marks page): enter internal
  scored/max + final max → needed final-exam score per grade (O/A+/A/B+/B/C), secured/not-reachable.
- **Installable PWA:** `app/manifest.ts` (standalone, theme #000000, start_url /), real PNG icons in
  `public/` (192/512/maskable + apple-icon, generated via canvas), `public/sw.js` (network-first
  runtime cache, offline) registered in prod only (`components/PWARegister.tsx`), apple-web-app +
  theme-color meta in `layout.tsx`. Installable on localhost/HTTPS; phone needs HTTPS (tunnel/deploy).
- **Notifications = in-app alerts feed** (`lib/alerts.ts`, on Home): danger (below-target subjects
  "attend N to fix") → warning (on-the-line "don't bunk it") → next class → holiday → "all safe".
  True push deferred to post-deploy (needs a push service).
- Also: API base now derives from `window.location.hostname` so LAN/phone works with no env
  (`lib/api.ts`); backend CORS uses a LAN-origin regex + binds `0.0.0.0` for phone testing.

### DONE: Freshness: 15-min window + refresh-on-focus + pull-to-refresh (2026-07-25)
So a class/attendance update shows without manual action, while staying under the sign-in cap:
- `STALE_MS` lowered 3h → **15 min**. Cached data shows instantly; a background refresh runs only
  if older than 15 min.
- **Refresh-on-focus:** `SessionContext` listens for `visibilitychange`/`focus` and does a silent
  `refreshIfStale()` (guarded by a ref + the 15-min check) when the app is reopened/foregrounded.
- **Pull-to-refresh:** `components/PullToRefresh.tsx` wraps the header+content in `AppShell`
  (onRefresh = `refresh()`). Touch-drag from the very top rubber-bands the content (spring) and
  reveals an orange indicator; arrow flips ↓→↑ past the 70px threshold; release parks at 54px with
  a spinner, then snaps back. `overscroll-behavior-y: none` on body disables the browser's own P2R.
  Verified live via synthetic touch events (gesture fires `/refresh`, animation renders).

### DONE: Encrypted snapshot cache: instant, login-free reloads (2026-07-25)
The big fix for the daily sign-in cap (`SI503`/429). The last `/refresh` snapshot is now cached
**encrypted** on-device (same non-exportable AES-GCM key, `skipp.snap` in localStorage;
`crypto.ts` `saveSnapshot`/`loadSnapshot`/`clearSnapshot`). On rehydrate, `SessionContext` shows
the cached snapshot **instantly, no login, no spinner**, and only background-refreshes when it's
older than `STALE_MS` (3h). So reloads/HMR within a session cost **zero Zoho sign-ins**; a failed
background refresh silently keeps the cache. Cache is written on login/refresh/background-refresh,
cleared on logout. Profile page gained a "data · updated Xh ago · refresh" control (manual
`refresh()`). VERIFIED live: a reload fires zero `/refresh` calls, so zero Zoho sign-ins.

### DONE: Profile page (2026-07-24)
Orange avatar button (first initial) in every page header (top-right, hidden on `/profile`) → the
`/profile` page. Contains: editable **display name** (custom, on-device `skipp.name.<reg>`, overrides
the "sup!" greeting), academic summary (attendance %, course count, total credits), full student
details (name, reg no, program, dept, section, sem, batch, mobile, AY), the course list (code/title/
credit/category/faculty/slot), customization counts (custom classes, optional courses), disclaimer,
and the **log out** button (moved out of the header). `SessionContext` gained `displayName` /
`setDisplayName`. Note: `AppShell`'s `greeting` prop is now a boolean (Home), not a name string.
VERIFIED live: the page renders with real student data and the theme control now lives here too.

### DONE: Optional classes + nav reorder (2026-07-24)
Students can mark any official course **optional** (electives they don't attend): dimmed +
strikethrough + grey "optional" badge in the timetable (toggle "mark optional"/"make required"),
excluded from Home's up-next/strip and the day-overview count. Per-course (by code, so all its
periods dim). Stored on-device (`skipp.optional.<reg>` in localStorage), managed in `SessionContext`
(`optionalCourses`/`toggleOptional`); `daySchedule()` takes `optionalCodes` and sets
`ScheduleItem.isOptional`. Bottom nav reordered to **marks · attnd · home · time · cal** (Home centered).

### DONE: Custom classes (user-added, on-device only, 2026-07-23)
Users can add extra classes the portal doesn't list (makeup/extra classes) to any day order.
Frontend-only, the backend stores nothing. `CustomClass` persisted in localStorage keyed by
reg number (`lib/customClasses.ts`), managed in `SessionContext` (`addCustomClass`/`removeCustomClass`).
`lib/schedule.ts` `daySchedule()` merges official `ClassPeriod`s + custom into a sorted
`ScheduleItem[]` (shared display type; official + custom both map to it). Timetable page has a
"+ custom class" bottom sheet (`components/CustomClassSheet.tsx`, day order + name + start/end +
room); custom rows show an amber "custom" badge + remove button; they also flow into the Home
strip/up-next. Typechecks + builds; **not yet clicked live** (built during SI503 lockout).

### DONE: On-device session persistence (Phase 3 security, `frontend/src/lib/crypto.ts`)
Non-exportable AES-GCM key in IndexedDB, encrypted creds blob in localStorage. `SessionContext`
rehydrates on load (decrypt → refetch timetable) so a return visit **doesn't retype the password**.
Clearing browser data wipes both (kill switch). Creds still never persisted server-side.

- **Phase 0 **, scaffolded. Frontend = **Next 16 + React 19 + Tailwind v4** (not the 14
  in §2; `create-next-app@latest` shipped newer). Tailwind v4 uses `@theme` in
  `globals.css`, no `tailwind.config.ts`. `@ducanh2912/next-pwa` deferred to Phase 5.
  Backend = FastAPI, `/health` works. Python 3.14 → deps unpinned (`>=`) for wheels.
- **Backend venv:** `cd backend && ./.venv/bin/python …`. Spike runner: `spike_login.py`
  (prompts for creds via getpass; dumps to gitignored `captures/`).

### Login flow: WORKING (in `backend/core/session.py`)
Zoho IAM inside an iframe. `uriPrefix = /accounts/p/40-10002227248`.
- **CSRF:** double-submit, value of `iamcsr` cookie → header `X-ZCSRF-TOKEN: iamcsrcoo=<v>`.
- **Password encryption OFF** (`encryption/script` → `encryptData.enabled=false`) → plaintext/HTTPS, no RSA.
- **Identifier = full email** `<netid>@srmist.edu.in` (portal appends the domain; bare netid → "User does not exists").
1. `GET {prefix}/signin?...` → sets `iamcsr`, `stk`.
2. `POST {prefix}/signin/v2/lookup/{urlencoded email}` body `mode=primary&cli_time=…&orgtype=40&service_language=en` → `{lookup:{identifier:<zuid>, digest}}`.
3. `POST {prefix}/signin/v2/primary/{zuid}/password?digest=…&…` JSON `{"passwordauth":{"password":"…"}}` → 201, code `SI303`, returns `passwordauth.redirect_uri` (a `/preannouncement/block-sessions` interstitial → follow `.../next`).

### RESOLVED: app-session handoff (browser capture via chrome-devtools MCP, 2026-07-22)
Old blocker: after login we held only IAM cookies (`iamcsr/stk/_iamtt`) + `JSESSIONID`, but
every Creator page still returned the **login shell**, the app treated us as logged out.

**Root cause (confirmed by capturing a fresh browser login):** the signin session must be
registered with the academia **service URL**
`https://academia.srmist.edu.in/portal/academia-academic-services/redirectFromLogin`,
passed as `serviceurl` on the **signin GET**. Only then does the post-password redirect
(`…/preannouncement/block-sessions/next` → **302** → `redirectFromLogin`) mint the app
authorization cookies **`_iamadt_client_<zaid>`** / `_iambdt_client_<zaid>` /
`__Secure-iamsdt_client_<zaid>`. Without `serviceurl`, IAM has nowhere to route `…/next`, so it
never grants the app token, `JSESSIONID` alone is necessary but NOT sufficient.

**The fix (working, proven end-to-end in Python 2026-07-22):**
- `client.py`: `SIGNIN_PAGE` now appends `&serviceurl=<url-encoded redirectFromLogin>`.
- `session.py`: after `SI303`, `_clear_announcements()` follows `redirect_uri` → the
  block-sessions interstitial → `.../next` (httpx `follow_redirects` walks the 302 to
  `redirectFromLogin`, minting `_iamadt_client_*`), then `_bootstrap_app_session()` GETs `/`
  for `JSESSIONID`. `Session.fetch_page(name)` then fetches Creator pages with headers
  `X-Requested-With: XMLHttpRequest` + `Referer: https://academia.srmist.edu.in/`, raising typed
  `PageInaccessible` (403) / `PageNotFound` (404) / `AppSessionError` (login-shell) errors.
- Verified: `spike_login.py` logs in and parses the live timetable page (9 courses); attendance
  returns the real 403 → `PageInaccessible`. (Exact working cookie header in gitignored
  `backend/captures/`.)

### Page structure (from a real browser capture, 2026-07-21)
Portal is a Zoho Creator SPA. Each section is a server-rendered **Creator page** fetched via
`GET /srm_university/academia-academic-services/page/<PAGENAME>` (header
`X-Requested-With: XMLHttpRequest`). The table HTML is embedded inside a
`pageSanitizer.sanitize('…')` JS string (unescape `\xNN`/`\x22`/`\x27` then parse the HTML).
- App link name: **`academia-academic-services`**
- **Timetable + course list** page: **`My_Time_Table_2023_24`** (PAGEID `2727643000074006011`,
  `ISAPPMODE:true`, display name "My Time Table 2024-25"). This is the "My Time Table &
  Attendance" menu item (`#My_Time_Table_Attendance`). Fetches 200, parses cleanly.
  Contains: student info block (Reg No, Name, Batch, Program, Dept+Section, Semester) + a
  `course_tbl` table with columns **S.No, Course Code, Course Title, Credit, Regn. Type,
  Category, Course Type, Faculty Name, Slot, Room No., Academic Year**. NO attendance %/hours
  columns, this page is registration/timetable only.
- **Attendance** page: **`My_Attendance`**, CONFIRMED to exist (returns **403 "Page
  inaccessible … contact your administrator"**, not 404). All other guesses (`My_Marks`,
  `My_Attendance_Details`, year-suffixed variants) → **404**.

### WARNING: Login robustness: concurrent-session block + CAPTCHA (2026-07-22)
Two anti-automation gates surfaced while smoke-testing the full stack:
- **Concurrent-session limit (2 max).** If the account already has 2 active IAM
  sessions, the post-login interstitial becomes Zoho's *"Maximum concurrent
  sessions limit exceeded"* (ConcurrentBlock) page, and `.../next` bounces back to
  it forever (never mints `_iamadt_client`). Fix in `session.py`:
  `_clear_announcements` detects the `terminateAllSession` marker and issues the
  page's own `DELETE {IAM_PREFIX}/webclient/v1/announcement/pre/blocksessions`
  (double-submit CSRF header) once, then re-follows `.../next`. Also:
  `Session.close()` now logs out server-side (`GET {IAM_PREFIX}/logout?serviceurl=…`)
  so scrapes don't pile up sessions and hit the limit in the first place.
- **HIP / CAPTCHA (code `IN108`, "HIP REQUIRED").** After many rapid logins IAM
  demands a CAPTCHA at the lookup (or password) step. Can't be solved headlessly.
  Surfaced as typed `CaptchaRequired` → HTTP 429. It clears on its own after a
  cooldown; **don't hammer the portal** (CLAUDE.md §9). Interactive CAPTCHA solving
  (show HIP image to user, submit `hipcode` + `cdigest`) is a future enhancement.
- **Daily sign-in cap (code `SI503`, "maximum sign-in threshold for the day").**
  A HARD per-account limit, no login works until it resets (~24h). Surfaced as
  typed `SignInLimitReached` → HTTP 429. The strongest reason to **cache/persist
  the session** (frontend now encrypts creds on-device, AES-GCM, so a return
  visit rehydrates without a new sign-in) and to never auto-retry logins in a loop.
- `SKIPP_DEBUG_LOGIN=1` dumps handoff/shell HTML to gitignored `captures/` and logs
  cookie *names* (never values), the tool used to diagnose all of the above.

### RESOLVED: one Zoho sign-in per session (was the SI503 driver)
Previously every `/timetable`, `/attendance`, `/marks` call did a fresh login, so one
browsing session could fire 4-5 sign-ins toward the daily `SI503` cap. **Fixed 2026-07-22:**
- **`POST /refresh`** (`models/snapshot.py`, `main.py`) logs in ONCE and returns
  `{timetable(+dayOrders+calendar), attendance, marks}`, attendance/marks each carry a
  `status` (ready/gated/error) so a gated section doesn't sink the call (`_try_section`).
- **Frontend** calls `/refresh` once on login/rehydrate and caches the whole snapshot in
  `SessionContext`; dashboard/attendance/marks read from cache (no per-page login). A manual
  `refresh()` is exposed for a deliberate re-pull.
- Net: a whole session (all tabs + reloads, thanks to on-device persistence) = **one sign-in**.
- Single-section routes (`/timetable` etc.) still exist but the app doesn't use them by default.
- VERIFIED live (2026-07-23): one login populates home, timetable, calendar, attendance and marks.

### LIVE, verified end-to-end (2026-07-23): attendance and marks enabled
`My_Attendance` went live once classes started. Full app verified in-browser against real data:
- **`My_Attendance` holds BOTH tables:** an **attendance** table (`Course Code | Course Title |
  Category | Faculty | Slot | Room No | Hours Conducted | Hours Absent | Attn %`) AND a **marks**
  table (`Course Code | Course Type | Test Performance`(nested)). So marks parse the same page
  (`PAGE_MARKS = PAGE_ATTENDANCE`).
- **Fixes made against the real HTML (were blind before):**
  - Attendance code cell is `21CSC302JRegular` (code+regn-type) → `_course_code()` regex-extracts
    the clean code (`services/attendance.py`).
  - Marks table has NO title column (col 2 is Course Type) → parser sets `title=""`, and `/refresh`
    enriches titles from the timetable courses by code (`main.py`).
  - **Planner was silently empty live**: `parse_planner` needs HTML-entity-*unescaped* input, but
    the route passed raw encoded HTML → now `academic_planner.parse_planner` unescapes internally.
- **Verified live:** attendance 92.9% + bunk predictor; marks (titles correct, 0 components, no
  tests yet 2 days in); calendar (today Jul 23 = DO3, superscripts + holidays); home day-order +
  "next: Independence Day"; one-login `/refresh` caches all; session rehydrate on reload; **custom
  classes** (add → merge/sort → CUSTOM badge → remove, persisted on-device).
- `SKIPP_DEBUG_LOGIN=1` also dumps each fetched Creator page to `captures/page_<name>.html`.

### NEXT STEP
Everything in §7's roadmap is built, and both halves are deployed on Vercel. What remains:
1. **Notifications are in-app only, by decision** (see the 2026-08-03 entry). The push scheduler
   that would reach a closed phone was built and removed; rebuild it only if asked. What is
   untested is a real notification on a real handset, which needs the installed PWA.
2. **Discover page names, batch and academic year from the portal menu** instead of the constants
   hard-coded in `core/client.py`, so the app works for students in other batches and terms.
3. **Interactive CAPTCHA solving** (show the HIP image, submit `hipcode` + `cdigest`). This moved
   up the list after deploying, see the note on datacenter egress in the Vercel entry.
4. Test the PWA install on real phones.

### UPDATE (2026-10-27/28): Leave Predictor, PWA Cache, and Student Portal Prompt

1. **Leave Predictor Overhaul (`frontend/src/lib/leavePredictor.ts`)**:
   - **Multi-slot duration calculation (`getSlotHours`)**: Accurately computes duration across multi-period formats (e.g. `L51-L52`, `P37-P38-P39`, theory slots `A-B` or bare `A` = 1 hour).
   - **Two-pass Course Matching (`findMatchingSubject`)**: Matches exact course codes first, then falls back to normalized base code (e.g., matching timetable slot `21CSC302J` with `21CSC302JTheory` / `Lab`).
   - Ensures exact percentage and margin match under all leave prediction scenarios.

2. **PWA Service Worker Invalidation Rule (`frontend/public/sw.js`)**:
   - The frontend is an installable PWA using a hand-written Service Worker (`sw.js`).
   - **CRITICAL**: Whenever shipping UI changes, bug fixes, or new components to production, **ALWAYS bump the cache version** (`CACHE = "skipp-vX"`) in `frontend/public/sw.js`. Otherwise, mobile devices and PWA home-screen installs continue serving stale cached JS bundles.

3. **SRM Portals Architecture: Academia vs Student Portal**:
   - **Academia (`academia.srmist.edu.in`)**: Zoho Creator app. Admin frequently gates `My_Attendance` (HTTP 403) during the term.
   - **Student Portal (`sp.srmist.edu.in`)**: Java servlet app where attendance is actively published and updated daily.
   - **Centered Login Prompt (`StudentPortalPromptModal.tsx`)**: When a student signs in via Academia and attendance is gated or missing, a centered modal appears prompting them to connect their SRM Student Portal credentials (`sp.srmist.edu.in`) to view live attendance & marks. Captcha is solved automatically via background OCR (`/sp/auto-login`), with manual fallback if needed.
   - **Credential Note**: Note that Student Portal password is often different from Academia password, but do NOT assume or state it is their email password since users may have changed it.

4. **Git Privacy Rule (CRITICAL)**:
   - **NEVER** mention competitor apps (e.g., `ratiod`, `getratiod.lol`) in any git commit message, PR description, or public code comments. Keep all commits focused strictly on Skipp.

**Local dev:** backend `cd backend && ./.venv/bin/uvicorn main:app --host 0.0.0.0 --reload`
(port 8000); frontend `cd frontend && npm run dev` (port 3000). Do **not** run `npm run build`
while the dev server is running, it corrupts `.next`; use `npx tsc --noEmit` and `npx eslint src`
to check instead. chrome-devtools MCP works via the plugin server (there is deliberately no
`.mcp.json`).
