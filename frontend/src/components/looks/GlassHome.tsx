"use client";

import Link from "next/link";
import { useRef } from "react";
import { greeting, useHomeData } from "@/lib/home";
import { countTo, useGsap } from "@/lib/motion";
import { predict } from "@/lib/predictor";
import GlassLens, { glowBackground, type Glow } from "./GlassLens";
import gsap from "gsap";
import { IconArrowRight } from "@/components/Icons";
import { MustChip, PillMeter, splitPct, subjectFor, useWeek, verdictFor } from "./GlassParts";
import { THRESHOLD, lookEntrance, splitLeft, useMinutesLeft } from "./shared";

/**
 * HOME, in Glass (Nikhil's Style 2, Calm by day and Night by night).
 *
 * One focal thing: a PEBBLE of warm light holding today's date and the term's
 * figure, with a real piece of glass resting in its own corner, over the glow
 * and clear of every word. It can be picked up and moved; it never chases a
 * finger onto the figure. A frosted disc sits on the pebble's edge and opens
 * Attendance. Under it, a row of glass pills with the day's facts, a warning
 * strip only when a subject is short, the next class counting down live, and
 * the rest of the day as rows on hairlines.
 *
 * The figure is the whole term, never "this week": the portal reports totals,
 * so a weekly count or a trend line would have to be invented.
 */

// The pebble's light, painted identically by CSS and by the glass's texture.
const ORB: Glow[] = [
  { x: 18, y: 16, rx: 66, ry: 62, color: "--glow-warm" },
  { x: 84, y: 22, rx: 52, ry: 52, color: "--glow-amber" },
  { x: 30, y: 96, rx: 72, ry: 58, color: "--glow-warm" },
  { x: 100, y: 96, rx: 46, ry: 46, color: "--glow-cool" },
];

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function GlassHome() {
  const { attendance, attendanceState, displayName, cover, later, overall, classes, focus, belowTarget } =
    useHomeData();
  const ready = attendanceState === "ready" && attendance;
  const subjects = attendance?.subjects ?? [];
  const attended = subjects.reduce((s, x) => s + x.attended, 0);
  const conducted = subjects.reduce((s, x) => s + x.conducted, 0);
  const term = predict(attended, conducted, THRESHOLD);
  const [whole, dec] = splitPct(overall);
  const week = useWeek();

  const now = new Date();
  const date = `${DAYS[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`;
  const isToday = focus?.label === "TODAY";
  const dayLine = isToday && focus?.dayOrder != null ? `Day order ${focus.dayOrder}` : "No classes today";
  // When the featured day is not today, say which day it is in words.
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const focusDate = focus?.date ? new Date(`${focus.date}T00:00:00`) : null;
  const when = isToday
    ? "today"
    : focusDate && focusDate.toDateString() === tomorrow.toDateString()
      ? "tomorrow"
      : focusDate
        ? `on ${DAYS[focusDate.getDay()]}`
        : "next";

  const figure = useRef<HTMLSpanElement>(null);
  const scope = useGsap(
    ({ self, reduced }) => {
      lookEntrance(self, reduced);
      if (figure.current && ready) countTo(figure.current, Math.floor(overall * 10) / 10, reduced, (n) => String(Math.floor(n)));
      // The disc on the pebble's edge bobs, slowly, out of step with the
      // glass's own drift, so the pebble never looks pinned in place.
      const bob = self.querySelector<HTMLElement>("[data-bob]");
      if (bob && !reduced) gsap.to(bob, { y: -5, duration: 2.6, ease: "sine.inOut", yoyo: true, repeat: -1 });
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

  const count = classes.length;
  const pills = [
    count === 0
      ? isToday
        ? "No classes today"
        : "Nothing next"
      : `${count} ${count === 1 ? "class" : "classes"} ${when}`,
    focus?.dayOrder != null ? `Day order ${focus.dayOrder}` : null,
    week.total > 0 ? `${week.done} of ${week.total} hours this week` : null,
  ].filter((x): x is string => Boolean(x));

  return (
    <div ref={scope} className="flex flex-1 flex-col pt-3">
      <h1 data-look-in className="glass-title">
        {greeting()}, {displayName}.
      </h1>
      <p data-look-in className="mt-1.5 text-[1.0625rem] text-text-2">
        Know before you bunk.
      </p>

      {/* ---------- the pebble, and the glass ---------- */}
      <div data-look-in className="relative mx-auto mt-7 w-full max-w-[420px]">
        <PebbleClip />
        <div
          role="img"
          aria-label={
            ready ? `${date}. Attendance ${overall.toFixed(1)} percent across all subjects. ${line}` : `${date}. Attendance`
          }
          className="relative aspect-[1/0.95] w-full overflow-hidden [clip-path:url(#skipp-pebble)]"
          style={{ backgroundColor: "var(--glass-capsule)", backgroundImage: glowBackground(ORB) }}
        >
          <div aria-hidden className="absolute inset-0 flex flex-col justify-between pb-[10%] pl-[12%] pr-[8%] pt-[13%] text-white">
            <div>
              <span className="block text-[1.0625rem] font-medium leading-tight">{date}</span>
              <span className="mt-1 block text-[0.9375rem] leading-tight text-white/80">{dayLine}</span>
            </div>
            <div className="pr-[18%]">
              <span className="block text-[0.9375rem] text-white/85">All subjects</span>
              {ready ? (
                <>
                  <span className="glass-num mt-1 flex items-start leading-[0.9]">
                    <span ref={figure} className="text-[clamp(4.5rem,25vw,7rem)]">
                      {whole}
                    </span>
                    <span className="glass-word mt-[0.35em] text-[clamp(1.25rem,6vw,1.75rem)]">{dec}%</span>
                  </span>
                  <span className="mt-1 block text-[1rem] leading-snug">{line}</span>
                  {/* The line, drawn: the fill is the term, the notch is 75%. */}
                  <span className="relative mt-4 block h-[3px] w-full rounded-full bg-white/30" data-glass-paint>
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
                <span className="glass-title mt-2 block">
                  {attendanceState === "gated" ? "Not published yet" : attendanceState === "loading" ? "Loading" : "Unavailable"}
                </span>
              )}
            </div>
          </div>
          {/* Parked in the pebble's upper right lobe, over glow only. */}
          <GlassLens
            id="home"
            glows={ORB}
            ground="--glass-capsule"
            shape={{ hw: 0.15, hh: 0.13, round: 0.95, x: 0.76, y: 0.25, drift: 0.03 }}
          />
        </div>
        {/* A frosted disc resting on the pebble's edge: the way in to
            Attendance, now the pebble itself is something you can play with. */}
        <span data-look-tick className="absolute -right-1 bottom-[14%] z-20 block">
          <span data-bob className="block">
            <Link
              href="/attendance"
              data-glass-pill
              aria-label="Open attendance"
              className="flex size-[60px] items-center justify-center rounded-full text-text-1"
            >
              <IconArrowRight size={22} className="-rotate-45" />
            </Link>
          </span>
        </span>
      </div>

      {/* ---------- the day, as glass pills ---------- */}
      {pills.length > 0 && (
        <ul data-look-in className="mt-5 flex flex-wrap gap-2">
          {pills.map((p) => (
            <li
              key={p}
              data-glass-pill
              className="tnum rounded-full px-3.5 py-2 text-[0.9375rem] leading-none text-text-1"
            >
              {p}
            </li>
          ))}
        </ul>
      )}

      {/* ---------- a warning strip, only when it is true ---------- */}
      {ready && belowTarget > 0 && (
        <div data-look-in data-glass-card className="mt-5 flex items-center justify-between gap-4 rounded-[28px] py-3 pl-5 pr-3">
          <div className="min-w-0">
            <p className="text-[1.0625rem] font-medium leading-snug text-risk">
              {belowTarget} {belowTarget === 1 ? "subject is" : "subjects are"} below the line
            </p>
            <p className="mt-0.5 text-[0.9375rem] leading-snug text-text-2">Catch up before it costs you.</p>
          </div>
          <Link
            href="/attendance"
            data-glass-pill
            className="flex min-h-[44px] shrink-0 items-center rounded-full px-5 text-[0.9375rem] font-medium text-text-1"
          >
            Check
          </Link>
        </div>
      )}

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
    </div>
  );
}

/**
 * The pebble's outline, in the unit square so it scales with its box. Soft
 * and a little lopsided, fuller at the bottom left, the way a river stone is.
 */
function PebbleClip() {
  return (
    <svg aria-hidden width="0" height="0" className="absolute">
      <defs>
        <clipPath id="skipp-pebble" clipPathUnits="objectBoundingBox">
          <path d="M0.52 0.015 C0.8 0.005 0.975 0.1 0.99 0.38 C1.005 0.66 0.94 0.95 0.62 0.985 C0.38 1.01 0.06 0.97 0.018 0.68 C-0.01 0.45 0.01 0.17 0.2 0.065 C0.3 0.012 0.42 0.02 0.52 0.015 Z" />
        </clipPath>
      </defs>
    </svg>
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
      <section data-look-in data-glass-card className="mt-8 rounded-[28px] bg-ink-1 p-5">
        <p className="text-[0.9375rem] text-text-2">{cover.label}</p>
        <p className="glass-title mt-1">{cover.title}</p>
      </section>
    );
  }

  // Under a minute out (or a fixture clock past the class) reads "Now", never
  // "0 min".
  const [big, small] = left === null ? ["", ""] : left === 0 ? ["Now", ""] : splitLeft(left);
  return (
    <section data-look-in data-glass-card className="mt-8 rounded-[28px] bg-ink-1 p-5">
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
