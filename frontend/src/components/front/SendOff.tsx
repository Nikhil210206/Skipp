"use client";

import { useLayoutEffect, useRef } from "react";
import gsap from "gsap";
import { prefersReducedMotion } from "@/lib/motion";
import { C, DISPLAY, PORTAL, SPRING, Skipp } from "./kit";

/**
 * THE SEND-OFF: the tour's last button opens onto sign in.
 *
 * Style 2's portal, played on a click: the `portal` field grows out of the
 * button on the portal curve until it is the whole screen, Skipp pops up with a
 * wink over "LET'S GO.", and then the field lifts away like a curtain with the
 * sign in already standing behind it.
 *
 * It lives in the PAGE, not the tour, because it has to outlive the tour: the
 * moment the field covers the screen (`onCovered`) the page swaps the tour for
 * the sign in underneath, and the field then has to keep going.
 *
 * Reduced motion keeps the moment and loses the movement: the field fades up,
 * holds, and fades away. It never cuts.
 */
export default function SendOff({
  from,
  onCovered,
  onFinished,
}: {
  from: { x: number; y: number };
  onCovered: () => void;
  onFinished: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  // Held in refs so a parent re-render cannot restart the timeline.
  const covered = useRef(onCovered);
  const finished = useRef(onFinished);
  useLayoutEffect(() => {
    covered.current = onCovered;
    finished.current = onFinished;
  });

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const field = el.querySelector("[data-so-field]");
    const face = el.querySelector("[data-so-face]");
    const word = el.querySelector("[data-so-word]");
    if (!field || !face || !word) return;

    const tl = gsap.timeline();
    if (prefersReducedMotion()) {
      tl.fromTo(field, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power1.out" })
        .call(() => covered.current())
        .to({}, { duration: 0.8 })
        .to(field, { opacity: 0, duration: 0.4, ease: "power1.in" })
        .call(() => finished.current());
    } else {
      const { x, y } = from;
      const r =
        Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 24;
      tl.fromTo(
        field,
        { clipPath: `circle(0px at ${x}px ${y}px)` },
        { clipPath: `circle(${r}px at ${x}px ${y}px)`, duration: 0.9, ease: PORTAL },
      )
        .call(() => covered.current())
        .fromTo(face, { yPercent: 40, scale: 0.6, opacity: 0 }, { yPercent: 0, scale: 1, opacity: 1, duration: 0.55, ease: SPRING }, "-=0.2")
        .fromTo(word, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.5, ease: SPRING }, "-=0.35")
        .to({}, { duration: 0.45 })
        .to(field, { yPercent: -100, duration: 0.9, ease: PORTAL })
        .call(() => finished.current());
    }
    return () => {
      tl.kill();
    };
    // The send-off plays once, from where it was pressed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={root} aria-hidden className="pointer-events-none fixed inset-0 z-[70]">
      <div
        data-so-field
        className="absolute inset-0 flex flex-col items-center justify-center"
        style={{ background: C.portal, color: C.onPortal }}
      >
        <div data-so-face className="w-[150px] lg:w-[220px]">
          <Skipp mood="wink" follow={false} className="h-auto w-full" />
        </div>
        <p data-so-word className="mt-4 font-black uppercase leading-[0.85] [font-size:clamp(5rem,26vw,11rem)]" style={{ fontFamily: DISPLAY }}>
          Let&rsquo;s go.
        </p>
      </div>
    </div>
  );
}
