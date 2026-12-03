"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import gsap from "gsap";
import { useLockScroll } from "@/components/ui/Overlay";
import {
  CREATOR_ICONS,
  IconLock,
  IconPhone,
  IconPortal,
  IconServer,
} from "@/components/Icons";
import { ProfileFace } from "@/components/ProfileMark";
import { haptic } from "@/lib/haptics";
import { prefersReducedMotion, useGsap } from "@/lib/motion";
import { setTheme, THEMES, useTheme, type Theme } from "@/lib/theme";
import { CREATOR, LINK_NAMES, creatorLinks } from "@/lib/creator";
import { predict } from "@/lib/predictor";
import {
  BackButton,
  C,
  DISPLAY,
  Lines,
  PrimaryPill,
  SANS,
  SETTLE,
  SPRING,
  Bubble,
  Confetti,
  GiantWord,
  Skipp,
  Sticker,
  applyDepth,
  fadeLift,
  floatBits,
  riseLines,
  useLenis,
  type Bit,
} from "./kit";
import { PhoneFrame, Shot } from "./PhoneShot";
import { usePaintChrome } from "./chrome";
import ticketHome from "@/assets/front/ticket-home.webp";
import brutalHome from "@/assets/front/brutal-home.webp";
import terminalHome from "@/assets/front/terminal-home.webp";
import registerHome from "@/assets/front/register-home.webp";
import clayHome from "@/assets/front/clay-home.webp";
import stoneHome from "@/assets/front/stone-home.webp";
import inkHome from "@/assets/front/ink-home.webp";
import zineHome from "@/assets/front/zine-home.webp";
import glassHome from "@/assets/front/glass-home.webp";

/**
 * THE TOUR, in Style 2's Bold mood (2026-12-03).
 *
 * Four chapters, paged with a button (Normal format, chosen with the user):
 * what Skipp is, where your password goes, who made it, and your look. Then
 * the send-off into sign in, which the parent plays (`SendOff`) because it
 * has to outlive this component.
 *
 * The furniture never moves: the back button, the progress pill whose cream
 * indicator springs to the chapter you are on, and the one cream action at the
 * foot. The chapter between them changes by travelling, both mounted for the
 * length of the move, so there is never an empty frame.
 *
 * Every headline is the condensed face, uppercase, in ink on the red. Nothing
 * sits above a headline. Entrances fade and lift 18px on the settle curve, and
 * then each chapter's own object does its one thing. Nothing is hidden in CSS
 * first, so an entrance that never runs leaves a readable page.
 *
 * Reduced motion keeps every change and drops the travel: chapters dissolve.
 */

const TOTAL = 4;

/** How far the far confetti drifts per chapter, against the travel. */
const FAR_STEP = 40;

/** The far layer. Small, and kept to the margins, so it never sits on a word. */
const FAR_BITS: Bit[] = [
  { x: 2, y: 30, shape: "dot", size: 9, tone: "cream" },
  { x: 90, y: 6, shape: "ring", size: 16, tone: "maroon" },
  { x: 80, y: 44, shape: "pill", size: 7, tone: "dark", rot: 28 },
  { x: 3, y: 74, shape: "ring", size: 13, tone: "cream" },
  { x: 86, y: 88, shape: "dot", size: 10, tone: "maroon" },
  { x: 74, y: 3, shape: "dot", size: 7, tone: "dark" },
  { x: 40, y: 4, shape: "pill", size: 8, tone: "cream", rot: -18, wide: true },
  { x: 48, y: 92, shape: "ring", size: 20, tone: "cream", wide: true },
  { x: 58, y: 97, shape: "dot", size: 12, tone: "dark", wide: true },
  { x: 30, y: 18, shape: "dot", size: 8, tone: "maroon", wide: true },
];

type Nav = { arrive: number };

export default function Tour({
  onBack,
  onSkip,
  onDone,
}: {
  /** Back from the first chapter, to wherever the visitor came from. */
  onBack: () => void;
  /** Skip intro: straight to sign in. */
  onSkip: () => void;
  /** "Let's go", with the point the send-off grows from. */
  onDone: (from: { x: number; y: number }) => void;
}) {
  const [c, setC] = useState(0);
  const [prev, setPrev] = useState<{ i: number; dir: number } | null>(null);
  const cur = useRef<HTMLDivElement>(null);
  const old = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const move = useRef<gsap.core.Timeline | null>(null);

  useLockScroll(true);
  usePaintChrome(C.ground);

  const go = useCallback(
    (n: number) => {
      if (n < 0) {
        onBack();
        return;
      }
      const next = Math.min(TOTAL - 1, n);
      if (next === c) return;
      // A tap during a move finishes that move rather than being dropped.
      if (busy.current) move.current?.progress(1);
      busy.current = true;
      haptic("tick");
      setPrev({ i: c, dir: next > c ? 1 : -1 });
      setC(next);
    },
    [c, onBack],
  );

  // The drag handler is bound once, so it reads the live chapter and `go`
  // through refs. Written in an effect, never during render.
  const cRef = useRef(c);
  const goRef = useRef(go);
  useEffect(() => {
    cRef.current = c;
    goRef.current = go;
  }, [c, go]);

  /** How far a drag had already carried the chapter when it was let go. */
  const fromDrag = useRef(0);
  const area = useRef<HTMLDivElement>(null);
  /** The far layer: confetti behind every chapter, drifting the other way. */
  const far = useRef<HTMLDivElement>(null);

  /**
   * THE MOVE BETWEEN CHAPTERS, as one strip: the chapter you leave and the one
   * you arrive at sit side by side and travel together, a screen's width,
   * on one curve, so the eye follows a single surface rather than one thing
   * leaving and another arriving. The one you leave dims as it goes.
   *
   * A drag hands over mid flight: the move starts from wherever the finger let
   * go (the DOM node is the same one, kept by its key, so its inline `x` is
   * still there), and the time left is scaled to the distance left, so a fast
   * flick lands fast and nothing jumps at the hand over.
   */
  useLayoutEffect(() => {
    if (!prev) return;
    const a = cur.current;
    const b = old.current;
    const done = () => {
      busy.current = false;
      setPrev(null);
    };
    if (!a) {
      done();
      return;
    }
    gsap.killTweensOf([a, b]);
    const tl = gsap.timeline({
      onComplete: () => {
        applyDepth(a, 0);
        done();
      },
    });
    move.current = tl;
    const start = fromDrag.current;
    fromDrag.current = 0;
    if (prefersReducedMotion()) {
      if (b) gsap.set(b, { x: 0 });
      tl.fromTo(
        a,
        { opacity: 0 },
        { opacity: 1, duration: 0.34, ease: "power1.out" },
        0,
      );
      if (b) tl.to(b, { opacity: 0, duration: 0.34, ease: "power1.out" }, 0);
    } else {
      const w = a.parentElement?.clientWidth ?? window.innerWidth;
      const gap = 24;
      const span = w + gap;
      const left = 1 - Math.min(1, Math.abs(start) / span);
      const duration = 0.42 + 0.5 * left;
      // Each layer inside a chapter keeps its own distance from the chapter's
      // own travel, every frame, and the far confetti behind the whole tour
      // drifts a little the other way.
      tl.eventCallback("onUpdate", () => {
        applyDepth(a, Number(gsap.getProperty(a, "x")));
        if (b) applyDepth(b, Number(gsap.getProperty(b, "x")));
      });
      if (far.current)
        tl.to(far.current, { x: -c * FAR_STEP, duration: duration + 0.2, ease: SETTLE }, 0);
      if (b)
        tl.fromTo(
          b,
          { x: start, opacity: 1 },
          { x: -prev.dir * span, opacity: 0.35, duration, ease: SETTLE },
          0,
        );
      tl.fromTo(
        a,
        { x: prev.dir * span + start, opacity: 1 },
        { x: 0, duration, ease: SETTLE, clearProps: "transform" },
        0,
      );
    }
    return () => {
      tl.kill();
      if (move.current === tl) move.current = null;
    };
  }, [prev, c]);

  /**
   * DRAG BETWEEN CHAPTERS. The chapter follows the finger (or the mouse) one
   * to one, with a rubber band at either end of the tour. Let go past a fifth
   * of the screen, or with a flick, and it carries on into the next chapter;
   * otherwise it springs back. The axis is locked on the first real movement
   * and the area is `touch-action: pan-y`, so a vertical drag is still the
   * chapter's own scroll and never fights this.
   */
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    type D = {
      id: number;
      x0: number;
      y0: number;
      lock: "x" | "y" | null;
      dx: number;
      lx: number;
      lt: number;
      v: number;
    };
    let d: D | null = null;
    let swallowClick = false;
    const target = () => cur.current;

    const onDown = (e: PointerEvent) => {
      if (busy.current || e.button > 0) return;
      d = {
        id: e.pointerId,
        x0: e.clientX,
        y0: e.clientY,
        lock: null,
        dx: 0,
        lx: e.clientX,
        lt: e.timeStamp,
        v: 0,
      };
    };
    const onMove = (e: PointerEvent) => {
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x0;
      const dy = e.clientY - d.y0;
      if (!d.lock) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        d.lock = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        if (d.lock === "y") {
          d = null;
          return;
        }
        // Capture can refuse a pointer that is already gone; the drag works
        // without it, it only stops the pointer escaping the area.
        try {
          el.setPointerCapture(e.pointerId);
        } catch {}
        const t = target();
        if (t) gsap.killTweensOf(t);
      }
      const atEdge =
        (dx > 0 && cRef.current === 0) ||
        (dx < 0 && cRef.current === TOTAL - 1);
      const x = atEdge ? Math.sign(dx) * Math.pow(Math.abs(dx), 0.72) : dx;
      const dt = Math.max(1, e.timeStamp - d.lt);
      d.v = d.v * 0.7 + ((e.clientX - d.lx) / dt) * 0.3;
      d.lx = e.clientX;
      d.lt = e.timeStamp;
      d.dx = x;
      const t = target();
      if (t) {
        gsap.set(t, { x });
        applyDepth(t, x);
      }
      if (far.current) gsap.set(far.current, { x: -cRef.current * FAR_STEP + x * 0.12 });
    };
    const release = (e: PointerEvent, cancelled: boolean) => {
      if (!d || e.pointerId !== d.id) return;
      const g = d;
      d = null;
      if (g.lock !== "x") return;
      swallowClick = true;
      window.setTimeout(() => (swallowClick = false), 0);
      const w = el.clientWidth;
      const dir = g.dx < 0 ? 1 : -1;
      const next = cRef.current + dir;
      const flick = Math.abs(g.v) > 0.45 && Math.sign(g.v) === -dir;
      const past = Math.abs(g.dx) > w * 0.2;
      const t = target();
      if (!cancelled && (past || flick) && next >= 0 && next < TOTAL) {
        fromDrag.current = g.dx;
        goRef.current(next);
      } else if (t) {
        gsap.to(t, {
          x: 0,
          duration: 0.6,
          ease: SPRING,
          clearProps: "transform",
          onUpdate: () => applyDepth(t, Number(gsap.getProperty(t, "x"))),
          onComplete: () => applyDepth(t, 0),
        });
        if (far.current)
          gsap.to(far.current, { x: -cRef.current * FAR_STEP, duration: 0.6, ease: SPRING });
      }
    };
    const onUp = (e: PointerEvent) => release(e, false);
    const onCancel = (e: PointerEvent) => release(e, true);
    // A drag must not also be a tap on whatever it started over (a look chip).
    const onClick = (e: MouseEvent) => {
      if (swallowClick) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    el.addEventListener("click", onClick, true);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
      el.removeEventListener("click", onClick, true);
    };
  }, []);

  /** The tour's own arrival, once: the header settles down, the action rises. */
  const shell = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = shell.current;
    if (!el || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        "[data-tour-top]",
        { y: -14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.8, ease: SETTLE, stagger: 0.06 },
      );
      gsap.fromTo(
        "[data-tour-act]",
        { y: 40, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.9, ease: SETTLE, delay: 0.25 },
      );
      gsap.fromTo(
        "[data-tour-far] [data-bit]",
        { scale: 0, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.7, ease: SPRING, stagger: { each: 0.05, from: "random" }, delay: 0.1 },
      );
      if (far.current) floatBits(far.current, 1.2);
    }, el);
    return () => ctx.revert();
  }, []);

  // Arrow keys on a laptop. The buttons are the control; this is a shortcut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" && c < TOTAL - 1) go(c + 1);
      if (e.key === "ArrowLeft" && c > 0) go(c - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [c, go]);

  const chapter = (i: number) => {
    const nav: Nav = { arrive: prev ? 0.22 : 0.15 };
    if (i === 0) return <What nav={nav} />;
    if (i === 1) return <Password nav={nav} />;
    if (i === 2) return <Maker nav={nav} />;
    return <Look nav={nav} />;
  };

  const last = c === TOTAL - 1;

  return (
    <div
      ref={shell}
      className="fixed inset-0 z-40 flex flex-col overflow-hidden"
      style={{ background: C.ground, color: C.ink, fontFamily: SANS }}
    >
      <header className="relative z-10 mx-auto flex w-full max-w-[1180px] shrink-0 items-center gap-4 px-6 pt-[max(14px,env(safe-area-inset-top))] lg:px-14 lg:pt-8">
        <div data-tour-top>
          <BackButton
            onClick={() => go(c - 1)}
            label={c === 0 ? "Back to the start" : "Previous chapter"}
          />
        </div>
        <div data-tour-top>
          <Progress at={c} />
        </div>
        <button
          data-tour-top
          type="button"
          onClick={onSkip}
          className="ml-auto min-h-11 shrink-0 px-1 text-[15px] font-medium underline decoration-[1.5px] underline-offset-4"
        >
          Skip intro
        </button>
      </header>

      <div
        ref={area}
        className="relative min-h-0 flex-1 touch-pan-y select-none"
      >
        {/* FAR: wider than the screen on the right, so drifting left by a
            step per chapter never shows an edge. */}
        <div
          ref={far}
          data-tour-far
          aria-hidden
          className="pointer-events-none absolute inset-y-0 -left-10 -right-[180px]"
        >
          <Confetti bits={FAR_BITS} />
        </div>
        {prev && (
          <div
            key={`ch-${prev.i}`}
            ref={old}
            aria-hidden
            inert
            className="pointer-events-none absolute inset-0"
          >
            {chapter(prev.i)}
          </div>
        )}
        <div key={`ch-${c}`} ref={cur} className="absolute inset-0">
          {chapter(c)}
        </div>
      </div>

      <footer
        data-tour-act
        className="relative z-10 mx-auto flex w-full max-w-[1180px] shrink-0 px-6 pb-[max(18px,env(safe-area-inset-bottom))] pt-3 lg:justify-end lg:px-14 lg:pb-10"
      >
        {last ? (
          <PrimaryPill
            label="Let's go, sign in"
            className="w-full lg:w-[320px]"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              haptic("commit");
              onDone({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
            }}
          />
        ) : (
          <PrimaryPill
            label="Next"
            onClick={() => go(c + 1)}
            className="w-full lg:w-[300px]"
          />
        )}
      </footer>
    </div>
  );
}

/**
 * Where you are, as Style 2's nav pill: a solid maroon pill with a cream
 * indicator that springs to the chapter you are on. Chapters behind you are
 * filled in, so it also reads as how far through you are.
 */
function Progress({ at }: { at: number }) {
  const dot = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = dot.current;
    if (!el) return;
    const x = `${at * 100}%`;
    if (first.current || prefersReducedMotion()) {
      gsap.set(el, { x });
      first.current = false;
      return;
    }
    const t = gsap.to(el, { x, duration: 0.5, ease: SPRING });
    return () => {
      t.kill();
    };
  }, [at]);
  return (
    <div
      role="progressbar"
      aria-label="Tour"
      aria-valuemin={1}
      aria-valuemax={TOTAL}
      aria-valuenow={at + 1}
      className="relative flex h-[30px] w-[132px] items-center rounded-full p-[5px] lg:w-[176px]"
      style={{ background: C.pill }}
    >
      <div className="relative grid h-full flex-1 grid-cols-4">
        <span
          ref={dot}
          aria-hidden
          className="absolute inset-y-0 left-0 w-1/4 rounded-full"
          style={{ background: C.accent }}
        />
        {Array.from({ length: TOTAL }, (_, i) => (
          <span key={i} className="relative grid place-items-center">
            <span
              className="size-[6px] rounded-full transition-opacity duration-300"
              style={{
                background: C.onPill,
                opacity: i < at ? 0.9 : i === at ? 0 : 0.3,
              }}
            />
          </span>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- shared */

/**
 * The shared entrance: the headline rises, everything marked `data-f` fades
 * and lifts, then the layers this file adds for depth: the giant word sinks
 * into place behind it all, the pieces marked `data-pop` are slapped down on
 * the spring, and they float from then on, each on its own clock. Then the
 * chapter's own beat.
 *
 * `self` is the chapter's scroller; the giant word lives beside it (it must
 * not be clipped by the scroller during a move), so the layers are looked up
 * from the chapter's root. All of it is made here, inside the context, so it
 * is all reverted when the chapter unmounts, floats included.
 */
function useEntrance(
  arrive: number,
  extra?: (tl: gsap.core.Timeline, self: HTMLElement) => void | (() => void),
) {
  return useGsap(({ self, reduced }) => {
    if (reduced) return;
    const root = self.parentElement ?? self;
    const tl = gsap.timeline({ delay: arrive });
    riseLines(tl, self.querySelectorAll("[data-line]"), 0);
    fadeLift(tl, self.querySelectorAll("[data-f]"), 0.25);
    const giant = root.querySelectorAll("[data-giant]");
    if (giant.length)
      tl.fromTo(giant, { yPercent: 35, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 1.1, ease: SETTLE }, 0);
    const pops = root.querySelectorAll("[data-pop]");
    if (pops.length)
      tl.fromTo(
        pops,
        { scale: 0, opacity: 0, rotation: -14 },
        { scale: 1, opacity: 1, rotation: 0, duration: 0.6, ease: SPRING, stagger: 0.1 },
        0.55,
      );
    floatBits(root, arrive + 1.3);
    return extra?.(tl, self);
  }, []);
}

/**
 * The words half of a chapter: the headline in the condensed face, then one
 * short paragraph that drops on a short phone so the chapter still fits a
 * single screen. Nothing above the headline.
 */
function Head({
  title,
  aside,
  children,
}: {
  title: string[];
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <>
      {/* The headline lags its chapter in a move (depth below 1); `aside` is
          a piece pinned to the headline that runs ahead of it (above 1). */}
      <div className="relative mt-3">
        <h2
          data-depth="0.94"
          className="font-black uppercase leading-[0.84] [font-size:clamp(3rem,15vw,4.4rem)] short:[font-size:clamp(2.6rem,12.5vw,3.4rem)] lg:[font-size:clamp(5rem,7vw,7.5rem)]"
        style={{ fontFamily: DISPLAY }}
      >
          <Lines lines={title} />
        </h2>
        {aside}
      </div>
      <p
        data-f
        className="mt-4 max-w-[34ch] text-[17px] leading-[1.45] short:hidden lg:mt-6 lg:text-[20px]"
      >
        {children}
      </p>
    </>
  );
}

/**
 * A chapter: its words, its object, and on a laptop a giant word behind both.
 *
 * Three depths in a move: the words lag the chapter a little, the object runs
 * a little ahead, and the giant word lags a lot (`applyDepth` in the move).
 * The giant word sits OUTSIDE the scroller, which clips sideways, or it would
 * be cut off at the chapter's edge mid move.
 */
function Body({
  scope,
  head,
  object,
  giant,
}: {
  scope: React.RefObject<HTMLDivElement | null>;
  head: React.ReactNode;
  object: React.ReactNode;
  giant?: string;
}) {
  useLenis(scope);
  const word = useGiantFit(scope, Boolean(giant));
  return (
    <>
      {giant && (
        <div aria-hidden className="pointer-events-none absolute inset-0 mx-auto max-w-[1180px] overflow-visible">
          <div ref={word} className="absolute inset-0">
            <GiantWord word={giant} className="-bottom-[0.4em] left-10" />
          </div>
        </div>
      )}
      <div
        ref={scope}
        className="no-scrollbar absolute inset-0 overflow-y-auto overflow-x-hidden"
      >
        <div className="relative mx-auto flex min-h-full w-full max-w-[1180px] flex-col px-6 lg:grid lg:grid-cols-2 lg:items-center lg:gap-16 lg:px-14">
          <div data-col className="pt-4 short:pt-2 lg:pt-0">{head}</div>
          <div data-depth="1.1" className="my-auto py-6 short:py-3 lg:my-0 lg:py-10">
            <div data-col>{object}</div>
          </div>
        </div>
      </div>
    </>
  );
}

/** The giant word's largest size, and below this it is left out altogether. */
const GIANT_MAX = 256;
const GIANT_MIN = 110;

/**
 * THE GIANT WORD NEVER SITS BEHIND TEXT. A fixed size cannot promise that:
 * how far down a chapter's words end depends on the window, so at some
 * heights the word ran behind the paragraph and the link pills. This sizes it
 * to the room left under whatever it would sit beneath, measured: the word's
 * box is 0.8em tall and hangs 0.4em below the chapter, so its letters start
 * 0.36em above the chapter's foot. With less room than a word worth having,
 * it is left out.
 *
 * Measured from layout boxes (offsets inside the chapter), not from what is
 * on screen, so a move or an entrance mid flight cannot skew it.
 */
function useGiantFit(scope: React.RefObject<HTMLDivElement | null>, on: boolean) {
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sc = scope.current;
    const box = layer.current;
    const el = box?.firstElementChild as HTMLElement | null;
    if (!on || !sc || !box || !el) return;
    // Where an element sits inside the chapter, from layout offsets alone,
    // so the depth transforms of a move in progress cannot skew it.
    const root = sc.parentElement;
    const rel = (node: HTMLElement) => {
      let x = 0;
      let y = 0;
      let n: HTMLElement | null = node;
      while (n && n !== root) {
        x += n.offsetLeft;
        y += n.offsetTop;
        n = n.offsetParent as HTMLElement | null;
      }
      return { x, y };
    };
    const fit = () => {
      el.style.fontSize = `${GIANT_MAX}px`;
      el.style.visibility = "";
      if (getComputedStyle(el).display === "none") return;
      const foot = rel(box).y + box.offsetHeight;
      const wordLeft = rel(el).x;
      const fullWidth = el.offsetWidth;
      const cols = [...sc.querySelectorAll<HTMLElement>("[data-col]")].map((col) => {
        const at = rel(col);
        return { left: at.x, right: at.x + col.offsetWidth, bottom: at.y - sc.scrollTop + col.offsetHeight };
      });
      // The largest size that fits under every column a word OF THAT SIZE
      // reaches: a smaller word is narrower and may clear a column the full
      // size ran into, so each size is judged at its own width.
      const fits = (fs: number) => {
        const right = wordLeft + (fullWidth * fs) / GIANT_MAX;
        const lowest = cols.reduce((m, c) => (c.right < wordLeft || c.left > right ? m : Math.max(m, c.bottom)), 0);
        return (foot - lowest - 28) / 0.36 >= fs;
      };
      let size = 0;
      for (let fs = GIANT_MAX; fs >= GIANT_MIN; fs -= 4) {
        if (fits(fs)) {
          size = fs;
          break;
        }
      }
      if (size < GIANT_MIN) {
        el.style.visibility = "hidden";
        return;
      }
      el.style.fontSize = `${Math.floor(size)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(sc);
    sc.querySelectorAll("[data-col]").forEach((c) => ro.observe(c));
    document.fonts?.ready.then(fit).catch(() => {});
    return () => ro.disconnect();
  }, [scope, on]);
  return layer;
}

/**
 * A piece of the near layer: runs ahead of its chapter in a move (`depth`),
 * is slapped down on the spring when the chapter arrives (`data-pop`), and
 * floats from then on (`data-bob`). Three jobs, three elements.
 */
function Piece({
  depth = 1.35,
  className = "",
  children,
}: {
  depth?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span aria-hidden data-depth={depth} className={`pointer-events-none absolute ${className}`}>
      <span data-pop className="block">
        <span data-bob className="block">
          {children}
        </span>
      </span>
    </span>
  );
}

/** When a chapter's entrance has finished, for loops that start after it. */
function arrivalEnd(arrive: number): number {
  return arrive + 2.1;
}

/* ------------------------------------------------------- 1 · what it is */

/**
 * The portal's own attendance table, as cramped as the real one: nine columns
 * in the order SRM prints them. The courses and staff are invented, but the
 * arithmetic is not: the answers are `predict()` over exactly these rows, so
 * the chapter can never quote a figure the app would disagree with.
 */
const PORTAL_COLS = [
  "Code",
  "Course title",
  "Cat.",
  "Faculty",
  "Slot",
  "Room",
  "Hrs",
  "Abs",
  "Attn %",
];
const PORTAL = [
  {
    code: "21CSC302J",
    title: "Computer Networks",
    cat: "Theory",
    fac: "Dr. R. K.",
    slot: "A",
    room: "TP306",
    hrs: 28,
    abs: 3,
  },
  {
    code: "21CSE742P",
    title: "Database Systems Lab",
    cat: "Practical",
    fac: "Dr. S. M.",
    slot: "P37",
    room: "TP1004",
    hrs: 24,
    abs: 2,
  },
  {
    code: "21MAB302T",
    title: "Discrete Mathematics",
    cat: "Theory",
    fac: "Dr. A. V.",
    slot: "B",
    room: "TP506",
    hrs: 28,
    abs: 9,
  },
  {
    code: "21CSC303J",
    title: "Software Engineering",
    cat: "Theory",
    fac: "Dr. P. N.",
    slot: "C",
    room: "TP307",
    hrs: 24,
    abs: 4,
  },
  {
    code: "21CSE356T",
    title: "Machine Learning",
    cat: "Theory",
    fac: "Dr. K. L.",
    slot: "D",
    room: "TP402",
    hrs: 26,
    abs: 2,
  },
  {
    code: "21LEM302T",
    title: "Critical Thinking",
    cat: "Theory",
    fac: "Dr. M. J.",
    slot: "E",
    room: "TP306",
    hrs: 20,
    abs: 2,
  },
];
const PORTAL_GRID =
  "grid grid-cols-[46px_minmax(0,1fr)_32px_34px_20px_30px_16px_16px_28px] gap-x-1 lg:grid-cols-[60px_minmax(0,1fr)_46px_44px_24px_40px_20px_20px_36px]";

const held = PORTAL.reduce((n, r) => n + r.hrs, 0);
const went = PORTAL.reduce((n, r) => n + r.hrs - r.abs, 0);
const overall = predict(went, held, 75);
const worst = PORTAL.reduce((w, r) =>
  (r.hrs - r.abs) / r.hrs < (w.hrs - w.abs) / w.hrs ? r : w,
);
const worstPct = ((worst.hrs - worst.abs) / worst.hrs) * 100;
const fix = predict(worst.hrs - worst.abs, worst.hrs, 75);

/** Where each struck row lands as it falls out of the window. */
const FALL_TILT = [-13, 9, -6, 12, -9, 7, -4];

function What({ nav }: { nav: Nav }) {
  const scope = useEntrance(nav.arrive, (tl, self) => {
    const portal = self.querySelector("[data-portal]");
    const frame = self.querySelector("[data-frame]");
    const rows = self.querySelectorAll("[data-prow]");
    const strikes = self.querySelectorAll("[data-strike]");
    const answers = self.querySelectorAll("[data-answer]");
    if (!portal || !frame || !rows.length || !strikes.length || !answers.length)
      return;

    // The chapter is RENDERED as its ending, the answers with no portal, so a
    // story that never plays still leaves a readable page. These two sets turn
    // it back to the beginning before the first paint.
    gsap.set(portal, { autoAlpha: 1 });
    gsap.set(answers, { autoAlpha: 0 });

    // The portal loads, a marker goes through every row, the rows drop out of
    // the window, the empty window goes, and the answers are what is left.
    tl.fromTo(
      frame,
      { y: 18, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.8, ease: SETTLE },
      0.2,
    )
      .fromTo(
        rows,
        { opacity: 0 },
        { opacity: 1, duration: 0.25, ease: "power1.out", stagger: 0.05 },
        0.45,
      )
      .fromTo(
        strikes,
        { scaleX: 0 },
        { scaleX: 1, duration: 0.3, ease: "power2.inOut", stagger: 0.08 },
        1.05,
      )
      .to(
        rows,
        {
          y: (i: number) => 80 + ((i * 41) % 70),
          rotation: (i: number) => FALL_TILT[i % FALL_TILT.length],
          opacity: 0,
          duration: 0.65,
          ease: "power2.in",
          stagger: { each: 0.045, from: "random" },
        },
        1.95,
      )
      .to(
        frame,
        { opacity: 0, scale: 0.94, duration: 0.4, ease: "power2.in" },
        2.4,
      )
      .set(portal, { autoAlpha: 0 })
      .fromTo(
        answers,
        { autoAlpha: 0, y: 18 },
        { autoAlpha: 1, y: 0, duration: 0.8, ease: SETTLE, stagger: 0.1 },
        2.55,
      );
  });

  return (
    <Body
      scope={scope}
      giant="Portal"
      head={
        <Head
          title={["The whole portal,", "minus the portal."]}
          aside={
            <Piece className="bottom-[1%] right-0 short:bottom-auto short:left-[44%] short:right-auto short:top-[calc(100%+6px)] short:max-[359px]:hidden lg:right-[4%]">
              <span
                className="grid size-[84px] place-items-center rounded-full text-center text-[14px] font-semibold leading-tight max-[359px]:size-[70px] max-[359px]:text-[12px] short:size-[66px] short:text-[12px] lg:size-[116px] lg:text-[17px]"
                style={{ background: C.surface, color: C.onAccent, rotate: "10deg" }}
              >
                portal,
                <br />
                who?
              </span>
            </Piece>
          }
        >
          Attendance, marks and your timetable, read from SRM and set out so the
          answer is the first thing you see.
        </Head>
      }
      object={
        <div className="mx-auto grid w-full max-w-[24rem] lg:max-w-[31rem]">
          {/* The portal: decoration, hidden at rest (see above), and shown
              only for as long as the story needs it. */}
          <div
            data-portal
            aria-hidden
            className="invisible self-center [grid-area:1/1]"
          >
            <div
              data-frame
              className="rounded-[28px] px-3 pb-3 pt-2.5"
              style={{ background: C.surface, color: C.ink }}
            >
              <div
                data-prow
                className="flex items-center gap-2 rounded-full px-3 py-1.5 text-[10px] lg:text-[11.5px]"
                style={{ background: C.pill, color: C.onPill }}
              >
                <IconLock size={10} />
                <span className="truncate">
                  academia.srmist.edu.in / My_Attendance
                </span>
              </div>
              <div
                data-prow
                className={`${PORTAL_GRID} mt-2.5 px-1 text-[7.5px] font-semibold lg:text-[9px]`}
              >
                {PORTAL_COLS.map((col) => (
                  <span key={col} className="truncate">
                    {col}
                  </span>
                ))}
              </div>
              {PORTAL.map((r, i) => (
                <div
                  key={r.code}
                  data-prow
                  className={`${PORTAL_GRID} tnum relative mt-1 rounded-[6px] px-1 py-[3px] text-[8px] leading-tight lg:text-[9.5px]`}
                  style={{
                    background: i % 2 ? "transparent" : "rgba(122,26,20,0.08)",
                  }}
                >
                  {[
                    r.code,
                    r.title,
                    r.cat,
                    r.fac,
                    r.slot,
                    r.room,
                    r.hrs,
                    r.abs,
                    (((r.hrs - r.abs) / r.hrs) * 100).toFixed(2),
                  ].map((v, k) => (
                    <span key={k} className="truncate">
                      {v}
                    </span>
                  ))}
                  <span
                    data-strike
                    className="absolute inset-x-0 top-[calc(50%-1.5px)] h-[3px] origin-left rounded-full"
                    style={{
                      background: C.giant,
                      rotate: `${FALL_TILT[i] / 10}deg`,
                    }}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="[grid-area:1/1]">
            <Answer
              label="Attended, term to date"
              figure={overall.percentage.toFixed(1)}
              unit="%"
            />
            {/* Trouble sits on the surface, never on the red, and says so in words. */}
            <div
              data-answer
              className="my-2 flex items-end justify-between gap-4 rounded-[28px] px-5 py-4 short:py-3"
              style={{ background: C.surface, color: C.danger }}
            >
              <div className="min-w-0 pb-1">
                <p className="text-[17px] font-semibold leading-tight">
                  Must attend
                </p>
                <p
                  className="mt-1 text-[14px] leading-snug"
                  style={{ color: C.ink }}
                >
                  {worst.title} is at {worstPct.toFixed(1)}%. This many in a row
                  clears 75%.
                </p>
              </div>
              <p
                className="tnum shrink-0 font-black leading-[0.85] [font-size:64px] short:[font-size:52px] lg:[font-size:84px]"
                style={{ fontFamily: DISPLAY }}
              >
                {fix.mustAttend}
              </p>
            </div>
            <Answer
              label="Next class, Critical Thinking in TP306"
              figure="12:30"
            />
            <p data-answer className="pt-3 text-[15px] font-medium">
              Nine columns in, three answers out.
            </p>
          </div>
        </div>
      }
    />
  );
}

function Answer({
  label,
  figure,
  unit,
}: {
  label: string;
  figure: string;
  unit?: string;
}) {
  return (
    <div
      data-answer
      className="flex items-end justify-between gap-4 border-b px-1 py-3 short:py-2"
      style={{ borderColor: C.line }}
    >
      <p className="min-w-0 pb-1.5 text-[15px] font-medium leading-snug">
        {label}
      </p>
      <p
        className="tnum shrink-0 font-black leading-[0.85] [font-size:64px] short:[font-size:52px] lg:[font-size:84px]"
        style={{ fontFamily: DISPLAY }}
      >
        {figure}
        {unit && <span className="text-[0.5em]">{unit}</span>}
      </p>
    </div>
  );
}

/* ---------------------------------------------------- 2 · your password */

const CIPHER = "x7Qe9#vL2kZ";
const SCRAMBLE = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789#$%&*";

function Password({ nav }: { nav: Nav }) {
  const scope = useEntrance(nav.arrive, (tl, self) => {
    const field = self.querySelector<HTMLElement>("[data-cipher]");
    const lock = self.querySelector("[data-lock]");
    const packet = self.querySelector("[data-packet]");
    const rail = self.querySelector<HTMLElement>("[data-rail]");
    const sticker = self.querySelector("[data-sticker]");
    if (sticker) {
      tl.fromTo(
        sticker,
        { scale: 1.5, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.5, ease: SPRING },
        2,
      );
    }
    // The password is encrypted on the phone before it goes anywhere: the dots
    // scramble, then settle into ciphertext, then the lock closes.
    if (field) {
      const dots = field.textContent ?? "";
      const o = { p: 0 };
      tl.to(
        o,
        {
          p: 1,
          duration: 0.9,
          ease: "power1.inOut",
          onUpdate: () => {
            const settled = Math.floor(o.p * CIPHER.length);
            let s = CIPHER.slice(0, settled);
            for (let i = settled; i < CIPHER.length; i++) {
              s += SCRAMBLE[Math.floor(Math.random() * SCRAMBLE.length)];
            }
            field.textContent = s;
          },
        },
        0.95,
      );
      if (lock)
        tl.fromTo(
          lock,
          { scale: 0.4, opacity: 0 },
          { scale: 1, opacity: 1, duration: 0.45, ease: SPRING },
          1.75,
        );
      // The route, on a slow loop: one request, down to the portal and gone.
      if (packet && rail) {
        const run = gsap.timeline({
          repeat: -1,
          repeatDelay: 1.1,
          delay: arrivalEnd(nav.arrive),
        });
        run
          .fromTo(
            packet,
            { y: 0, opacity: 0 },
            { opacity: 1, duration: 0.2 },
            0,
          )
          .to(
            packet,
            { y: rail.offsetHeight - 10, duration: 1.7, ease: "power1.inOut" },
            0,
          )
          .to(packet, { opacity: 0, duration: 0.25 }, 1.55);
      }
      // A revert restores styles, never text, so the dots go back by hand.
      return () => {
        field.textContent = dots;
      };
    }
  });

  const stops = [
    {
      Icon: IconPhone,
      title: "This phone",
      text: "Encrypted with a key that cannot be read back out, not even by Skipp.",
    },
    {
      Icon: IconServer,
      title: "Skipp's server",
      text: "Holds it for one request to sign you in, then forgets it.",
    },
    {
      Icon: IconPortal,
      title: "SRM portal",
      text: "Where you actually sign in. The only place your password is checked.",
    },
  ];

  return (
    <Body
      scope={scope}
      giant="Locked"
      head={
        <Head title={["Your password", "stays yours."]}>
          No accounts and no database. This is exactly where it goes, and how
          long it stays there.
        </Head>
      }
      object={
        <div className="mx-auto w-full max-w-[24rem] lg:max-w-[28rem]">
          <div
            data-f
            className="flex h-14 items-center gap-3 rounded-full pl-5 pr-2 short:h-12"
            style={{ background: C.surface, color: C.ink }}
          >
            <span className="text-[15px] font-semibold">Password</span>
            <span
              data-cipher
              className="tnum min-w-0 flex-1 truncate text-right font-mono text-[15px] tracking-[0.12em]"
            >
              •••••••••••
            </span>
            <span
              data-lock
              className="grid size-10 shrink-0 place-items-center rounded-full"
              style={{ background: C.pill, color: C.onPill }}
            >
              <IconLock size={16} />
            </span>
          </div>
          <ol className="relative mt-5 flex flex-col short:mt-2">
            <span
              data-rail
              aria-hidden
              className="absolute bottom-7 left-[21px] top-7 w-[2px]"
              style={{ background: C.line }}
            >
              <span
                data-packet
                className="absolute -left-[4px] top-0 size-[10px] rounded-full opacity-0"
                style={{ background: C.surface }}
              />
            </span>
            {stops.map(({ Icon, title, text }, i) => (
              <li
                key={title}
                data-f
                className={`relative flex gap-4 py-3 short:py-2 ${i ? "border-t" : ""}`}
                style={{ borderColor: C.line }}
              >
                <span
                  className="grid size-11 shrink-0 place-items-center rounded-full"
                  style={{ background: C.pill, color: C.onPill }}
                >
                  <Icon size={18} />
                </span>
                <span className="min-w-0 pt-0.5">
                  <span className="block text-[17px] font-semibold leading-tight">
                    {title}
                  </span>
                  <span className="mt-1 block text-[14.5px] leading-snug">
                    {text}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex justify-center short:hidden">
            <span data-sticker>
              <Sticker tilt={-4} tone="maroon">
                No account. No database. No logs.
              </Sticker>
            </span>
          </div>
        </div>
      }
    />
  );
}

/* ------------------------------------------------------- 3 · who made it */

/** A barcode that is the same every time: it is a drawing, not a code. */
const BARS = [
  2, 1, 3, 1, 1, 2, 3, 1, 2, 1, 1, 3, 2, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 3, 1, 2,
  1, 3, 2, 1, 2, 3,
];

function Maker({ nav }: { nav: Nav }) {
  const links = creatorLinks();
  const [first, ...rest] = CREATOR.name.split(" ");

  const scope = useEntrance(nav.arrive, (tl, self) => {
    const swing = self.querySelector("[data-swing]");
    if (!swing) return;
    // Dropped in from above on its lanyard, then it swings and settles from
    // the strap, the way a card on a lanyard actually comes to rest.
    tl.fromTo(
      swing,
      { y: -260 },
      { y: 0, duration: 0.7, ease: "power3.out" },
      0.15,
    ).fromTo(
      swing,
      { rotation: -18 },
      { rotation: 0, duration: 1.8, ease: "elastic.out(1, 0.32)" },
      0.3,
    );
    const sway = gsap.to(swing, {
      rotation: 1.4,
      duration: 2.6,
      ease: "sine.inOut",
      yoyo: true,
      repeat: -1,
      delay: arrivalEnd(nav.arrive),
      immediateRender: false,
    });
    return () => {
      sway.kill();
    };
  });

  return (
    <Body
      scope={scope}
      giant="The dev"
      head={
        <Head
          title={["Who made", "this?"]}
          aside={
            // Skipp, beside "THIS?" on a phone. On a laptop it stands on the
            // headline, in the empty top of the column, and points the visitor
            // at the card across the way.
            <Piece
              depth={1.25}
              className="-bottom-[6%] right-[2%] w-[104px] max-[359px]:w-[84px] lg:bottom-full lg:left-0 lg:right-auto lg:mb-2 lg:w-[clamp(110px,21vh,170px)]"
            >
              <span className="block rotate-[8deg] lg:-rotate-[5deg]">
                <Skipp className="h-auto w-full" />
              </span>
              <span className="absolute bottom-[64%] left-[86%] hidden lg:block">
                <Bubble tail="left">not me. him, over there</Bubble>
              </span>
            </Piece>
          }
        >
          One student, not a company. Worth knowing before you hand anything
          your password.
        </Head>
      }
      object={
        <div className="relative mx-auto flex w-full max-w-[21rem] flex-col items-center lg:max-w-[23rem]">
          <Piece className="left-0 top-1 z-10 short:hidden lg:-left-6">
            <Sticker tilt={-8}>built in class</Sticker>
          </Piece>
          <div
            data-swing
            className="flex w-full flex-col items-center"
            style={{ transformOrigin: "50% 0%" }}
          >
            <div
              aria-hidden
              className="relative -mt-6 flex h-[78px] w-[30px] justify-center overflow-hidden short:h-[40px]"
              style={{
                background: C.pill,
                maskImage: "linear-gradient(to bottom, transparent, black 45%)",
                WebkitMaskImage:
                  "linear-gradient(to bottom, transparent, black 45%)",
              }}
            >
              <span
                className="whitespace-nowrap text-[13px] font-black uppercase tracking-[0.18em] [writing-mode:vertical-rl]"
                style={{ color: C.onPill, fontFamily: DISPLAY }}
              >
                skipp skipp skipp skipp
              </span>
            </div>
            <div
              aria-hidden
              className="h-[14px] w-[44px] rounded-full"
              style={{ background: C.charInk }}
            />
            <div
              className="relative mt-1.5 w-full overflow-hidden rounded-[28px] px-5 pb-5 pt-6 short:pb-4 short:pt-5"
              style={{ background: C.surface, color: C.ink }}
            >
              <span
                aria-hidden
                className="absolute left-1/2 top-2.5 h-[7px] w-[44px] -translate-x-1/2 rounded-full"
                style={{ background: C.ground }}
              />
              <div className="flex items-center justify-between">
                <span
                  className="text-[28px] font-black uppercase leading-none"
                  style={{ fontFamily: DISPLAY, color: C.giant }}
                >
                  skipp
                </span>
                <span
                  className="rounded-full px-3 py-1 text-[13px] font-semibold"
                  style={{ background: C.pill, color: C.onPill }}
                >
                  The dev
                </span>
              </div>
              <div className="mt-4 flex gap-4">
                <span
                  className="grid size-[84px] shrink-0 place-items-center rounded-[22px]"
                  style={{ background: C.ground }}
                >
                  <ProfileFace
                    seed={CREATOR.name}
                    size={66}
                    tile="bg-[#7A1A14] text-[#FBD9CB]"
                    cut="#7A1A14"
                  />
                </span>
                <div className="min-w-0">
                  <p
                    className="text-[34px] font-black uppercase leading-[0.85]"
                    style={{ fontFamily: DISPLAY }}
                  >
                    {first}
                  </p>
                  <p
                    className="text-[22px] font-black uppercase leading-[0.95]"
                    style={{ fontFamily: DISPLAY }}
                  >
                    {rest.join(" ")}
                  </p>
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-[13px] leading-[1.45]">
                    <dt className="font-semibold">Dept</dt>
                    <dd>CSE</dd>
                    <dt className="font-semibold">Campus</dt>
                    <dd>SRM</dd>
                    <dt className="font-semibold">Role</dt>
                    <dd>Built Skipp</dd>
                  </dl>
                </div>
              </div>
              <div
                aria-hidden
                className="mt-4 flex h-[30px] items-stretch gap-[2px] short:mt-3"
              >
                {BARS.map((w, i) => (
                  <span
                    key={i}
                    style={{
                      width: w,
                      background: i % 3 === 2 ? "transparent" : C.ink,
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
          {links.length > 0 && (
            <div
              data-f
              className="mt-5 grid w-full gap-2 short:mt-3"
              style={{
                gridTemplateColumns: `repeat(${links.length}, minmax(0, 1fr))`,
              }}
            >
              {links.map((l) => {
                const Icon = CREATOR_ICONS[l.kind];
                return (
                  <a
                    key={l.kind}
                    href={l.url}
                    target="_blank"
                    // `noreferrer` is deliberately absent: LinkedIn answers
                    // referrer-less traffic with a sign-up wall.
                    rel="noopener"
                    className="flex h-12 min-w-0 items-center justify-center gap-2 rounded-full px-2 text-[14px] font-medium transition-transform duration-[350ms] active:scale-[0.96]"
                    style={{ background: C.pill, color: C.onPill }}
                  >
                    <Icon size={16} />
                    <span className="truncate">{LINK_NAMES[l.kind]}</span>
                  </a>
                );
              })}
            </div>
          )}
        </div>
      }
    />
  );
}

/* --------------------------------------------------------- 4 · your look */

/** In the order they are offered everywhere, then the default. */
const LOOKS = [
  { id: "glass", src: glassHome, screen: "#e6e9e6" },
  { id: "zine", src: zineHome, screen: "#eed7dc" },
  { id: "ticket", src: ticketHome, screen: "#f6f3ec" },
  { id: "brutal", src: brutalHome, screen: "#fdf6e3" },
  { id: "terminal", src: terminalHome, screen: "#040705" },
  { id: "register", src: registerHome, screen: "#eefafc" },
  { id: "clay", src: clayHome, screen: "#eceefa" },
  { id: "stone", src: stoneHome, screen: "#32322e" },
  { id: "ink", src: inkHome, screen: "#000000" },
] as const satisfies readonly { id: Theme; src: unknown; screen: string }[];

/** Three looks' accents, for the paint beside the headline. */
const DABS = ["#ff7a3d", "#26246f", "#fbd9cb"];

const MORE = THEMES.filter((t) => !t.structural && t.id !== "ink").length;
const FULL = THEMES.filter((t) => t.structural).length;
const WORDS = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
];

function Look({ nav }: { nav: Nav }) {
  const theme = useTheme();
  const shown = LOOKS.find((l) => l.id === theme) ?? LOOKS[LOOKS.length - 1];

  // Trying a look on gives the phone a small squeeze and spring, on its own
  // inner layer so it never fights the entrance that owns `data-phone`.
  const pop = useRef<HTMLDivElement>(null);
  const firstLook = useRef(true);
  useLayoutEffect(() => {
    const el = pop.current;
    if (firstLook.current) {
      firstLook.current = false;
      return;
    }
    if (!el || prefersReducedMotion()) return;
    const t = gsap.fromTo(
      el,
      { scale: 0.93, rotation: -2 },
      { scale: 1, rotation: 0, duration: 0.6, ease: SPRING },
    );
    return () => {
      t.kill();
    };
  }, [shown.id]);

  const scope = useEntrance(nav.arrive, (tl, self) => {
    const phone = self.querySelector("[data-phone]");
    if (phone) {
      tl.fromTo(
        phone,
        { y: 60, rotation: 5, opacity: 0 },
        { y: 0, rotation: 0, opacity: 1, duration: 0.9, ease: SPRING },
        0.2,
      );
    }
    const chips = self.querySelectorAll("[data-chip-look]");
    if (chips.length) {
      tl.fromTo(
        chips,
        { opacity: 0, y: 18 },
        { opacity: 1, y: 0, duration: 0.8, ease: SETTLE, stagger: 0.05 },
        0.35,
      );
    }
  });

  return (
    <Body
      scope={scope}
      head={
        <Head
          title={["Now make it", "yours."]}
          aside={
            // Paint, in three of the looks' own colours, beside "YOURS.".
            <Piece depth={1.3} className="bottom-[8%] right-[4%] lg:right-[10%]">
              <span className="flex -space-x-3 lg:-space-x-4">
                {DABS.map((c, i) => (
                  <span
                    key={i}
                    className="block size-[30px] rounded-full lg:size-[46px]"
                    style={{ background: c, boxShadow: `0 0 0 3px ${C.ground}`, translate: `0 ${i % 2 ? -6 : 4}px` }}
                  />
                ))}
              </span>
            </Piece>
          }
        >
          {WORDS[FULL] ?? FULL} looks rebuild the whole app, and {MORE} more
          colours wait in Profile. Tap one to try it on.
        </Head>
      }
      object={
        // Nine choices. On a phone they sit two to a row (Ink spans both), or
        // they run past the screen with every chip already at the 44px floor.
        <div className="relative mx-auto flex w-full max-w-[24rem] items-center gap-3 short:-my-1.5 lg:max-w-[30rem] lg:gap-8">
          {/* Inside the object's own padding (24px, 40px on a laptop): any
              higher and the scroller's top edge cuts it off on a short window. */}
          <Piece className="-top-5 right-1 z-10 short:hidden lg:-top-8">
            <Sticker tilt={6} tone="maroon">go on, pick one</Sticker>
          </Piece>
          <div
            data-phone
            className="w-[40%] max-w-[176px] shrink-0 lg:w-[46%] lg:max-w-[230px]"
          >
            <div ref={pop}>
              <PhoneFrame screen={shown.screen}>
                {LOOKS.map((l) => {
                  const name = THEMES.find((t) => t.id === l.id)?.name ?? l.id;
                  return (
                    <Shot
                      key={l.id}
                      src={l.src}
                      alt={`Skipp in the ${name} look`}
                      className="transition-opacity duration-500"
                      style={{ opacity: l.id === shown.id ? 1 : 0 }}
                    />
                  );
                })}
              </PhoneFrame>
            </div>
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5 lg:flex lg:flex-col">
            {LOOKS.map((l) => {
              const info = THEMES.find((t) => t.id === l.id);
              const on = l.id === shown.id;
              return (
                <button
                  key={l.id}
                  type="button"
                  data-chip-look
                  aria-pressed={on}
                  onClick={() => {
                    haptic("select");
                    setTheme(l.id);
                  }}
                  className="flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-full px-2 text-center transition-[background-color,color] duration-300 last:col-span-2 max-[359px]:px-1 lg:justify-between lg:px-4 lg:text-left"
                  style={
                    on
                      ? { background: C.accent, color: C.onAccent }
                      : { background: C.pill, color: C.onPill }
                  }
                >
                  <span className="min-w-0 truncate text-[14.5px] font-medium max-[359px]:text-[13px]">
                    {info?.name}
                    {l.id === "ink" && (
                      <span style={{ opacity: 0.7 }}> (default)</span>
                    )}
                  </span>
                  <span className="hidden shrink-0 gap-1 lg:flex" aria-hidden>
                    {info?.swatch.map((sw, k) => (
                      <span
                        key={k}
                        className="size-2.5 rounded-full"
                        style={{
                          background: sw,
                          boxShadow: `0 0 0 1px ${on ? "rgba(122,26,20,0.35)" : "rgba(251,217,203,0.3)"}`,
                        }}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      }
    />
  );
}
