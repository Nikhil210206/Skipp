"use client";

import Link from "next/link";
import { useRef } from "react";
import { greeting, useHomeData } from "@/lib/home";
import { countTo, useGsap } from "@/lib/motion";
import { predict } from "@/lib/predictor";
import GlassLens, { glowBackground, type Glow } from "./GlassLens";
import { MustChip, PillMeter, splitPct, subjectFor, verdictFor } from "./GlassParts";
import { THRESHOLD, lookEntrance, splitLeft, useMinutesLeft } from "./shared";

/**
 * HOME, in Glass (Nikhil's Style 2, Calm by day and Night by night).
 *
 * One focal thing: an orb of warm light holding the term's figure, with a real
 * piece of glass drifting across it and bending the number. Under it, the next
 * class as the one card on the screen, counting down live; then the rest of
 * the day as plain rows on hairlines.
 *
 * The figure is the whole term, never "this week": the portal reports totals,
 * so a weekly count or a trend line would have to be invented.
 */

// The orb's light, painted identically by CSS and by the glass's texture.
const ORB: Glow[] = [
  { x: 22, y: 18, rx: 62, ry: 62, color: "--glow-warm" },
  { x: 88, y: 14, rx: 58, ry: 58, color: "--glow-amber" },
  { x: 30, y: 92, rx: 70, ry: 58, color: "--glow-warm" },
  { x: 96, y: 92, rx: 48, ry: 48, color: "--glow-cool" },
];

export default function GlassHome() {
  const { attendance, attendanceState, displayName, cover, later, overall, classes } = useHomeData();
  const ready = attendanceState === "ready" && attendance;
  const subjects = attendance?.subjects ?? [];
  const attended = subjects.reduce((s, x) => s + x.attended, 0);
  const conducted = subjects.reduce((s, x) => s + x.conducted, 0);
  const term = predict(attended, conducted, THRESHOLD);
  const [whole, dec] = splitPct(overall);

  const figure = useRef<HTMLSpanElement>(null);
  const scope = useGsap(
    ({ self, reduced }) => {
      lookEntrance(self, reduced);
      if (figure.current && ready) countTo(figure.current, Math.floor(overall * 10) / 10, reduced, (n) => String(Math.floor(n)));
    },
    [overall, attendanceState],
  );

  const line = !ready
    ? null
    : !term.isSafe
      ? `Attend the next ${term.mustAttend} to get back.`
      : term.canSkip === 0
        ? "Right on the line. Miss none."
        : `${term.canSkip} ${term.canSkip === 1 ? "bunk" : "bunks"} left this term.`;

  return (
    <div ref={scope} className="flex flex-1 flex-col pt-3">
      <h1 data-look-in className="glass-title">
        {greeting()}, {displayName}.
      </h1>
      <p data-look-in className="mt-1.5 text-[1.0625rem] text-text-2">
        Know before you bunk.
      </p>

      {/* ---------- the orb, and the glass ---------- */}
      <Link
        href="/attendance"
        data-look-in
        aria-label={ready ? `Attendance, ${overall.toFixed(1)} percent across all subjects. ${line}` : "Attendance"}
        className="relative mx-auto mt-7 block aspect-square w-full max-w-[400px] overflow-hidden rounded-full"
        style={{ backgroundColor: "var(--glass-capsule)", backgroundImage: glowBackground(ORB) }}
      >
        <div aria-hidden className="absolute inset-0 flex flex-col items-center justify-center px-[13%] text-center text-white">
          <span className="text-[1.0625rem] font-medium">All subjects</span>
          {ready ? (
            <>
              <span className="glass-num mt-1 flex items-start leading-none">
                <span ref={figure} className="text-[clamp(5.5rem,31vw,8.75rem)]">
                  {whole}
                </span>
                <span className="mt-[0.4em] text-[clamp(1.5rem,8vw,2.25rem)]">
                  {dec}%
                </span>
              </span>
              <span className="mt-2 text-[1.0625rem]">{line}</span>
              {/* The line, drawn: the fill is the term, the notch is 75%. */}
              <span className="relative mt-6 block h-[3px] w-full rounded-full bg-white/30" data-glass-paint>
                <span
                  data-glass-paint
                  className="absolute inset-y-0 left-0 rounded-full bg-white"
                  style={{ width: `${Math.min(100, overall)}%` }}
                />
                <span
                  data-glass-paint
                  className="absolute -top-[5px] h-[13px] w-[2px] rounded-full bg-white"
                  style={{ left: `${THRESHOLD}%` }}
                />
              </span>
              <span className="relative mt-2 block h-4 w-full">
                <span
                  className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-[0.8125rem] leading-none text-white/85"
                  style={{ left: `${THRESHOLD}%` }}
                >
                  {THRESHOLD}% line
                </span>
              </span>
            </>
          ) : (
            <span className="glass-title mt-2 text-white">
              {attendanceState === "gated" ? "Not published yet" : attendanceState === "loading" ? "Loading" : "Unavailable"}
            </span>
          )}
        </div>
        <GlassLens
          glows={ORB}
          ground="--glass-capsule"
          shape={{ hw: 0.2, hh: 0.175, round: 0.95, x: 0.7, y: 0.4, drift: 0.08 }}
        />
      </Link>

      {/* ---------- the next class ---------- */}
      <NextClass cover={cover} hero={cover.hero} subjects={subjects} hasClasses={classes.length > 0} />

      {/* ---------- the rest of the day ---------- */}
      {later.length > 0 && (
        <section className="pt-10">
          <h2 data-look-in className="text-[1.0625rem] font-medium text-text-1">
            {cover.thenLabel === "Then" ? "Then" : cover.thenLabel}
          </h2>
          <ul className="mt-2">
            {later.map((c) => (
              <li key={c.id} data-look-in className="flex items-baseline gap-5 border-b border-line py-4">
                <span className="glass-num w-[68px] shrink-0 text-[1.5rem] leading-none text-text-1">{c.start}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[1.0625rem] font-medium leading-snug text-text-1">{c.title}</span>
                  <span className="mt-1 block text-[0.9375rem] text-text-2">
                    {[`until ${c.end}`, c.isCustom ? "Added by you" : c.room].filter(Boolean).join(", ")}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="h-6" />
    </div>
  );
}

function NextClass({
  cover,
  hero,
  subjects,
  hasClasses,
}: {
  cover: ReturnType<typeof useHomeData>["cover"];
  hero: ReturnType<typeof useHomeData>["cover"]["hero"];
  subjects: Parameters<typeof subjectFor>[1];
  hasClasses: boolean;
}) {
  const left = useMinutesLeft(cover.targetMs);
  const subject = subjectFor(hero, subjects);
  const v = subject ? verdictFor(subject) : null;

  if (!hasClasses || !hero) {
    return (
      <section data-look-in className="mt-8 rounded-[28px] bg-ink-1 p-5">
        <p className="text-[0.9375rem] text-text-2">{cover.label}</p>
        <p className="glass-title mt-1">{cover.title}</p>
      </section>
    );
  }

  // Under a minute out (or a fixture clock past the class) reads "Now", never
  // "0 min".
  const [big, small] = left === null ? ["", ""] : left === 0 ? ["Now", ""] : splitLeft(left);
  return (
    <section data-look-in className="mt-8 rounded-[28px] bg-ink-1 p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[0.9375rem] text-text-2">{cover.label.replace(" · ", ", ")}</p>
        {v && <MustChip v={v} />}
      </div>
      <p className="mt-1 flex items-baseline gap-2">
        <span className="glass-num text-[3.25rem] leading-none text-text-1">{big}</span>
        {small && <span className="glass-num text-[1.75rem] leading-none text-text-2">{small}</span>}
      </p>
      <p className="mt-4 text-[1.375rem] font-normal leading-tight text-text-1">{cover.title}</p>
      <p className="mt-1 text-[0.9375rem] text-text-2">{cover.meta.replaceAll(" · ", ", ")}</p>
      {cover.note && <p className="mt-1 text-[0.9375rem] text-text-2">{cover.note}.</p>}
      {subject && subject.conducted > 0 && (
        <div className="mt-4 flex items-center gap-3">
          <PillMeter value={subject.percentage} short={Boolean(v?.short)} />
          <span className={`glass-num text-[1.25rem] leading-none ${v?.short ? "text-risk" : "text-text-1"}`}>
            {splitPct(subject.percentage).join("")}%
          </span>
        </div>
      )}
    </section>
  );
}
