"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import gsap from "gsap";
import { prefersReducedMotion } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { IconArrowUp } from "./Icons";

/**
 * THE END OF A PAGE, in every look: a footer made to bounce.
 *
 * A line in Skipp's voice, a "Top" pill, and the wordmark set enormous,
 * bleeding off the foot of the page behind the tab bar. Each look draws the
 * word its own way in globals.css (`[data-end-word]`): tone on tone in Ink and
 * the skins, frosted under the bar in Glass, outlined on a hard slab in
 * Brutal, puffed in Clay, a phosphor prompt in Terminal, one colour a letter
 * in Stone, a row of register cells in Register, a stub off a perforation in
 * Ticket, stamped crooked in Zine.
 *
 * It is alive in three ways, each on its own element so nothing has two
 * owners:
 *   - arriving at the end drops the letters in with a spring, one after
 *     another (the outer span, `y`);
 *   - pulling past the end on a phone stretches them up off the page like
 *     the rubber band is pulling on them, each a little differently, and lets
 *     go with a wobble (the middle span, `scaleY`);
 *   - a tap on a letter makes it hop (the inner span, `y`).
 *
 * Reduced motion: the word simply sits there.
 */

const LINES: Record<string, string> = {
  "/dashboard": "That's your day. Go touch some grass.",
  "/attendance": "That's every subject. Stay above the line.",
  "/marks": "That's every mark. Study a little, maybe.",
  "/timetable": "That's the whole day. Class awaits.",
  "/calendar": "That's the term. Breaks are closer than they look.",
  "/profile": "That's you. Looking good.",
};

const WORD = ["s", "k", "i", "p", "p"];
// How far each letter is pulled, relative to the pull: uneven on purpose, so
// a stretch reads as rubber rather than as the word being scaled.
const GIVE = [0.75, 1.05, 0.6, 1.2, 0.9];

/*
 * WHO DRAWS THE END. A screen with a pinned action draws its own end cap,
 * BEFORE the action, because a sticky action only stays pinned at the end of a
 * page if nothing comes after it in the flow: with the word after it, the
 * action rose with the page as the word scrolled in. The shell draws the end
 * cap only on screens with no action, and learns which those are here.
 */
let claims = 0;
const listeners = new Set<() => void>();
const announce = () => listeners.forEach((f) => f());

/** Called by a screen that draws its own end cap. */
export function useClaimEndCap(): void {
  useEffect(() => {
    claims += 1;
    announce();
    return () => {
      claims -= 1;
      announce();
    };
  }, []);
}

/** True while some screen is drawing its own end cap. */
export function useEndCapClaimed(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => claims > 0,
    () => false,
  );
}

export default function EndCap({ pathname, inline = false }: { pathname: string; inline?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const line = LINES[pathname] ?? "You reached the end.";

  useEffect(() => {
    const el = root.current;
    if (!el || prefersReducedMotion()) return;
    const drops = Array.from(el.querySelectorAll<HTMLElement>("[data-end-drop]"));
    const stretches = Array.from(el.querySelectorAll<HTMLElement>("[data-end-stretch]"));
    const hops = Array.from(el.querySelectorAll<HTMLElement>("[data-end-hop]"));
    const copy = el.querySelector<HTMLElement>("[data-end-copy]");

    const ctx = gsap.context(() => {
      gsap.set(stretches, { transformOrigin: "50% 100%" });
      gsap.set(drops, { yPercent: 70, opacity: 0 });
      if (copy) gsap.set(copy, { y: 18, opacity: 0 });
    }, el);

    // Arriving: the letters land with a spring. Plays every time the end
    // comes back into view, which is the point of a reward for getting there.
    let arrived = false;
    const arrive = () => {
      if (arrived) return;
      arrived = true;
      haptic("tick");
      ctx.add(() => {
        if (copy) gsap.to(copy, { y: 0, opacity: 1, duration: 0.8, ease: "power3.out", overwrite: true });
        gsap.to(drops, {
          yPercent: 0,
          opacity: 1,
          duration: 1.1,
          ease: "elastic.out(1, 0.42)",
          stagger: 0.07,
          overwrite: true,
        });
      });
    };
    const leave = () => {
      if (!arrived) return;
      arrived = false;
      ctx.add(() => {
        if (copy) gsap.set(copy, { y: 18, opacity: 0 });
        gsap.set(drops, { yPercent: 70, opacity: 0, overwrite: true });
      });
    };
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting && e.intersectionRatio > 0.3) arrive();
        else if (!e.isIntersecting) leave();
      },
      { threshold: [0, 0.3, 0.6] },
    );
    io.observe(el);

    // Pulling past the end. Measured from where the finger was when the page
    // hit bottom, so the stretch starts at zero rather than jumping.
    let from: number | null = null;
    let frame = 0;
    let pull = 0;
    const atEnd = () =>
      window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    const paint = () => {
      frame = 0;
      const p = Math.min(1, pull / 260);
      stretches.forEach((s, i) => {
        gsap.set(s, { scaleY: 1 + p * 0.42 * GIVE[i], scaleX: 1 - p * 0.06 * GIVE[i] });
      });
    };
    const onStart = (e: TouchEvent) => {
      from = atEnd() ? e.touches[0].clientY : null;
      pull = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      if (from === null) {
        if (atEnd()) from = y;
        return;
      }
      pull = Math.max(0, from - y);
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onEnd = () => {
      if (from !== null && pull > 24) {
        haptic("select");
        gsap.to(stretches, {
          scaleY: 1,
          scaleX: 1,
          duration: 1.2,
          ease: "elastic.out(1.1, 0.3)",
          stagger: 0.04,
          overwrite: true,
        });
        // And the word answers with a little hop, as if let go of.
        gsap.fromTo(
          hops,
          { y: 0 },
          { y: -14, duration: 0.22, ease: "power2.out", yoyo: true, repeat: 1, stagger: 0.05, overwrite: true },
        );
      } else if (from !== null) {
        gsap.to(stretches, { scaleY: 1, scaleX: 1, duration: 0.3, ease: "power2.out", overwrite: true });
      }
      from = null;
      pull = 0;
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    window.addEventListener("touchcancel", onEnd, { passive: true });

    // On a laptop there is no rubber band, so scrolling on past the end gives
    // the word a squash instead, at most once every so often.
    let lastWheel = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY <= 0 || !atEnd()) return;
      const now = performance.now();
      if (now - lastWheel < 900) return;
      lastWheel = now;
      gsap.fromTo(
        stretches,
        { scaleY: 1.22, scaleX: 0.96 },
        { scaleY: 1, scaleX: 1, duration: 1, ease: "elastic.out(1.1, 0.3)", stagger: 0.04, overwrite: true },
      );
    };
    window.addEventListener("wheel", onWheel, { passive: true });

    // A tap on a letter makes it hop.
    const onTap = (e: Event) => {
      const hop = (e.target as HTMLElement).closest<HTMLElement>("[data-end-hop]");
      if (!hop) return;
      haptic("tick");
      gsap.fromTo(
        hop,
        { y: 0, rotation: 0 },
        { y: -42, rotation: gsap.utils.random(-14, 14), duration: 0.28, ease: "power2.out", yoyo: true, repeat: 1, overwrite: true },
      );
    };
    el.addEventListener("pointerdown", onTap);

    return () => {
      io.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
      window.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onTap);
      gsap.killTweensOf([...stretches, ...hops, ...drops]);
      ctx.revert();
    };
  }, []);

  return (
    <div
      ref={root}
      data-endcap
      data-end-tuck={inline ? undefined : ""}
      // Eats the air at main's foot (not the bar's room), and a little more,
      // so the word stands just above the floating bar and its feet run on
      // behind the frosted pill, where the glass shows them blurred.
      // `inline`: drawn by a screen just above its pinned action, which owns
      // the foot of the page, so the word stops short of it and stands clear
      // above the pill rather than hiding behind it.
      className={`relative mt-16 ${inline ? "mb-[52px]" : "-mb-[calc(2.5rem+14px)] lg:-mb-10"}`}
    >
      <div data-end-copy className="flex items-center justify-between gap-4">
        <p className="min-w-0 text-[1.0625rem] leading-snug text-text-2">{line}</p>
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" })}
          data-glass-pill
          data-btn
          data-variant="secondary"
          className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-control border border-line bg-ink-1 px-4 text-[0.9375rem] font-medium text-text-1 hover:bg-ink-2"
        >
          <IconArrowUp size={16} />
          Top
        </button>
      </div>
      {/* The word. Sized by the width it lives in, clipped at its foot. */}
      <div aria-hidden data-end-stub className="mt-6 overflow-hidden [container-type:inline-size]">
        <div data-end-word className="flex select-none justify-center">
          {WORD.map((ch, i) => (
            <span key={i} data-end-drop className="inline-block">
              <span data-end-stretch className="inline-block">
                <span data-end-hop className="inline-block cursor-pointer">
                  {ch}
                </span>
              </span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
