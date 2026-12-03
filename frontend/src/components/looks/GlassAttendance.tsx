"use client";

import { useRef } from "react";
import { useSession } from "@/context/SessionContext";
import { PortalSourceNote } from "@/components/ImportAttendance";
import { IconArrowRight } from "@/components/Icons";
import { Button } from "@/components/ui";
import { StickyAction } from "@/components/ui/editorial";
import { useHomeData } from "@/lib/home";
import { countTo, useGsap } from "@/lib/motion";
import { predict } from "@/lib/predictor";
import GlassLens, { glowBackground, type Glow } from "./GlassLens";
import {
  MustChip,
  PillMeter,
  SubjectRow,
  WeekCard,
  splitPct,
  subjectFor,
  troubleFirst,
  verdictFor,
} from "./GlassParts";
import { THRESHOLD, lookEntrance } from "./shared";

/**
 * ATTENDANCE, in Glass.
 *
 * The term's figure set enormous (thin by day, a dot matrix by night) with a
 * piece of glass resting on its right edge over a warm glow, bending the last
 * digit. Then the week as bars from the timetable, the next class and whether
 * it matters, and every subject as a row, trouble first.
 */

// Every glow fades out INSIDE the box top and bottom: the box clips, and a
// glow running past its edge was cut into a hard rectangle.
const LIGHT: Glow[] = [
  { x: 82, y: 50, rx: 36, ry: 46, color: "--glow-warm" },
  { x: 70, y: 26, rx: 22, ry: 24, color: "--glow-amber" },
  { x: 98, y: 76, rx: 18, ry: 20, color: "--glow-cool" },
];

export default function GlassAttendance({ onPlan }: { onPlan: () => void }) {
  const { attendance, attendanceSource, timetable } = useSession();
  const { cover } = useHomeData();

  const subjects = attendance?.subjects ?? [];
  const attended = subjects.reduce((s, x) => s + x.attended, 0);
  const conducted = subjects.reduce((s, x) => s + x.conducted, 0);
  const overall = conducted > 0 ? (attended / conducted) * 100 : 0;
  const term = predict(attended, conducted, THRESHOLD);
  const [whole, dec] = splitPct(overall);
  const sem = timetable?.student.semester;

  const advice = !term.isSafe
    ? `Attend the next ${term.mustAttend} to get back to ${THRESHOLD}%.`
    : term.canSkip === 0
      ? "Right on the line. Miss one and you drop below."
      : `${term.canSkip} ${term.canSkip === 1 ? "bunk" : "bunks"} left this term.`;

  const next = cover.hero;
  const subject = subjectFor(next, subjects);
  const v = subject ? verdictFor(subject) : null;

  const figure = useRef<HTMLSpanElement>(null);
  const scope = useGsap(
    ({ self, reduced }) => {
      lookEntrance(self, reduced);
      if (figure.current) countTo(figure.current, Math.floor(overall * 10) / 10, reduced, (n) => String(Math.floor(n)));
    },
    [overall],
  );

  return (
    <div ref={scope} className="flex flex-1 flex-col pt-3">
      {attendanceSource === "portal" && (
        <div className="pb-4">
          <PortalSourceNote />
        </div>
      )}

      <h1 data-look-in className="glass-title">
        Attendance
      </h1>
      <p data-look-in className="mt-1.5 text-[1.0625rem] text-text-2">
        {subjects.length} {subjects.length === 1 ? "subject" : "subjects"}
        {sem ? `, semester ${sem}` : ""}
      </p>

      {/* ---------- the figure, and the glass ---------- */}
      <div
        data-look-in
        className="bleed bleed-pad relative mt-2 flex h-[clamp(220px,62vw,300px)] items-center overflow-hidden"
        style={{ backgroundImage: glowBackground(LIGHT) }}
        role="img"
        aria-label={`${overall.toFixed(1)} percent overall. ${advice}`}
      >
        <div aria-hidden className={`glass-num flex items-end leading-[0.8] ${term.isSafe ? "text-text-1" : "text-risk"}`}>
          <span ref={figure} className="glass-giant">
            {whole}
          </span>
          <span className="mb-[0.12em] ml-2 flex flex-col text-[1.25rem] leading-tight text-text-2">
            {/* Text face, not the dot matrix: Doto at this size is a smudge. */}
            <span className="glass-word tnum">{dec}%</span>
            <span className="glass-word">overall</span>
          </span>
        </div>
        {/* Rests up in the right corner over the glow, clear of the figure
            and its words, and can be picked up and moved if it is ever in
            the way (a 100% is wider than an 84). */}
        <GlassLens id="attendance" glows={LIGHT} shape={{ hw: 0.13, hh: 0.13, round: 1, x: 0.85, y: 0.3, drift: 0.025 }} />
      </div>
      <p data-look-in className={`text-[1.0625rem] ${term.isSafe ? "text-text-1" : "text-risk"}`}>
        {advice}
      </p>
      <p data-look-in className="tnum mt-1 text-[0.9375rem] text-text-2">
        {attended} of {conducted} hours attended, {THRESHOLD}% needed
      </p>

      <div className="mt-8 flex flex-col gap-4">
        <WeekCard />

        {next && (
          <section data-look-in data-glass-card className="rounded-[28px] bg-ink-1 p-5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[0.9375rem] text-text-2">
                {cover.label.startsWith("In class") ? "Now" : "Next"}, {next.start}
                {next.room ? ` in ${next.room}` : ""}
              </p>
              {v && <MustChip v={v} />}
            </div>
            <p className="mt-2 text-[1.5rem] font-normal leading-tight text-text-1">{next.title}</p>
            {subject && subject.conducted > 0 ? (
              <div className="mt-4 flex items-center gap-3">
                <PillMeter value={subject.percentage} short={Boolean(v?.short)} />
                <span className={`glass-num text-[1.25rem] leading-none ${v?.short ? "text-risk" : "text-text-1"}`}>
                  {splitPct(subject.percentage).join("")}%
                </span>
              </div>
            ) : null}
            {v && v.tone === "plain" && <p className="mt-2 text-[0.9375rem] text-text-2">{v.text}</p>}
          </section>
        )}
      </div>

      <section className="pt-10">
        <div data-look-in className="flex items-baseline justify-between">
          <h2 className="text-[1.0625rem] font-medium text-text-1">Subjects</h2>
          <span className="text-[0.9375rem] text-text-2">Trouble first</span>
        </div>
        <ul className="mt-1">
          {/* Category and index in the key: a course's theory and lab rows
              share a code, and the portal may list one twice. */}
          {troubleFirst(subjects).map((s, i) => (
            <li key={`${s.code}-${s.category}-${i}`}>
              <SubjectRow s={s} />
            </li>
          ))}
        </ul>
      </section>

      <StickyAction>
        <Button variant="primary" size="lg" full onClick={onPlan}>
          Plan a leave
          <IconArrowRight size={18} />
        </Button>
      </StickyAction>
    </div>
  );
}
