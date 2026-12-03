"use client";

import { useSession } from "@/context/SessionContext";
import { predict } from "@/lib/predictor";
import { nowMinutes, todayISO, type ScheduleItem } from "@/lib/schedule";
import type { Subject } from "@/types";
import { THRESHOLD, isLabSubject } from "./shared";

/**
 * GLASS's pieces, shared by its Home and Attendance (Nikhil's Style 2).
 *
 * Lists are rows on hairlines, never grey card grids. A card exists only where
 * something is a single object you act on (the next class, the week). Colour
 * marks trouble and always comes with a word.
 */

// ---------- a figure, split so the decimals whisper ----------------

/**
 * "82" large with ".4%" small beside it. One decimal is kept everywhere else
 * in Skipp, and rounding the big figure would be a lie at the line: 74.6
 * rounds to 75 while the student is below it.
 */
export function splitPct(n: number): [string, string] {
  const fixed = (Math.floor(n * 10) / 10).toFixed(1);
  const [whole, dec] = fixed.split(".");
  return [whole, dec === "0" ? "" : `.${dec}`];
}

// ---------- which subject a class belongs to ----------------------

const norm = (c: string) => c.replace(/[^a-z0-9]/gi, "").toUpperCase();

/**
 * The attendance row a class counts toward. A course's theory and lab rows
 * share one code, so lab-ness picks between them; the code is compared by
 * prefix because the portal sometimes carries a suffix on one side.
 */
export function subjectFor(item: ScheduleItem | null, subjects: Subject[]): Subject | null {
  if (!item?.code || item.isCustom) return null;
  const code = norm(item.code);
  const same = subjects.filter((s) => {
    const sc = norm(s.code);
    return sc && (sc.startsWith(code) || code.startsWith(sc));
  });
  return same.find((s) => isLabSubject(s) === item.isLab) ?? same[0] ?? null;
}

// ---------- the verdict on a subject, in words --------------------

export type Verdict = { tone: "risk" | "watch" | "plain"; text: string; short: boolean };

export function verdictFor(s: Subject): Verdict {
  if (s.conducted === 0) return { tone: "plain", text: "No classes yet", short: false };
  const p = predict(s.attended, s.conducted, THRESHOLD);
  if (!p.isSafe) return { tone: "risk", text: `Attend the next ${p.mustAttend}`, short: true };
  if (p.canSkip === 0) return { tone: "watch", text: "On the line, miss none", short: false };
  return { tone: "plain", text: `Safe to skip ${p.canSkip}`, short: false };
}

const toneText = { risk: "text-risk", watch: "text-watch", plain: "text-text-2" } as const;

/** Short first (worst first), then on the line, then as the portal lists them. */
export function troubleFirst(subjects: Subject[]): Subject[] {
  const rank = (s: Subject) => {
    if (s.conducted === 0) return 3;
    const v = verdictFor(s);
    return v.tone === "risk" ? 0 : v.tone === "watch" ? 1 : 2;
  };
  return subjects
    .map((s, i) => ({ s, i, r: rank(s) }))
    .sort((a, b) => a.r - b.r || (a.r === 0 ? a.s.percentage - b.s.percentage : a.i - b.i))
    .map((x) => x.s);
}

// ---------- a subject as a list row --------------------------------

export function SubjectRow({ s }: { s: Subject }) {
  const v = verdictFor(s);
  return (
    <div data-look-in className="flex items-center justify-between gap-4 border-b border-line py-4">
      <div className="min-w-0">
        <p className="text-[1.0625rem] font-medium leading-snug text-text-1">{s.title || s.code}</p>
        <p className={`mt-1 text-[0.9375rem] leading-snug ${toneText[v.tone]}`}>
          {isLabSubject(s) ? "Lab, " : ""}
          {v.text}
        </p>
      </div>
      {s.conducted > 0 && (
        <span className={`glass-num shrink-0 text-[2rem] leading-none ${v.short ? "text-risk" : "text-text-1"}`}>
          {splitPct(s.percentage).join("")}%
        </span>
      )}
    </div>
  );
}

// ---------- the chip on a class that matters -----------------------

export function MustChip({ v }: { v: Verdict }) {
  if (v.tone === "risk") {
    return (
      <span className="shrink-0 rounded-full bg-risk px-3.5 py-1.5 text-[0.875rem] font-semibold leading-none text-ink-0">
        Must attend
      </span>
    );
  }
  if (v.tone === "watch") {
    return (
      <span className="shrink-0 rounded-full border border-watch px-3.5 py-1.5 text-[0.875rem] font-medium leading-none text-watch">
        On the line
      </span>
    );
  }
  return null;
}

/** A subject's figure as a rounded bar, with a tick at the line. */
export function PillMeter({ value, short }: { value: number; short: boolean }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="relative h-2 flex-1 rounded-full bg-line">
      <div
        className={`absolute inset-y-0 left-0 rounded-full ${short ? "bg-risk" : "bg-text-1"}`}
        style={{ width: `${pct}%` }}
      />
      <span
        aria-hidden
        className="absolute -top-1 h-4 w-[2px] rounded-full bg-text-2"
        style={{ left: `${THRESHOLD}%` }}
      />
    </div>
  );
}

// ---------- this week, from the timetable ---------------------------

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export type WeekDay = {
  iso: string;
  gone: number;
  label: string;
  hours: number;
  state: "past" | "today" | "future";
  off: boolean;
};

/**
 * Monday to Saturday of the current week, each with the hours its day order
 * puts on the timetable. **This is the timetable, not attendance**: the portal
 * reports totals, never which day a class was missed, so these bars say how
 * much teaching each day holds and how much of the week has gone by, nothing
 * about whether you went.
 */
export function useWeek(): { days: WeekDay[]; done: number; total: number } {
  const { timetable, attendingDayOrders } = useSession();
  const now = new Date();
  const today = todayISO(now);
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const nowMin = nowMinutes(now);

  const days = WEEKDAYS.map((name, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = todayISO(d);
    const cal = timetable?.calendar.find((c) => c.date === iso);
    const order = cal?.dayOrder ?? null;
    const classes = order == null ? [] : (attendingDayOrders.find((x) => x.dayOrder === order)?.classes ?? []);
    const hours = classes.length;
    const state: WeekDay["state"] = iso < today ? "past" : iso === today ? "today" : "future";
    const gone = state === "past" ? hours : state === "today" ? classes.filter((c) => c.endMin <= nowMin).length : 0;
    return { iso, label: state === "today" ? "Today" : name, hours, state, off: order == null, gone };
  });
  const total = days.reduce((n, d) => n + d.hours, 0);
  const done = days.reduce((n, d) => n + d.gone, 0);
  return { days, done, total };
}

export function WeekCard() {
  const { days, done, total } = useWeek();
  const most = Math.max(1, ...days.map((d) => d.hours));
  return (
    <section data-look-in data-glass-card className="rounded-[28px] bg-ink-1 px-5 pb-4 pt-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[1.0625rem] font-medium text-text-1">This week</h2>
        <p className="tnum text-[0.9375rem] text-text-2">
          {total === 0 ? "Nothing on the timetable" : `${done} of ${total} hours done`}
        </p>
      </div>
      {total > 0 && (
      <div className="mt-4 flex h-[136px] items-end gap-2.5">
        {days.map((d) => (
          <div key={d.iso} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
            <div
              data-glass-bar={d.state}
              data-off={d.off ? "" : undefined}
              aria-hidden
              className="w-full rounded-[14px]"
              style={{ height: d.off ? "18%" : `${Math.max(18, (d.hours / most) * 100)}%` }}
            />
            <span
              className={`text-[0.8125rem] leading-none ${
                d.state === "today" ? "font-semibold text-text-1" : "text-text-2"
              }`}
            >
              {d.label}
            </span>
          </div>
        ))}
      </div>
      )}
      {/* The bars, said in words for a screen reader. */}
      <p className="sr-only">
        {days.map((d) => `${d.label}: ${d.off ? "no classes" : `${d.hours} hours`}`).join(". ")}
      </p>
    </section>
  );
}
