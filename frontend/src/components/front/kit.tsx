"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import gsap from "gsap";
import Lenis from "lenis";
import { IconArrowRight, IconChevronLeft } from "@/components/Icons";
import { prefersReducedMotion } from "@/lib/motion";

/**
 * THE FRONT DOOR'S ONE LANGUAGE: Nikhil's Style 2, Bold mood.
 *
 * Chosen with the user (2026-12-03): Bold, paged, and a character of Skipp's
 * own as the hero. Bold on purpose, because the Glass look already speaks
 * Style 2 in its Calm and Night moods, and the way in must not read as a
 * preview of one look. Tomato red ground, condensed uppercase display type set
 * tone on tone, solid pills, stickers, and Skipp, a flat student in a
 * mortarboard who peeks over the giant wordmark.
 *
 * The rules this follows, from the Style 2 page:
 *  - no eyebrows, no mono kickers, no numbered labels above a heading;
 *  - no arches, no drop shadows, no grey card grids;
 *  - danger and positive sit on `surface`, never on the red ground, and always
 *    carry a word;
 *  - the dot texture at most once per page, inside one small thing;
 *  - entrances fade and lift 18px over 800ms on the settle curve.
 *
 * Fixed colours, not the theme tokens: this is seen before anybody has chosen
 * anything, and the look chapter changes the app's tokens live, which must not
 * repaint the tour.
 */
export const C = {
  ground: "#E2462F",
  surface: "#FBD9CB",
  ink: "#2A0805",
  giant: "#7A1A14",
  pill: "#7A1A14",
  onPill: "#FBD9CB",
  accent: "#FBD9CB",
  onAccent: "#7A1A14",
  portal: "#141010",
  onPortal: "#FBD9CB",
  line: "rgba(42,8,5,0.25)",
  danger: "#A3300F",
  positive: "#1E6B3A",
  skin: "#E3A97A",
  charInk: "#141010",
} as const;

/** Sofia Sans Extra Condensed 900, uppercase: Bold's display and numeral face. */
export const DISPLAY = "var(--font-bold-src), 'Arial Narrow', sans-serif";
/** Host Grotesk: every word that is read rather than looked at. */
export const SANS = "var(--font-glass-src), var(--font-geist-sans), system-ui, sans-serif";

/** Style 2's three curves, as GSAP eases. */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x;
      const d = dx(t);
      if (Math.abs(e) < 1e-5 || d === 0) break;
      t -= e / d;
    }
    return sy(Math.min(1, Math.max(0, t)));
  };
}
export const SETTLE = bezier(0.2, 0.8, 0.2, 1);
export const SPRING = bezier(0.3, 1.35, 0.4, 1);
export const PORTAL = bezier(0.75, 0, 0.15, 1);

/**
 * Lenis on one of the way in's own scrollers (a chapter, the install offer),
 * never on the page: every screen here is a fixed overlay with the body
 * locked, so the thing that scrolls is an inner box. Lenis is given that box
 * as its wrapper and its first child as the content.
 *
 * It is driven by GSAP's ticker, not its own loop, so the scroll and every
 * tween on the screen advance on the same frame from the same clock: that is
 * what makes a scroll during an entrance read as one motion rather than two.
 *
 * Touch keeps the phone's own scrolling (`syncTouch` off): iOS and Android
 * momentum is already the smoothest thing a finger can drive, and replacing it
 * is how a smooth scroll library makes a phone feel worse. What Lenis smooths
 * is the wheel and the trackpad, which is where scrolling is steppy. Reduced
 * motion gets no Lenis at all.
 */
export function useLenis(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const wrapper = ref.current;
    const content = wrapper?.firstElementChild as HTMLElement | null;
    if (!wrapper || !content || prefersReducedMotion()) return;
    const lenis = new Lenis({
      wrapper,
      content,
      lerp: 0.09,
      smoothWheel: true,
      syncTouch: false,
      autoRaf: false,
    });
    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, [ref]);
}

/**
 * A headline whose LINES rise out of their own masks, on the settle curve,
 * 80ms apart, while fading up from 0. Each line is clipped by a box with room
 * below it for the condensed face's tails, pulled back as negative margin so
 * the leading does not move. Lines carry `data-line`; whoever owns the screen
 * animates them. Nothing hides them in CSS, so a reveal that never runs leaves
 * the headline readable.
 */
export function Lines({ lines }: { lines: string[] }) {
  return (
    <>
      <span className="sr-only">{lines.join(" ")}</span>
      <span aria-hidden className="block">
        {lines.map((l, i) => (
          <span key={i} className="-mb-[0.12em] block overflow-hidden pb-[0.12em]">
            <span data-line className="block">
              {l}
            </span>
          </span>
        ))}
      </span>
    </>
  );
}

/** The line reveal for `Lines`, onto a timeline. */
export function riseLines(tl: gsap.core.Timeline, targets: Element[] | NodeListOf<Element>, at = 0) {
  if (!targets.length) return tl;
  return tl.fromTo(
    targets,
    { yPercent: 105, opacity: 0 },
    { yPercent: 0, opacity: 1, duration: 1, ease: SETTLE, stagger: 0.08 },
    at,
  );
}

const PRESS =
  "transition-transform duration-[350ms] ease-[cubic-bezier(.3,1.35,.4,1)] active:scale-[0.96] active:duration-[90ms]";

/**
 * The shared entrance: everything marked `data-f` fades and lifts 18px, in
 * document order, 90ms apart. Nothing is hidden in CSS first, so an entrance
 * that never runs leaves a readable page.
 */
export function fadeLift(tl: gsap.core.Timeline, targets: Element[] | NodeListOf<Element>, at = 0) {
  if (!targets.length) return tl;
  return tl.fromTo(
    targets,
    { opacity: 0, y: 18 },
    { opacity: 1, y: 0, duration: 0.8, ease: SETTLE, stagger: 0.09 },
    at,
  );
}

/** The one action: a cream pill, with the arrow in a maroon disc at its end. */
export function PrimaryPill({
  label,
  onClick,
  className = "",
}: {
  label: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex h-[58px] items-center justify-between gap-4 rounded-full pl-[26px] pr-2 text-[17px] font-medium ${PRESS} ${className}`}
      style={{ background: C.accent, color: C.onAccent, fontFamily: SANS }}
    >
      {label}
      <span
        className="grid size-[42px] shrink-0 place-items-center rounded-full"
        style={{ background: C.onAccent, color: C.accent }}
      >
        <IconArrowRight size={18} className="transition-transform duration-300 group-hover:translate-x-0.5" />
      </span>
    </button>
  );
}

/** The second choice: a solid maroon pill, which is what Bold's pills are. */
export function SolidPill({
  label,
  onClick,
  className = "",
}: {
  label: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-11 items-center justify-center rounded-full px-5 text-[16px] font-medium ${PRESS} ${className}`}
      style={{ background: C.pill, color: C.onPill, fontFamily: SANS }}
    >
      {label}
    </button>
  );
}

/**
 * The way back, top left on every page of the way in. Always the same place
 * and the same shape, so it is found by reflex rather than by looking.
 */
export function BackButton({ onClick, label = "Back" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`grid size-11 shrink-0 place-items-center rounded-full ${PRESS}`}
      style={{ background: C.pill, color: C.onPill }}
    >
      <IconChevronLeft size={20} />
    </button>
  );
}

/**
 * A sticker: a tilted pill slapped onto the page. `dots` fills it with the dot
 * texture, which the system allows once per page, inside one small element.
 */
export function Sticker({
  children,
  tilt = -6,
  tone = "cream",
  dots = false,
  className = "",
  style,
}: {
  children: React.ReactNode;
  tilt?: number;
  tone?: "cream" | "maroon" | "dark";
  dots?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const bg = tone === "cream" ? C.surface : tone === "maroon" ? C.pill : C.portal;
  const fg = tone === "cream" ? C.onAccent : C.onPill;
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-4 py-2 text-[15px] font-semibold leading-none ${className}`}
      style={{
        background: bg,
        color: fg,
        rotate: `${tilt}deg`,
        fontFamily: SANS,
        ...(dots
          ? {
              backgroundImage: `radial-gradient(${tone === "cream" ? "rgba(122,26,20,0.22)" : "rgba(251,217,203,0.22)"} 1.2px, transparent 1.6px)`,
              backgroundSize: "7px 7px",
            }
          : null),
        ...style,
      }}
    >
      {children}
    </span>
  );
}

/**
 * A word fitted to the width of its box, measured rather than guessed: the
 * condensed face can arrive late, and a clamp cannot know how wide the word
 * will set. Height caps it too, so a short wide window does not get a word
 * taller than the room. Re-fits on resize and once the font has landed.
 */
export function useFitWord(maxHeightRatio = 0.6) {
  const box = useRef<HTMLDivElement>(null);
  const word = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const b = box.current;
    const w = word.current;
    if (!b || !w) return;
    const fit = () => {
      w.style.fontSize = "100px";
      const natural = w.getBoundingClientRect().width;
      if (!natural) return;
      const byWidth = (b.clientWidth / natural) * 100;
      const byHeight = (window.innerHeight * maxHeightRatio) / 0.72;
      w.style.fontSize = `${Math.floor(Math.min(byWidth, byHeight))}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    document.fonts?.ready.then(fit).catch(() => {});
    return () => ro.disconnect();
  }, [maxHeightRatio]);
  return { box, word };
}

/* ------------------------------------------------------------- the character */

export type Mood = "happy" | "worried" | "wink";

/**
 * SKIPP, the front door's character. Drawn for this project only, and only
 * from what Style 2 allows a character to be made of: circles, pills and
 * rounded rectangles, in `char-ink`, `char-skin` and one colour from the mood
 * (the cream, which is the tassel).
 *
 * A student in a mortarboard, who peeks over the giant wordmark with both
 * hands on the letters. It blinks on its own clock, and its eyes follow the
 * pointer (a finger on a phone) with a lag. Reduced motion keeps the face and
 * drops both.
 *
 * Each moving part is its own element: the eyes group moves (follow), each eye
 * scales (blink), the tassel swings. Two systems never write one transform.
 */
export function Skipp({
  mood = "happy",
  className = "",
  style,
  follow = true,
}: {
  mood?: Mood;
  className?: string;
  style?: React.CSSProperties;
  follow?: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = ref.current;
    if (!svg || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      const eyes = svg.querySelectorAll<SVGElement>("[data-eye]");
      const look = svg.querySelector<SVGGElement>("[data-look]");
      const tassel = svg.querySelector<SVGGElement>("[data-tassel]");

      // The blink: a timeline that repeats with a random gap, so ctx.revert()
      // kills it with the rest. A recursive delayedCall would outlive it.
      const blink = gsap.timeline({ repeat: -1, repeatRefresh: true, repeatDelay: 2.4, delay: 1.2 });
      blink
        .to(eyes, { scaleY: 0.1, duration: 0.07, ease: "power2.in", transformOrigin: "50% 50%" })
        .to(eyes, { scaleY: 1, duration: 0.16, ease: SPRING });

      if (tassel) {
        gsap.fromTo(
          tassel,
          { rotation: -9 },
          { rotation: 9, duration: 1.7, ease: "sine.inOut", yoyo: true, repeat: -1, svgOrigin: "141.5 43.5" },
        );
      }

      if (!follow || !look) return;
      // THE GAZE, in three layers so it reads at a glance: the eyes travel
      // furthest (a fifth of the face across), the mouth and cheeks follow at
      // about half that, and the whole head tilts towards the pointer. Moving
      // every feature by the same few units, as it first did, read as nothing.
      const mouthG = svg.querySelector<SVGGElement>("[data-mouth]");
      const ease = { duration: 0.45, ease: "power3.out" };
      const ex = gsap.quickTo(look, "x", ease);
      const ey = gsap.quickTo(look, "y", ease);
      const mx = mouthG ? gsap.quickTo(mouthG, "x", { duration: 0.6, ease: "power3.out" }) : null;
      const my = mouthG ? gsap.quickTo(mouthG, "y", { duration: 0.6, ease: "power3.out" }) : null;
      gsap.set(svg, { transformOrigin: "50% 92%" });
      const tilt = gsap.quickTo(svg, "rotation", { duration: 0.8, ease: "power3.out" });
      const onMove = (e: PointerEvent) => {
        const r = svg.getBoundingClientRect();
        if (!r.width) return;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height * 0.6;
        const dx = e.clientX - cx;
        const dy = e.clientY - cy;
        const d = Math.hypot(dx, dy) || 1;
        // Full strength a little way off, so a pointer across the screen and
        // one just beside the face both get a clear answer.
        const k = Math.min(1, d / 180);
        const ux = (dx / d) * k;
        const uy = (dy / d) * k;
        ex(ux * 17);
        ey(uy * 10);
        mx?.(ux * 8);
        my?.(uy * 6);
        tilt(ux * 8);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerdown", onMove);
      return () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerdown", onMove);
      };
    }, svg);
    return () => ctx.revert();
  }, [follow]);

  const mouth =
    mood === "worried" ? (
      <rect x="92" y="148" width="16" height="13" rx="6.5" fill={C.charInk} />
    ) : (
      <g>
        <rect x="80" y="141" width="40" height="22" rx="11" fill={C.charInk} />
        <rect x="80" y="137" width="40" height="13" rx="0" fill={C.skin} />
        <rect x="92" y="155" width="16" height="8" rx="4" fill={C.ground} />
      </g>
    );

  return (
    <svg
      ref={ref}
      viewBox="0 0 200 200"
      aria-hidden
      className={className}
      style={{ overflow: "visible", ...style }}
    >
      {/* head */}
      <circle cx="100" cy="122" r="62" fill={C.skin} />
      {/* hair, under the cap */}
      <rect x="46" y="68" width="108" height="30" rx="15" fill={C.charInk} />
      {/* ears */}
      <circle cx="38" cy="126" r="11" fill={C.skin} />
      <circle cx="162" cy="126" r="11" fill={C.skin} />
      {/* cheeks: the mood colour */}
      <g data-mouth>
        <circle cx="62" cy="140" r="9" fill={C.ground} opacity="0.35" />
        <circle cx="138" cy="140" r="9" fill={C.ground} opacity="0.35" />
        {mouth}
      </g>
      {/* mortarboard: the cap and the board */}
      <rect x="64" y="46" width="72" height="30" rx="9" fill={C.charInk} />
      <rect x="14" y="36" width="172" height="14" rx="7" fill={C.charInk} />
      <circle cx="100" cy="43" r="4.5" fill={C.surface} />
      {/* the tassel, tied at the board's edge, in the mood colour */}
      <rect x="98" y="41" width="46" height="5" rx="2.5" fill={C.surface} />
      <g data-tassel>
        <rect x="139" y="41" width="5" height="40" rx="2.5" fill={C.surface} />
        <rect x="134" y="76" width="15" height="22" rx="7.5" fill={C.surface} />
      </g>
      {/* the eyes: the furthest travelling layer of the gaze */}
      <g data-look>
        {mood === "wink" ? (
          <>
            <rect data-eye x="69" y="114" width="16" height="22" rx="8" fill={C.charInk} />
            <rect x="113" y="122" width="20" height="7" rx="3.5" fill={C.charInk} />
          </>
        ) : (
          <>
            <rect data-eye x="69" y="114" width="16" height="22" rx="8" fill={C.charInk} />
            <rect data-eye x="115" y="114" width="16" height="22" rx="8" fill={C.charInk} />
          </>
        )}
      </g>
    </svg>
  );
}

/**
 * Skipp's hands, on the same 200 unit drawing as the face, so a caller lays
 * both in one box: the face BEHIND the wordmark, the hands IN FRONT of it,
 * gripping the top of the letters. One SVG cannot sit on both sides of a word.
 */
export function SkippHands({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 200 200" aria-hidden className={className} style={{ overflow: "visible", ...style }}>
      <rect x="14" y="170" width="46" height="30" rx="15" fill={C.skin} />
      <rect x="140" y="170" width="46" height="30" rx="15" fill={C.skin} />
      <rect x="22" y="170" width="3" height="14" rx="1.5" fill={C.charInk} opacity="0.25" />
      <rect x="175" y="170" width="3" height="14" rx="1.5" fill={C.charInk} opacity="0.25" />
    </svg>
  );
}

/* ------------------------------------------------------------------ depth */

/**
 * DEPTH. Anything marked `data-depth="<f>"` inside a moving element travels at
 * `f` times that element's speed: 0.5 is far away and lags, 1.3 is close and
 * leads. It works by giving the layer an extra `x` of `(f - 1)` times the
 * parent's, so a chapter sliding 400px carries its giant word only 200px and
 * its stickers 520px. Called on every frame of a move or a drag, and only ever
 * writes the layer's own `x`, which nothing else animates.
 */
export function applyDepth(root: Element | null, x: number) {
  if (!root) return;
  root.querySelectorAll<HTMLElement>("[data-depth]").forEach((el) => {
    const f = Number(el.dataset.depth) || 1;
    gsap.set(el, { x: (f - 1) * x });
  });
}

export type Bit = {
  /** Position, as percentages of the layer. */
  x: number;
  y: number;
  shape: "dot" | "pill" | "ring";
  size: number;
  tone: "cream" | "maroon" | "dark";
  rot?: number;
  /** Hide below `lg`, where a phone has no room for it. */
  wide?: boolean;
};

const BIT_COLOR = { cream: C.surface, maroon: C.pill, dark: C.portal } as const;

/**
 * Confetti: small flat shapes (circles, pills, rings, the only things Style 2
 * builds characters from) scattered on a far layer. Each carries `data-bit` for
 * its entrance and floats on its own clock afterwards. Decoration only.
 */
export function Confetti({ bits, className = "" }: { bits: Bit[]; className?: string }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-0 ${className}`}>
      {bits.map((b, i) => {
        const color = BIT_COLOR[b.tone];
        const w = b.shape === "pill" ? b.size * 2.6 : b.size;
        return (
          <span
            key={i}
            data-bit
            className={`absolute ${b.wide ? "hidden lg:block" : ""}`}
            style={{
              left: `${b.x}%`,
              top: `${b.y}%`,
              width: w,
              height: b.size,
              borderRadius: 999,
              rotate: `${b.rot ?? 0}deg`,
              ...(b.shape === "ring" ? { boxShadow: `inset 0 0 0 3px ${color}` } : { background: color }),
            }}
          />
        );
      })}
    </div>
  );
}

/** Float every `data-bit` (and `data-bob`) gently, each on its own clock. */
export function floatBits(scope: Element, delay = 0) {
  const els = scope.querySelectorAll<HTMLElement>("[data-bit], [data-bob]");
  els.forEach((el, i) => {
    const amp = el.hasAttribute("data-bob") ? 6 : 6 + ((i * 37) % 9);
    gsap.to(el, {
      y: (i % 2 ? -1 : 1) * amp,
      duration: 2.2 + ((i * 53) % 17) / 10,
      ease: "sine.inOut",
      yoyo: true,
      repeat: -1,
      delay: delay + ((i * 29) % 10) / 10,
    });
  });
}

/**
 * A speech bubble: a cream pill with a tail made of two dots, pointing at
 * whoever is talking. Bold's stickers, given a voice.
 */
export function Bubble({
  children,
  tail = "right",
  className = "",
}: {
  children: React.ReactNode;
  tail?: "right" | "left";
  className?: string;
}) {
  // Everything in em, so a caller sizes the whole bubble, tail included, with
  // one font size. 15px is the default.
  const side = tail === "right" ? { right: "1.2em" } : { left: "1.2em" };
  const side2 = tail === "right" ? { right: "0.4em" } : { left: "0.4em" };
  return (
    <span className={`relative inline-block text-[15px] ${className}`} style={{ fontFamily: SANS }}>
      <span
        className="block whitespace-nowrap rounded-full px-[1.07em] py-[0.67em] text-[1em] font-semibold leading-none"
        style={{ background: C.surface, color: C.onAccent }}
      >
        {children}
      </span>
      <span aria-hidden className="absolute -bottom-[0.6em] size-[0.8em] rounded-full" style={{ background: C.surface, ...side }} />
      <span aria-hidden className="absolute -bottom-[1.13em] size-[0.47em] rounded-full" style={{ background: C.surface, ...side2 }} />
    </span>
  );
}

/**
 * A giant word set tone on tone (Bold's `type-giant`), bleeding off the bottom
 * of whatever holds it. Fills a laptop's empty half of a chapter; hidden on a
 * phone, where every pixel already has a job.
 */
export function GiantWord({ word, depth = 0.55, className = "" }: { word: string; depth?: number; className?: string }) {
  return (
    <span
      aria-hidden
      data-depth={depth}
      data-giant
      className={`pointer-events-none absolute hidden select-none whitespace-nowrap font-black uppercase leading-[0.8] lg:block ${className}`}
      style={{ fontFamily: DISPLAY, color: C.giant }}
    >
      {word}
    </span>
  );
}
