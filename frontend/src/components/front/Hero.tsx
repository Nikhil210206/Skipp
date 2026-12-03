"use client";

import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";
import { useLockScroll } from "@/components/ui/Overlay";
import { prefersReducedMotion } from "@/lib/motion";
import { onLaunchLifted } from "@/lib/launch";
import { haptic } from "@/lib/haptics";
import { usePaintChrome } from "./chrome";
import {
  Bubble,
  C,
  Confetti,
  DISPLAY,
  Lines,
  PrimaryPill,
  SANS,
  SETTLE,
  SPRING,
  Skipp,
  SkippHands,
  SolidPill,
  Sticker,
  fadeLift,
  floatBits,
  riseLines,
  useFitWord,
  type Bit,
} from "./kit";

/**
 * THE FRONT DOOR, in Style 2's Bold mood (2026-12-03).
 *
 * A red field. The headline at the top in the condensed face, one line of
 * plain words, one cream action. Across the bottom, SKIPP set enormous and
 * tone on tone, bleeding off the bottom edge, and Skipp, the front door's own
 * character, peeking over it with both hands on the letters, saying something.
 *
 * THREE LAYERS, and they never move together:
 *  - FAR: confetti (dots, pills, rings) scattered over the whole field;
 *  - MID: the copy, the word and Skipp;
 *  - NEAR: the stickers, Skipp's speech bubble and, on a laptop, three cards
 *    showing what the app actually tells you, in the empty top right.
 * They arrive at different speeds, float on their own clocks, drift apart
 * under the pointer on a laptop, and leave at different speeds. That
 * difference in speed is what reads as depth.
 *
 * Skipp's face sits BEHIND the word and its hands IN FRONT of it. The word is
 * fitted to the width by measurement, and Skipp, the bubble and the stickers
 * are sized in `em` of that word, so nothing drifts apart on any screen.
 *
 * Every animated thing owns one job per element: entrance on the outer,
 * floating on the inner (`data-bob`). Reduced motion keeps the composition
 * still and complete.
 */

/**
 * Skipp's box, in the word's own `em`, capped by the window's height so a
 * laptop's huge word does not get a head the size of the screen. The letters'
 * cap line sits 0.04em under the top of the word's line box (measured: Sofia
 * at line-height 0.8), and the box's foot goes a tenth of its own height below
 * that, which puts the hands (the bottom 15% of the drawing) across the tops
 * of the letters.
 */
const FACE_BOX: React.CSSProperties = {
  ["--s" as string]: "min(1.45em, 36vh)",
  width: "var(--s)",
  height: "var(--s)",
  bottom: "calc(100% - 0.04em - 0.1 * var(--s))",
};

/** The far layer. Kept to the margins and the gap above Skipp on a phone. */
const BITS: Bit[] = [
  { x: 84, y: 23, shape: "dot", size: 12, tone: "cream" },
  { x: 1.5, y: 56, shape: "pill", size: 9, tone: "maroon", rot: -24 },
  { x: 88, y: 49, shape: "ring", size: 22, tone: "maroon" },
  { x: 62, y: 46, shape: "dot", size: 8, tone: "dark" },
  { x: 40, y: 64, shape: "ring", size: 16, tone: "cream" },
  { x: 92, y: 64, shape: "pill", size: 8, tone: "cream", rot: 35 },
  { x: 48, y: 16, shape: "pill", size: 10, tone: "maroon", rot: 12, wide: true },
  { x: 58, y: 8, shape: "ring", size: 26, tone: "cream", wide: true },
  { x: 94, y: 30, shape: "dot", size: 14, tone: "dark", wide: true },
  { x: 44, y: 46, shape: "dot", size: 10, tone: "cream", wide: true },
  { x: 72, y: 36, shape: "pill", size: 9, tone: "dark", rot: -30, wide: true },
  { x: 3, y: 80, shape: "dot", size: 11, tone: "maroon", wide: true },
];

/** The laptop's "today" card. Matches the "next class" pill beside it. */
const TODAY = [
  { at: "08:00", name: "Computer Networks" },
  { at: "10:40", name: "Discrete Maths", must: true },
  { at: "12:30", name: "Compiler Design" },
];

export default function Hero({
  onStart,
  onSignIn,
}: {
  onStart: () => void;
  onSignIn: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const ctxRef = useRef<gsap.Context | null>(null);
  const leaving = useRef(false);
  const { box, word } = useFitWord(0.4);

  usePaintChrome(C.ground);
  useLockScroll(true);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || prefersReducedMotion()) return;
    let stopLaunch = () => {};
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ paused: true });
      // FAR pops in first and loose, MID arrives on the settle curve, NEAR is
      // slapped down last on the spring: three speeds, three distances.
      tl.fromTo(
        "[data-bit]",
        { scale: 0, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.7, ease: SPRING, stagger: { each: 0.04, from: "random" } },
        0,
      );
      riseLines(tl, el.querySelectorAll("[data-line]"), 0.05);
      fadeLift(tl, el.querySelectorAll("[data-f]"), 0.25);
      tl.fromTo("[data-word]", { yPercent: 45, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.9, ease: SETTLE }, 0.15)
        .fromTo("[data-peek]", { yPercent: 75 }, { yPercent: 0, duration: 0.8, ease: SPRING }, 0.75)
        .fromTo("[data-hands]", { yPercent: 30, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.45, ease: SPRING }, 1.05)
        .fromTo(
          "[data-sticker]",
          { scale: 1.6, opacity: 0, rotation: -8 },
          { scale: 1, opacity: 1, rotation: 0, duration: 0.55, ease: SPRING, stagger: 0.12 },
          1.2,
        )
        .fromTo(
          "[data-card]",
          { x: 140, y: 50, rotation: 14, opacity: 0 },
          { x: 0, y: 0, rotation: 0, opacity: 1, duration: 0.9, ease: SPRING, stagger: 0.12 },
          0.9,
        )
        .fromTo(
          "[data-bubble]",
          { scale: 0, opacity: 0 },
          { scale: 1, opacity: 1, duration: 0.5, ease: SPRING, transformOrigin: "85% 100%" },
          1.55,
        )
        .call(() => floatBits(el), [], 1.9);
      stopLaunch = onLaunchLifted(() => tl.play());

      // Depth under the pointer, laptop only: each layer drifts by a different
      // amount, the far one the other way.
      if (window.matchMedia("(pointer: fine)").matches) {
        const layer = (sel: string) => ({
          x: gsap.quickTo(sel, "x", { duration: 1, ease: "power3.out" }),
          y: gsap.quickTo(sel, "y", { duration: 1, ease: "power3.out" }),
        });
        const far = layer("[data-par-far]");
        const mid = layer("[data-par-mid]");
        const near = layer("[data-par-near]");
        const move = (e: PointerEvent) => {
          const nx = e.clientX / window.innerWidth - 0.5;
          const ny = e.clientY / window.innerHeight - 0.5;
          far.x(-nx * 18);
          far.y(-ny * 12);
          mid.x(nx * 10);
          mid.y(ny * 4);
          near.x(nx * 30);
          near.y(ny * 18);
        };
        el.addEventListener("pointermove", move);
        return () => el.removeEventListener("pointermove", move);
      }
    }, el);
    ctxRef.current = ctx;
    return () => {
      stopLaunch();
      ctx.revert();
      ctxRef.current = null;
    };
  }, []);

  const leave = (then: () => void) => {
    if (leaving.current) return;
    leaving.current = true;
    haptic("select");
    const ctx = ctxRef.current;
    if (!ctx || prefersReducedMotion()) {
      then();
      return;
    }
    // One exit, with the layers leaving at their own speeds: the near things
    // fly first and furthest, the copy lifts into its masks, Skipp ducks, the
    // word sinks last, and the confetti drifts up and away. The tour arrives
    // on the same red, so the screen never empties to another colour.
    ctx.add(() => {
      gsap.killTweensOf("[data-bit], [data-bob]");
      gsap
        .timeline({ onComplete: then })
        .to("[data-card]", { x: 160, y: -60, rotation: 16, opacity: 0, duration: 0.45, ease: "power3.in", stagger: 0.04 }, 0)
        .to("[data-bubble]", { scale: 0, opacity: 0, duration: 0.25, ease: "power2.in" }, 0)
        .to("[data-sticker]", { scale: 0.6, y: -30, opacity: 0, duration: 0.3, ease: "power2.in", stagger: 0.05 }, 0)
        .to("[data-line]", { yPercent: -105, duration: 0.5, ease: "power3.in", stagger: 0.05 }, 0.02)
        .to("[data-copy] [data-f]", { y: -16, opacity: 0, duration: 0.4, ease: "power3.in", stagger: 0.04 }, 0.04)
        .to("[data-bit]", { y: -90, opacity: 0, duration: 0.55, ease: "power2.in", stagger: { each: 0.015, from: "random" } }, 0.04)
        .to("[data-hands]", { yPercent: 25, opacity: 0, duration: 0.25, ease: "power2.in" }, 0.05)
        .to("[data-peek]", { yPercent: 85, duration: 0.42, ease: "power3.in" }, 0.08)
        .to("[data-word]", { yPercent: 60, duration: 0.55, ease: "power3.in" }, 0.16);
    });
  };

  return (
    <div
      ref={root}
      className="fixed inset-0 z-40 flex flex-col overflow-hidden"
      style={{ background: C.ground, color: C.ink, fontFamily: SANS }}
    >
      {/* FAR */}
      <div data-par-far aria-hidden className="pointer-events-none absolute inset-0 z-0">
        <Confetti bits={BITS} />
      </div>

      <header className="relative z-20 flex shrink-0 items-center justify-between px-6 pt-[max(14px,env(safe-area-inset-top))] lg:px-14 lg:pt-8">
        <span data-f className="text-[30px] font-black uppercase leading-none" style={{ fontFamily: DISPLAY }}>
          skipp
        </span>
        <div data-f>
          <SolidPill label="Sign in" onClick={() => leave(onSignIn)} />
        </div>
      </header>

      <div data-copy className="relative z-20 shrink-0 px-6 pt-6 short:pt-3 lg:px-14 lg:pt-10">
        <h1
          className="font-black uppercase leading-[0.84] [font-size:clamp(3.4rem,16.5vw,7.5rem)] short:[font-size:clamp(3rem,14vw,4rem)] lg:[font-size:clamp(5rem,8vw,8.5rem)]"
          style={{ fontFamily: DISPLAY }}
        >
          <Lines lines={["Know before", "you bunk."]} />
        </h1>
        <p data-f className="mt-4 max-w-[34ch] text-[18px] leading-[1.45] short:mt-3 short:text-[16px] lg:mt-6 lg:text-[21px]">
          Your SRM attendance, marks and timetable, minus the portal.
        </p>
        <div data-f className="mt-5 flex items-center gap-5 short:mt-3 lg:mt-8">
          <PrimaryPill label="Get started" onClick={() => leave(onStart)} className="w-full lg:w-[300px]" />
        </div>
        <p data-f className="mt-3 text-[15px] font-medium short:hidden lg:mt-4">
          Free, and not affiliated with SRM.
        </p>
      </div>

      {/* NEAR, laptop only: what the app actually answers, as cards in the
          empty top right. Decoration, so hidden from screen readers; the same
          facts are the tour's first chapter. */}
      <div data-par-near aria-hidden className="pointer-events-none absolute inset-0 z-30 hidden lg:block">
        <div data-card className="absolute right-[33%] top-[8%]">
          <div data-bob className="rounded-[28px] px-6 py-4" style={{ background: C.surface, color: C.ink, rotate: "-6deg" }}>
            <p className="tnum text-[64px] font-black leading-[0.85]" style={{ fontFamily: DISPLAY }}>
              85.3<span className="text-[0.5em]">%</span>
            </p>
            <p className="mt-1 text-[15px] font-medium">attended, term to date</p>
          </div>
        </div>
        <div data-card className="absolute right-[7%] top-[11%]">
          <div data-bob className="flex items-center gap-4 rounded-[28px] px-6 py-4" style={{ background: C.surface, rotate: "5deg" }}>
            <p className="tnum text-[72px] font-black leading-[0.85]" style={{ fontFamily: DISPLAY, color: C.danger }}>
              8
            </p>
            <p className="text-[15px] font-semibold leading-tight" style={{ color: C.danger }}>
              Must attend
              <span className="block font-medium" style={{ color: C.ink }}>
                Discrete Maths
              </span>
            </p>
          </div>
        </div>
        <div data-card className="absolute right-[6%] top-[27%]">
          <div data-bob className="rounded-full px-5 py-3 text-[16px] font-semibold" style={{ background: C.pill, color: C.onPill, rotate: "-3deg" }}>
            Next class 12:30, TP306
          </div>
        </div>
        {/* The empty bottom left, under the copy: today, as the app lists it.
            Only on a window tall enough that it cannot reach the copy. */}
        <div data-card className="absolute bottom-[8%] left-14 hidden [@media(min-height:800px)]:block">
          <div data-bob className="w-[300px] rounded-[28px] px-6 pb-3 pt-5" style={{ background: C.surface, color: C.ink, rotate: "3deg" }}>
            <p className="text-[15px] font-semibold">Today, day order 3</p>
            <ul className="mt-2">
              {TODAY.map((c) => (
                <li key={c.at} className="flex items-baseline gap-3 py-2.5 text-[15px]" style={{ borderTop: `1px solid ${C.line}` }}>
                  <span className="tnum w-11 shrink-0 font-semibold">{c.at}</span>
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  {c.must && (
                    <span className="shrink-0 font-semibold" style={{ color: C.danger }}>
                      Must go
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* The stage: whatever height is left, with the word sitting on its
          floor and bleeding through it. MID moves as one. */}
      <div className="relative z-10 min-h-0 flex-1">
        <div ref={box} data-par-mid className="absolute inset-x-3 bottom-0 flex justify-center lg:inset-x-14 lg:justify-end">
          <div ref={word} className="relative inline-block translate-y-[16%] leading-none">
            {/* Skipp's face: behind the word. */}
            {/* Clipped along the bottom only, which is what the peek needs: the
                head tilts towards the pointer, and clipping every side would
                shave the ends of the mortarboard. */}
            <div
              aria-hidden
              className="absolute left-1/2 z-0 -translate-x-1/2"
              style={{ ...FACE_BOX, clipPath: "inset(-40% -40% 0 -40%)" }}
            >
              <div data-peek className="h-full w-full">
                <Skipp className="h-full w-full" />
              </div>
            </div>
            <span
              data-word
              className="relative z-10 block font-black uppercase leading-[0.8] tracking-[-0.01em]"
              style={{ fontFamily: DISPLAY, color: C.giant }}
            >
              <span className="sr-only">Skipp</span>
              <span aria-hidden>skipp</span>
            </span>
            {/* Skipp's hands: in front of the word, on the same drawing. */}
            <div data-hands aria-hidden className="absolute left-1/2 z-20 -translate-x-1/2" style={FACE_BOX}>
              <SkippHands className="h-full w-full" />
            </div>

            {/* NEAR: what Skipp says, from the top left of its head, and the
                stickers. Sized in the word's em, so they scale with it. */}
            {/* The bubble's box is Skipp's box, so it is measured in the WORD's
                em: inside the smaller near layer below, FACE_BOX would shrink to
                a tenth of the head and the bubble would land on its mouth. */}
            <div data-par-near aria-hidden className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2" style={FACE_BOX}>
              <span data-bubble className="absolute bottom-[96%] right-[52%] whitespace-nowrap" style={{ fontSize: "max(15px, 0.048em)" }}>
                <span data-bob className="block">
                  <Bubble className="!text-[1em]">psst, 3 bunks left</Bubble>
                </span>
              </span>
            </div>
            <div data-par-near aria-hidden className="pointer-events-none absolute inset-0 z-30" style={{ fontSize: "max(14px, 0.075em)" }}>
              <span data-sticker className="absolute left-0" style={{ bottom: "calc(100% + 0.4em)" }}>
                <Sticker tilt={-9} className="!text-[1em]">
                  75% or bust
                </Sticker>
              </span>
              <span data-sticker className="absolute right-0" style={{ bottom: "calc(100% + 1.1em)" }}>
                <Sticker tilt={7} tone="dark" dots className="!text-[1em]">
                  minus the portal
                </Sticker>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
