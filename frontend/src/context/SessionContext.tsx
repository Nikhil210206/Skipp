"use client";

// Client-side session. ONE portal login per session: on login (and on reload-
// rehydrate) we fetch the combined snapshot (timetable + attendance + marks) and
// cache it, so switching tabs never triggers another Zoho sign-in (which is
// daily-capped). Credentials are persisted encrypted on-device (lib/crypto).

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  Attendance,
  CalendarDay,
  Course,
  Credentials,
  CustomClass,
  DayOrderSchedule,
  Marks,
  SectionStatus,
  Snapshot,
  StudentInfo,
  StudentPortalSnapshot,
  StudentPortalLoginRequest,
  Timetable,
} from "@/types";
import {
  AuthError,
  PortalError,
  SessionExpiredError,
  fetchSnapshot,
  submitStudentPortalLogin,
  autoStudentPortalLogin,
  parseStudentPortal,
  refreshStudentPortal,
  submitPortalHandoff,
} from "@/lib/api";
import {
  decodePortalSyncHash,
  detectExtension,
  loadSyncKey,
  requestExtensionSync,
} from "@/lib/portalBridge";
import {
  clearPortalOverride,
  enrichMarkTitles,
  enrichTitles,
  loadPortalOverride,
  savePortalOverride,
  type PortalOverride,
} from "@/lib/portalAttendance";
import {
  attendingOnly,
  optionalKey,
  optionalKeysForCourse,
  optionalKeysForDayOrder,
} from "@/lib/schedule";
import { notifyUpdates } from "@/lib/notify";
import { detectUpdates, forgetUpdates } from "@/lib/updates";
import {
  clearCredentials,
  clearLoginMode,
  clearPortalCredentials,
  clearSnapshot,
  isRegistrationNumber,
  loadCredentials,
  loadLoginMode,
  loadPortalCredentials,
  loadSnapshot,
  saveCredentials,
  saveLoginMode,
  savePortalCredentials,
  saveSnapshot,
  type LoginPortalMode,
} from "@/lib/crypto";

// How old cached data may get before the app quietly goes and looks again.
// Faculty mark attendance a handful of times a day, so a tighter window spends
// sign-ins on fetching data that has not changed. Every sign-in counts against
// the portal's own limits (CAPTCHA at IN108, a hard daily cap at SI503).
const STALE_MS = 60 * 60 * 1000; // 1 hour

/**
 * The floor under a deliberate pull to refresh. Without one, pulling is free to
 * the finger and expensive to the account: ten pulls is ten real portal
 * sign-ins, which is roughly what it takes to earn a CAPTCHA.
 */
const MANUAL_MIN_MS = 15 * 1000; // 15 seconds

/**
 * How long to leave the portal alone once it has said no.
 *
 * The rate limits clear on their own, but only if we stop knocking. Retrying on
 * every launch and every foreground is what turns a short cooldown into a lost
 * day.
 */
const COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes

/** What a refresh actually did, so the UI can say so honestly. */
export type RefreshOutcome = "updated" | "fresh" | "cooldown" | "failed";

/** Wrong Net ID or wrong password, as opposed to the portal simply saying no. */
function isBadCredentials(e: AuthError): boolean {
  return e.code === "user_not_found" || e.code === "wrong_password";
}

/**
 * When the portal last rate limited us. Module scope rather than state, so it
 * survives the remount every navigation causes and a new screen cannot forget
 * that we are meant to be standing down.
 */
let cooldownUntil = 0;

/** Records a refusal so nothing else tries until the cooldown is up. */
function noteFailure(e: unknown): void {
  if (e instanceof AuthError && (e.code === "captcha" || e.code === "signin_limit")) {
    cooldownUntil = Date.now() + COOLDOWN_MS;
  }
}

const inCooldown = () => Date.now() < cooldownUntil;

function isStale(fetchedAt: string): boolean {
  const t = Date.parse(fetchedAt);
  return Number.isNaN(t) || Date.now() - t > STALE_MS;
}
import {
  diffAttendance,
  loadSeenAttendance,
  saveSeenAttendance,
  type AttendanceChange,
} from "@/lib/reminders";
import {
  loadCustomClasses,
  loadDisplayName,
  loadOptionalCourses,
  newCustomId,
  saveCustomClasses,
  saveDisplayName,
  saveOptionalCourses,
} from "@/lib/customClasses";
import {
  FALLBACK_ACADEMIC_CALENDAR,
  getStudentYear,
  scopeCalendarToYear,
} from "@/lib/academicCalendar";

function getValidCalendar(
  cal?: CalendarDay[] | null,
  student?: { registrationNumber?: string | null; semester?: string | null } | null,
  courses?: Course[] | null,
): CalendarDay[] {
  let baseCal = cal;
  if (!baseCal || baseCal.length === 0) {
    baseCal = FALLBACK_ACADEMIC_CALENDAR;
  } else {
    // Invalidate stale cached calendar if it contains phantom working days,
    // shifted day orders (e.g. Nov 6 != 2 or Nov 9 != 3), missing 31st dates,
    // or if it cuts off before Dec 7th.
    const dec31 = baseCal.find((d) => d.date === "2026-12-31");
    const jul01 = baseCal.find((d) => d.date === "2026-07-01");
    const jul31 = baseCal.find((d) => d.date === "2026-07-31");
    const sep21 = baseCal.find((d) => d.date === "2026-09-21");
    const nov06 = baseCal.find((d) => d.date === "2026-11-06");
    const nov09 = baseCal.find((d) => d.date === "2026-11-09");
    const dec07 = baseCal.find((d) => d.date === "2026-12-07");
    if (
      !dec31 ||
      dec31.dayOrder != null ||
      jul01?.dayOrder != null ||
      !jul31 ||
      jul31.dayOrder !== 3 ||
      !sep21 ||
      sep21.dayOrder !== 1 ||
      !nov06 ||
      nov06.dayOrder !== 2 ||
      !nov09 ||
      nov09.dayOrder !== 3 ||
      !dec07 ||
      dec07.dayOrder !== 3
    ) {
      baseCal = FALLBACK_ACADEMIC_CALENDAR;
    }
  }

  const year = getStudentYear(student, courses);
  return scopeCalendarToYear(baseCal, year);
}

function synthesizePortalSnapshot(
  sp: StudentPortalSnapshot,
  netId: string,
): Snapshot {
  const fallbackCourses: Course[] = (sp.attendance?.subjects ?? []).map((s) => ({
    code: s.code,
    title: s.title || s.code,
    credit: null,
    regnType: "Regular",
    category: s.category || "Theory",
    courseType: null,
    faculty: s.faculty,
    slot: s.slot,
    room: null,
    academicYear: "AY2026-27-ODD",
  }));

  const fallbackDayOrders: DayOrderSchedule[] = [1, 2, 3, 4, 5].map((doNum) => ({
    dayOrder: doNum,
    classes: [],
  }));

  const courses = sp.timetable?.courses?.length ? sp.timetable.courses : fallbackCourses;
  const dayOrders = sp.timetable?.dayOrders?.length ? sp.timetable.dayOrders : fallbackDayOrders;
  const student = sp.timetable?.student?.registrationNumber ? sp.timetable.student : {
    registrationNumber: netId,
    name: netId,
    program: null,
    department: null,
    section: null,
    semester: "1",
    batch: null,
    mobile: null,
  };

  const calendarToUse = getValidCalendar(
    sp.timetable?.calendar && sp.timetable.calendar.length > 0
      ? sp.timetable.calendar
      : sp.calendar,
    student,
    courses,
  );

  return {
    timetable: {
      student,
      courses,
      academicYear: sp.timetable?.academicYear || "AY2026-27-ODD",
      dayOrders,
      calendar: calendarToUse,
    },
    attendance: sp.attendance,
    attendanceStatus: sp.attendanceStatus,
    attendanceMessage: sp.attendanceMessage,
    marks: sp.marks,
    marksStatus: sp.marksStatus,
    marksMessage: sp.marksMessage,
    fetchedAt: sp.fetchedAt,
  };
}

type SectionState = SectionStatus | "loading";

type SessionValue = {
  creds: Credentials | null;
  portalCreds: Credentials | null;
  student: StudentInfo | null;
  timetable: Timetable | null;
  /**
   * The day-order grid with optional courses removed. Use this for anything
   * that computes attendance; `timetable.dayOrders` is the raw grid and exists
   * for the schedule screen, which must still show optional classes.
   */
  attendingDayOrders: DayOrderSchedule[];
  attendance: Attendance | null;
  attendanceState: SectionState;
  attendanceMessage: string | null;
  /** "academia" when academia published it, "portal" when it came from an
   *  imported student-portal login, null when there is no attendance at all. */
  attendanceSource: "academia" | "portal" | null;
  /** The window an imported portal report covers (it lags a few days). Null
   *  unless the shown attendance is from the portal. */
  reportedPeriod: string | null;
  /** True only in the native shell, where a real portal WebView login works. */
  canImportAttendance: boolean;
  /** Open the portal login and import attendance. Native only. */
  importAttendance: (req: StudentPortalLoginRequest) => Promise<void>;
  /** Import attendance or marks directly by parsing authenticated portal HTML. */
  importAttendanceHtml: (attendanceHtml?: string, marksHtml?: string) => Promise<void>;
  /** Apply an already-parsed StudentPortalSnapshot (e.g. from mobile handoff). */
  applyPortalSnapshot: (sp: StudentPortalSnapshot) => void;
  /** True when the Skipp Sync desktop extension is detected. */
  extensionInstalled: boolean;
  /** True once backend/portal indicates NetID/password login was replaced by Google Sign-In. */
  portalRequiresGoogleSso: boolean;
  /** Sync attendance/marks via the Skipp browser extension. */
  syncWithExtension: (interactive?: boolean) => Promise<"synced" | "needs_login" | "unavailable">;
  /** Automatically login and import attendance via OCR backend. */
  autoImportAttendance: (req: Credentials) => Promise<void>;
  portalAtt: PortalOverride | null;
  /** Discard imported attendance and fall back to academia. */
  clearImportedAttendance: () => void;
  marks: Marks | null;
  marksState: SectionState;
  marksMessage: string | null;
  marksSource: "academia" | "portal" | null;
  fetchedAt: string | null;
  isAuthed: boolean;
  loginSource: "academia" | "portal";
  restoring: boolean;
  refreshing: boolean;
  isAutoSyncing: boolean;
  customClasses: CustomClass[];
  addCustomClass: (c: Omit<CustomClass, "id">) => void;
  removeCustomClass: (id: string) => void;
  /** Optional markings, one per day order and per lab-ness (see optionalKey). */
  optionalCourses: string[];
  /** Marks or unmarks ONE row: this course, on this day order, this side of the
   *  theory/lab split, for exactly the periods the row covers. */
  toggleOptional: (
    dayOrder: number | null,
    code: string,
    isLab: boolean,
    covers: number[],
  ) => void;
  /** Classes the portal recorded since the previous snapshot. */
  attendanceChanges: AttendanceChange[];
  displayName: string; // custom name if set, else official first name
  setDisplayName: (name: string) => void;
  login: (creds: Credentials) => Promise<void>;
  loginPortal: (
    creds: Credentials,
    manual?: {
      captcha: string;
      sessionCookie: string;
      domainField: string;
      captchaField: string;
      randomDelim: string;
      honeypotField: string;
      nonce?: string;
      secureToken?: string;
      pageLoadTime?: number;
    },
  ) => Promise<void>;
  /** Resolves with what actually happened, so the caller can say so. */
  refresh: (force?: boolean) => Promise<RefreshOutcome>;
  logout: () => void;
};

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [creds, setCreds] = useState<Credentials | null>(null);
  const [portalCreds, setPortalCreds] = useState<Credentials | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [customClasses, setCustomClasses] = useState<CustomClass[]>([]);
  const [optionalCourses, setOptionalCourses] = useState<string[]>([]);
  const [customName, setCustomName] = useState<string | null>(null);
  const [attendanceChanges, setChanges] = useState<AttendanceChange[]>([]);
  const [loadedReg, setLoadedReg] = useState<string | null>(null);
  const [portalAtt, setPortalAtt] = useState<PortalOverride | null>(null);
  const [extensionInstalled, setExtensionInstalled] = useState(false);
  const [portalRequiresGoogleSso, setPortalRequiresGoogleSso] = useState(false);
  const [isAutoSyncing, setIsAutoSyncingState] = useState(false);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const setIsAutoSyncing = useCallback((syncing: boolean) => {
    setIsAutoSyncingState(syncing);
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    if (syncing) {
      syncTimeoutRef.current = setTimeout(() => {
        setIsAutoSyncingState(false);
      }, 15000);
    }
  }, []);
  const [loginSource, setLoginSource] = useState<LoginPortalMode>("academia");
  const hasAttemptedSilentSync = useRef(false);
  const portalAuthFailed = useRef(false);

  const reg = snapshot?.timetable.student.registrationNumber ?? null;
  // The portal shouts names in caps. Present it the way a person writes it.
  const officialFirst = titleCase(
    snapshot?.timetable.student.name?.split(" ")[0] ?? "",
  );

  // Load this student's on-device prefs when the logged-in student changes.
  // Done during render (React's recommended reset-on-change pattern) rather than
  // in an effect, so the loaded prefs are available on the first paint.
  if (reg !== loadedReg) {
    setLoadedReg(reg);
    hasAttemptedSilentSync.current = false;
    setCustomClasses(reg ? loadCustomClasses(reg) : []);
    setOptionalCourses(reg ? loadOptionalCourses(reg) : []);
    setCustomName(reg ? loadDisplayName(reg) : null);
    setPortalAtt(reg ? loadPortalOverride(reg) : null);
  }

  /**
   * The one way fresh data enters the app. Before installing a snapshot it is
   * compared against the last one seen, so "what the portal marked since you
   * last looked" is computed exactly once, at the moment it becomes true.
   */
  const installSnapshot = useCallback((snap: Snapshot) => {
    let effectiveSnap = snap;
    if (effectiveSnap.timetable) {
      const needsDayOrders =
        !effectiveSnap.timetable.dayOrders ||
        effectiveSnap.timetable.dayOrders.length === 0;
      const validCal = getValidCalendar(
        effectiveSnap.timetable.calendar,
        effectiveSnap.timetable.student,
        effectiveSnap.timetable.courses,
      );
      const needsCalendarUpdate = effectiveSnap.timetable.calendar !== validCal;

      if (needsDayOrders || needsCalendarUpdate) {
        effectiveSnap = {
          ...effectiveSnap,
          timetable: {
            ...effectiveSnap.timetable,
            dayOrders: needsDayOrders
              ? [1, 2, 3, 4, 5].map((doNum) => ({
                  dayOrder: doNum,
                  classes: [],
                }))
              : effectiveSnap.timetable.dayOrders,
            calendar: validCal,
          },
        };
      }
    }
    const id = effectiveSnap.timetable.student.registrationNumber;
    if (id) {
      const diffed = diffAttendance(
        effectiveSnap.attendance,
        loadSeenAttendance(id),
      );
      // Feeds Home's Reminders only. Notifications and the "what changed"
      // pop-up come from `detectUpdates` below, which also sees the student
      // portal's numbers; this diff only ever saw academia's.
      setChanges(diffed);
      saveSeenAttendance(id, effectiveSnap.attendance);
    }
    setSnapshot(effectiveSnap);
  }, []);

  // Rehydrate from a prior visit. If we have an encrypted cached snapshot, show
  // it INSTANTLY (no login, no spinner) and only re-fetch in the background when
  // it's stale, so reloads within a session cost zero Zoho sign-ins.
  useEffect(() => {
    let cancelled = false;
    // TEMPORARY dev bypass, remove with lib/__devFixture.ts.
    if (
      process.env.NODE_ENV === "development" &&
      typeof window !== "undefined" &&
      window.location.search.includes("fixture=1")
    ) {
      void import("@/lib/__devFixture").then(({ DEV_SNAPSHOT }) => {
        if (cancelled) return;
        setCreds({ username: "dev", password: "dev" });
        setSnapshot(DEV_SNAPSHOT);
        setRestoring(false);
      });
      return () => {
        cancelled = true;
      };
    }
    (async () => {
      const saved = await loadCredentials();
      const savedPortal = await loadPortalCredentials();
      if (savedPortal && !cancelled) setPortalCreds(savedPortal);
      if (!saved) {
        if (!cancelled) setRestoring(false);
        return;
      }
      const savedMode = loadLoginMode();
      setLoginSource(savedMode);
      const cached = await loadSnapshot();
      if (cancelled) return;

      if (cached) {
        // Instant: show cached data, then quietly refresh if it's gone stale.
        let snapToUse = cached;
        if (snapToUse.timetable) {
          const needsDayOrders =
            !snapToUse.timetable.dayOrders ||
            snapToUse.timetable.dayOrders.length === 0;
          const validCal = getValidCalendar(
            snapToUse.timetable.calendar,
            snapToUse.timetable.student,
            snapToUse.timetable.courses,
          );
          const needsCalendar = snapToUse.timetable.calendar !== validCal;

          if (needsDayOrders || needsCalendar) {
            snapToUse = {
              ...snapToUse,
              timetable: {
                ...snapToUse.timetable,
                dayOrders: needsDayOrders
                  ? [1, 2, 3, 4, 5].map((doNum) => ({
                      dayOrder: doNum,
                      classes: [],
                    }))
                  : snapToUse.timetable.dayOrders,
                calendar: validCal,
              },
            };
            void saveSnapshot(snapToUse);
          }
        }
        setCreds(saved);
        setSnapshot(snapToUse);
        // Seed the baseline from what is on screen. Without this the first
        // refresh of a session has nothing to compare against and silently
        // reports no change, however much the portal marked in between.
        saveSeenAttendance(
          cached.timetable.student.registrationNumber,
          cached.attendance,
        );
        setRestoring(false);
        // Seamless auto-sync: check for fresh data on reload/app start in background if not in cooldown
        // and not fetched in the last 30 seconds
        const recentlyFetched =
          cached.fetchedAt && Date.now() - Date.parse(cached.fetchedAt) < 30 * 1000;
        if (!recentlyFetched && !inCooldown()) {
          void backgroundRefresh(saved, savedMode);
        }
        return;
      }

      // No cache, so we must fetch (this shows the restoring spinner).
      try {
        let snap: Snapshot;
        if (savedMode === "portal") {
          const sp = await autoStudentPortalLogin(saved);
          snap = synthesizePortalSnapshot(sp, saved.username);
          if (sp.attendanceStatus === "ready" && sp.attendance) {
            const titles = new Map(
              (snap.timetable.courses ?? []).map((c) => [
                c.code.toUpperCase(),
                c.title,
              ]),
            );
            const override: PortalOverride = {
              attendance: enrichTitles(sp.attendance, titles),
              marks: sp.marksStatus === "ready" ? sp.marks : null,
              reportedPeriod: sp.reportedPeriod,
              sessionCookie: sp.sessionCookie || null,
              fetchedAt: sp.fetchedAt || new Date().toISOString(),
            };
            setPortalAtt(override);
            const studentReg = snap.timetable.student.registrationNumber || saved.username;
            savePortalOverride(studentReg, override);
          }
        } else {
          snap = await fetchSnapshot(saved);
        }
        if (!cancelled) {
          setCreds(saved);
          installSnapshot(snap);
          void saveSnapshot(snap);
        }
      } catch (e) {
        // Only forget the saved session when the credentials are genuinely
        // wrong. A rate limit also arrives as an AuthError (HTTP 429), and
        // signing the student out over one meant they retyped their password,
        // which spent another sign-in against the very limit they had just hit.
        if (e instanceof AuthError && isBadCredentials(e)) {
          clearCredentials();
          clearLoginMode();
        }
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();

    async function backgroundRefresh(withCreds: Credentials, mode: LoginPortalMode) {
      hasAttemptedSilentSync.current = true;
      setIsAutoSyncing(true);
      try {
        let fresh: Snapshot;
        if (mode === "portal") {
          let sp: StudentPortalSnapshot | null = null;
          // Fast Path: Try active session cookie first (~600-800ms)
          const studentReg = reg || withCreds.username;
          const currentOverride = studentReg ? loadPortalOverride(studentReg) : null;
          const activeCookie = currentOverride?.sessionCookie || portalAtt?.sessionCookie;

          if (activeCookie) {
            try {
              sp = await refreshStudentPortal(activeCookie);
            } catch (fastErr) {
              console.warn("Fast session refresh failed or expired, falling back to full login:", fastErr);
            }
          }

          // Slow Path: Full auto-login only if no session cookie or session expired
          if (!sp) {
            sp = await autoStudentPortalLogin(withCreds);
          }

          fresh = synthesizePortalSnapshot(sp, withCreds.username);
          if (sp.attendanceStatus === "ready" && sp.attendance) {
            const titles = new Map(
              (fresh.timetable.courses ?? []).map((c) => [
                c.code.toUpperCase(),
                c.title,
              ]),
            );
            const override: PortalOverride = {
              attendance: enrichTitles(sp.attendance, titles),
              marks: sp.marksStatus === "ready" ? sp.marks : (currentOverride?.marks ?? null),
              reportedPeriod: sp.reportedPeriod || currentOverride?.reportedPeriod || null,
              sessionCookie: sp.sessionCookie || activeCookie || null,
              fetchedAt: sp.fetchedAt || new Date().toISOString(),
            };
            setPortalAtt(override);
            const savedReg = fresh.timetable.student.registrationNumber || studentReg;
            savePortalOverride(savedReg, override);
          }
        } else {
          fresh = await fetchSnapshot(withCreds);
        }
        if (!cancelled) {
          installSnapshot(fresh);
          void saveSnapshot(fresh);
        }
      } catch (e) {
        // Keep showing the cached snapshot; a rate-limit or blip is non-fatal.
        // Recording it is what stops the next launch knocking again.
        noteFailure(e);
      } finally {
        setIsAutoSyncing(false);
      }

      // If portal credentials exist and mode is academia, also refresh portal attendance in the background
      if (mode !== "portal") {
        try {
          const pCreds = await getPortalCredentials();
          if (pCreds && !cancelled) {
            setIsAutoSyncing(true);
            await autoImportAttendance(pCreds);
          }
        } catch (e) {
          console.warn("Portal background refresh failed:", e);
        } finally {
          setIsAutoSyncing(false);
        }
      }
    }

    return () => {
      cancelled = true;
    };
  }, [installSnapshot]);

  // Helper to reliably find non-registration credentials suitable for Student Portal
  const getPortalCredentials = useCallback(async (): Promise<Credentials | null> => {
    if (portalCreds && !isRegistrationNumber(portalCreds.username)) return portalCreds;
    const savedPortal = await loadPortalCredentials();
    if (savedPortal && !isRegistrationNumber(savedPortal.username)) {
      setPortalCreds(savedPortal);
      return savedPortal;
    }
    // Only use main credentials if the student logged in via Student Portal (never assume Academia password works on Student Portal)
    if (loginSource === "portal" && !portalAuthFailed.current && creds && !isRegistrationNumber(creds.username)) {
      return creds;
    }
    return null;
  }, [portalCreds, creds, loginSource]);

  // Import attendance from the student portal, via a REAL in-app WebView login
  // (native only, see lib/studentPortal.ts). Kept apart from `refresh` on
  // purpose: it opens a login sheet and needs a human, so it can never run on a
  // timer or on foreground the way an academia refresh does.
  const importAttendance = useCallback(async (req: StudentPortalLoginRequest): Promise<void> => {
    const sp = await submitStudentPortalLogin(req);
    if (sp.attendanceStatus !== "ready" || !sp.attendance) {
      throw new Error(
        sp.attendanceMessage ??
          "The student portal did not return attendance this time.",
      );
    }
    // Titles come from academia's own course list, so the portal's SHOUTY names
    // read the same as everywhere else in the app.
    const titles = new Map(
      (snapshot?.timetable.courses ?? []).map((c) => [
        c.code.toUpperCase(),
        c.title,
      ]),
    );
    const override: PortalOverride = {
      attendance: enrichTitles(sp.attendance, titles),
      marks: sp.marksStatus === "ready" ? sp.marks : null,
      reportedPeriod: sp.reportedPeriod,
      sessionCookie: sp.sessionCookie || null,
      fetchedAt: sp.fetchedAt || new Date().toISOString(),
    };
    setPortalAtt(override);
    if (reg) savePortalOverride(reg, override);
  }, [snapshot, reg]);

  const importAttendanceHtml = useCallback(async (attendanceHtml?: string, marksHtml?: string): Promise<void> => {
    const sp = await parseStudentPortal(attendanceHtml, marksHtml);
    if (attendanceHtml && (sp.attendanceStatus !== "ready" || !sp.attendance)) {
      throw new Error(
        sp.attendanceMessage ??
          "The student portal HTML did not contain attendance data.",
      );
    }
    if (marksHtml && (sp.marksStatus !== "ready" || !sp.marks)) {
      throw new Error(
        sp.marksMessage ??
          "The student portal HTML did not contain marks data.",
      );
    }
    const titles = new Map(
      (snapshot?.timetable.courses ?? []).map((c) => [
        c.code.toUpperCase(),
        c.title,
      ]),
    );
    setPortalAtt((prev) => {
      const attendance = sp.attendance
        ? enrichTitles(sp.attendance, titles)
        : prev?.attendance ?? {
            subjects: [],
            overallPercentage: 0,
            threshold: 75.0,
            lastUpdated: new Date().toISOString(),
          };
      const override: PortalOverride = {
        attendance,
        marks: sp.marksStatus === "ready" ? sp.marks : (prev?.marks ?? null),
        reportedPeriod: sp.reportedPeriod || prev?.reportedPeriod || null,
        fetchedAt: sp.fetchedAt || new Date().toISOString(),
      };
      if (reg) savePortalOverride(reg, override);
      return override;
    });
  }, [snapshot, reg]);

  const applyPortalSnapshot = useCallback((sp: StudentPortalSnapshot) => {
    if (sp.attendanceStatus !== "ready" || !sp.attendance) return;
    const titles = new Map(
      (snapshot?.timetable.courses ?? []).map((c) => [
        c.code.toUpperCase(),
        c.title,
      ]),
    );
    setPortalAtt((prev) => {
      const override: PortalOverride = {
        attendance: enrichTitles(sp.attendance!, titles),
        marks: sp.marksStatus === "ready" ? sp.marks : (prev?.marks ?? null),
        reportedPeriod: sp.reportedPeriod || prev?.reportedPeriod || null,
        sessionCookie: sp.sessionCookie || prev?.sessionCookie || null,
        fetchedAt: sp.fetchedAt || new Date().toISOString(),
      };
      if (reg) savePortalOverride(reg, override);
      return override;
    });
  }, [snapshot, reg]);

  const syncWithExtension = useCallback(
    async (interactive = false): Promise<"synced" | "needs_login" | "unavailable"> => {
      const present = await detectExtension();
      if (!present) return "unavailable";
      setExtensionInstalled(true);
      const res = await requestExtensionSync(interactive);
      if (res.ok && res.attendanceHtml) {
        await importAttendanceHtml(res.attendanceHtml, res.marksHtml ?? undefined);
        return "synced";
      }
      if (res.needsLogin) {
        return "needs_login";
      }
      if (interactive && res.error) {
        throw new Error(res.error);
      }
      return "unavailable";
    },
    [importAttendanceHtml],
  );

  // Detect Skipp Sync browser extension on mount & whenever it announces readiness.
  useEffect(() => {
    let active = true;
    const check = async () => {
      const found = await detectExtension(400);
      if (active && found) setExtensionInstalled(true);
    };
    void check();
    const onReady = () => setExtensionInstalled(true);
    window.addEventListener("skipp:extension-ready", onReady);
    return () => {
      active = false;
      window.removeEventListener("skipp:extension-ready", onReady);
    };
  }, []);

  // Consume #sp_payload=... returned by the 1-tap mobile/desktop bookmarklet.
  useEffect(() => {
    if (typeof window === "undefined" || restoring) return;
    const hash = window.location.hash || "";
    if (!hash.includes("sp_payload=")) return;

    const search = new URLSearchParams(window.location.search);
    const handoffToken = search.get("sp_handoff");

    let cancelled = false;
    (async () => {
      try {
        const payload = await decodePortalSyncHash(hash);
        // Strip payload from URL immediately so refreshes don't re-import.
        search.delete("sp_sync");
        search.delete("sp_handoff");
        const cleanQuery = search.toString();
        const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}`;
        window.history.replaceState(null, "", cleanUrl);

        if (!payload || cancelled) return;
        const isCrossContextHandoff = Boolean(handoffToken && handoffToken !== loadSyncKey());
        if (isCrossContextHandoff && handoffToken) {
          // Run handoff independently so a local Safari tab error (e.g. not
          // signed into Skipp inside Safari) cannot drop the PWA's snapshot.
          void submitPortalHandoff(
            handoffToken,
            payload.attendanceHtml,
            payload.marksHtml,
          ).catch((e) => {
            console.warn("Failed to submit portal handoff:", e);
          });
        }
        await importAttendanceHtml(payload.attendanceHtml, payload.marksHtml);
      } catch (e) {
        console.warn("Failed to process portal bookmarklet payload:", e);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [restoring, importAttendanceHtml]);

  const autoImportInFlight = useRef<Promise<void> | null>(null);
  const autoImportAttendance = useCallback(async (req: Credentials): Promise<void> => {
    if (autoImportInFlight.current) {
      return autoImportInFlight.current;
    }

    const task = (async () => {
      try {
        const sp = await autoStudentPortalLogin(req);
        if (sp.attendanceStatus !== "ready" || !sp.attendance) {
          throw new Error(
            sp.attendanceMessage ??
              "The student portal did not return attendance this time.",
          );
        }
        const titles = new Map(
          (snapshot?.timetable.courses ?? []).map((c) => [
            c.code.toUpperCase(),
            c.title,
          ]),
        );
        const override: PortalOverride = {
          attendance: enrichTitles(sp.attendance, titles),
          marks: sp.marksStatus === "ready" ? sp.marks : null,
          reportedPeriod: sp.reportedPeriod,
          sessionCookie: sp.sessionCookie || null,
          fetchedAt: sp.fetchedAt || new Date().toISOString(),
        };
        setPortalAtt(override);
        if (reg) savePortalOverride(reg, override);
        setPortalCreds(req);
        void savePortalCredentials(req);
        portalAuthFailed.current = false;
      } catch (err) {
        if (err instanceof PortalError && err.code === "google_sso_required") {
          setPortalRequiresGoogleSso(true);
        }
        if (err instanceof AuthError && isBadCredentials(err)) {
          portalAuthFailed.current = true;
          clearPortalCredentials();
          setPortalCreds(null);
        }
        throw err;
      }
    })();

    autoImportInFlight.current = task;
    try {
      await task;
    } finally {
      autoImportInFlight.current = null;
    }
  }, [snapshot, reg]);

  const refreshPortalInFlight = useRef<Promise<boolean> | null>(null);
  const refreshPortalAttendance = useCallback(
    async (sessionCookie: string): Promise<boolean> => {
      if (refreshPortalInFlight.current) {
        return refreshPortalInFlight.current;
      }

      const task = (async (): Promise<boolean> => {
        try {
          const sp = await refreshStudentPortal(sessionCookie);
          if (sp.attendanceStatus !== "ready" || !sp.attendance) {
            return false;
          }
          const titles = new Map(
            (snapshot?.timetable.courses ?? []).map((c) => [
              c.code.toUpperCase(),
              c.title,
            ]),
          );
          const override: PortalOverride = {
            attendance: enrichTitles(sp.attendance, titles),
            marks: sp.marksStatus === "ready" ? sp.marks : (portalAtt?.marks ?? null),
            reportedPeriod: sp.reportedPeriod || portalAtt?.reportedPeriod || null,
            sessionCookie: sp.sessionCookie || sessionCookie,
            fetchedAt: sp.fetchedAt || new Date().toISOString(),
          };
          setPortalAtt(override);
          if (reg) savePortalOverride(reg, override);
          return true;
        } catch (err) {
          if (err instanceof SessionExpiredError) {
            setPortalAtt((prev) => {
              if (!prev) return null;
              const updated = { ...prev, sessionCookie: null };
              if (reg) savePortalOverride(reg, updated);
              return updated;
            });
          }
          throw err;
        }
      })();

      refreshPortalInFlight.current = task;
      try {
        return await task;
      } finally {
        refreshPortalInFlight.current = null;
      }
    },
    [snapshot, portalAtt, reg],
  );

  // Silent background refresh (used by focus + pull-to-refresh's stale checks).
  const bgRefreshing = useRef(false);
  const refreshIfStale = useCallback(async () => {
    if (bgRefreshing.current) return;
    const now = Date.now();

    // Mode 1: Logged in via Student Portal
    if (loginSource === "portal" && creds && !inCooldown()) {
      const lastSync = portalAtt?.fetchedAt || snapshot?.fetchedAt;
      const isStaleData = !lastSync || now - Date.parse(lastSync) > 45 * 1000;
      if (!isStaleData) return;

      bgRefreshing.current = true;
      setIsAutoSyncing(true);
      try {
        let succeeded = false;
        if (portalAtt?.sessionCookie) {
          try {
            await refreshPortalAttendance(portalAtt.sessionCookie);
            succeeded = true;
          } catch (sessionErr) {
            console.warn("Session refresh failed, falling back to full portal login:", sessionErr);
          }
        }
        if (!succeeded) {
          const sp = await autoStudentPortalLogin(creds);
          const fresh = synthesizePortalSnapshot(sp, creds.username);
          if (sp.attendanceStatus === "ready" && sp.attendance) {
            const titles = new Map(
              (fresh.timetable.courses ?? []).map((c) => [c.code.toUpperCase(), c.title]),
            );
            const override: PortalOverride = {
              attendance: enrichTitles(sp.attendance, titles),
              marks: sp.marksStatus === "ready" ? sp.marks : null,
              reportedPeriod: sp.reportedPeriod,
              sessionCookie: sp.sessionCookie || null,
              fetchedAt: sp.fetchedAt || new Date().toISOString(),
            };
            setPortalAtt(override);
            const studentReg = fresh.timetable.student.registrationNumber || creds.username;
            savePortalOverride(studentReg, override);
          }
          installSnapshot(fresh);
          void saveSnapshot(fresh);
        }
      } catch (e) {
        noteFailure(e);
      } finally {
        setIsAutoSyncing(false);
        bgRefreshing.current = false;
      }
      return;
    }

    // Mode 2: Logged in via Academia
    const isAcademiaStale = snapshot ? isStale(snapshot.fetchedAt) : false;
    const isPortalStale = portalAtt?.fetchedAt
      ? now - Date.parse(portalAtt.fetchedAt) > 45 * 1000
      : true;

    const needsAcademia = creds && isAcademiaStale && !inCooldown();
    const needsPortal =
      (portalAtt !== null || (snapshot && snapshot.attendanceStatus !== "ready")) &&
      isPortalStale;

    if (!needsAcademia && !needsPortal) return;

    bgRefreshing.current = true;
    try {
      if (needsPortal) {
        setIsAutoSyncing(true);
        try {
          let succeeded = false;
          const extResult = await syncWithExtension(false);
          if (extResult === "synced") {
            succeeded = true;
          }
          if (!succeeded && portalAtt?.sessionCookie) {
            try {
              await refreshPortalAttendance(portalAtt.sessionCookie);
              succeeded = true;
            } catch (portalErr) {
              console.warn("Portal session refresh failed:", portalErr);
            }
          }
          if (!succeeded && !portalRequiresGoogleSso) {
            const pCreds = await getPortalCredentials();
            if (pCreds) {
              await autoImportAttendance(pCreds);
            }
          }
        } finally {
          setIsAutoSyncing(false);
        }
      }

      if (needsAcademia && creds) {
        const fresh = await fetchSnapshot(creds);
        installSnapshot(fresh);
        void saveSnapshot(fresh);
      }
    } catch (e) {
      noteFailure(e);
    } finally {
      bgRefreshing.current = false;
    }
  }, [creds, snapshot, loginSource, installSnapshot, portalAtt, getPortalCredentials, autoImportAttendance, refreshPortalAttendance, syncWithExtension, portalRequiresGoogleSso]);

  // Refresh when the app is reopened / brought back to the foreground, if the
  // cached data has gone stale, so a class update shows up without any manual
  // action.
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === "visible") void refreshIfStale();
    };
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshIfStale]);

  // Periodic background check every 2.5 minutes when app remains open
  useEffect(() => {
    const interval = setInterval(() => {
      void refreshIfStale();
    }, 2.5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [refreshIfStale]);

  // Silently sync with the portal in the background if academia is down
  // or the user is using portal attendance, and credentials are available.
  useEffect(() => {
    if (!snapshot) return;
    
    // Skip if we recently synced portal (within the last 45 seconds)
    const lastSync = portalAtt?.fetchedAt || snapshot.fetchedAt;
    if (lastSync && (Date.now() - Date.parse(lastSync) < 45 * 1000)) return;

    if (hasAttemptedSilentSync.current) return;
    hasAttemptedSilentSync.current = true;

    let isMounted = true;
    const silentSync = async () => {
      try {
        if (loginSource === "portal" && creds) {
          setIsAutoSyncing(true);
          let succeeded = false;
          if (portalAtt?.sessionCookie && isMounted) {
            try {
              await refreshPortalAttendance(portalAtt.sessionCookie);
              succeeded = true;
            } catch (sessionErr) {
              console.warn("Session refresh failed, falling back to full portal login:", sessionErr);
            }
          }
          if (!succeeded && isMounted) {
            const sp = await autoStudentPortalLogin(creds);
            if (isMounted) {
              const fresh = synthesizePortalSnapshot(sp, creds.username);
              if (sp.attendanceStatus === "ready" && sp.attendance) {
                const titles = new Map(
                  (fresh.timetable.courses ?? []).map((c) => [c.code.toUpperCase(), c.title]),
                );
                const override: PortalOverride = {
                  attendance: enrichTitles(sp.attendance, titles),
                  marks: sp.marksStatus === "ready" ? sp.marks : null,
                  reportedPeriod: sp.reportedPeriod,
                  sessionCookie: sp.sessionCookie || null,
                  fetchedAt: sp.fetchedAt || new Date().toISOString(),
                };
                setPortalAtt(override);
                const studentReg = fresh.timetable.student.registrationNumber || creds.username;
                savePortalOverride(studentReg, override);
              }
              installSnapshot(fresh);
              void saveSnapshot(fresh);
            }
          }
          return;
        }

        // Academia mode with portal override
        let succeeded = false;
        const extResult = await syncWithExtension(false);
        if (extResult === "synced") {
          succeeded = true;
        }
        if (!succeeded && portalAtt?.sessionCookie && isMounted) {
          try {
            setIsAutoSyncing(true);
            await refreshPortalAttendance(portalAtt.sessionCookie);
            succeeded = true;
          } catch (sessionErr) {
            console.warn("Portal session refresh failed:", sessionErr);
          }
        }
        if (!succeeded && !portalRequiresGoogleSso && isMounted) {
          const pCreds = await getPortalCredentials();
          if (pCreds && isMounted) {
            setIsAutoSyncing(true);
            await autoImportAttendance(pCreds);
          }
        }
      } catch (e) {
        console.error("Background portal sync failed:", e);
      } finally {
        if (isMounted) setIsAutoSyncing(false);
      }
    };
    
    void silentSync();
    return () => { isMounted = false; };
  }, [snapshot, creds, loginSource, portalAtt?.fetchedAt, portalAtt?.sessionCookie, autoImportAttendance, getPortalCredentials, refreshPortalAttendance, installSnapshot, syncWithExtension, portalRequiresGoogleSso]);

  // Drop the imported attendance and go back to academia (which may still be
  // gated). The escape hatch for when academia recovers but the app is showing
  // stale portal data, or the student simply wants it gone.
  const clearImportedAttendance = useCallback(() => {
    setPortalAtt(null);
    if (reg) clearPortalOverride(reg);
  }, [reg]);

  // Stable across renders. It used to be rebuilt inside the value memo, so its
  // identity changed whenever anything in the session did, including the
  // `refreshing` flag it sets itself. PullToRefresh depends on it, so the pull
  // handler was being unregistered and re-registered during its own refresh.
  const refresh = useCallback(async (force = false): Promise<RefreshOutcome> => {
    const now = Date.now();
    const academiaRecent = !force && !!snapshot?.fetchedAt && (now - Date.parse(snapshot.fetchedAt) < MANUAL_MIN_MS);
    const portalRecent = !force && !!portalAtt?.fetchedAt && (now - Date.parse(portalAtt.fetchedAt) < MANUAL_MIN_MS);

    if (inCooldown()) return "cooldown";
    if (academiaRecent && (portalAtt === null || portalRecent)) {
      return "fresh";
    }

    setRefreshing(true);
    let updatedAnything = false;
    let authFailed = false;

    try {
      const academiaReady = snapshot?.attendanceStatus === "ready" && !!snapshot?.attendance;
      const isPortalPrimary = loginSource === "portal" || !academiaReady || portalAtt !== null;

      // 1. If user is logged in via student portal directly
      if (loginSource === "portal" && creds) {
        if (!portalRecent || force) {
          let succeeded = false;
          if (portalAtt?.sessionCookie) {
            try {
              await refreshPortalAttendance(portalAtt.sessionCookie);
              succeeded = true;
              updatedAnything = true;
            } catch (sessionErr) {
              console.warn("Session refresh failed during manual refresh, doing full login:", sessionErr);
            }
          }
          if (!succeeded) {
            const sp = await autoStudentPortalLogin(creds);
            const fresh = synthesizePortalSnapshot(sp, creds.username);
            if (sp.attendanceStatus === "ready" && sp.attendance) {
              const titles = new Map(
                (fresh.timetable.courses ?? []).map((c) => [c.code.toUpperCase(), c.title]),
              );
              const override: PortalOverride = {
                attendance: enrichTitles(sp.attendance, titles),
                marks: sp.marksStatus === "ready" ? sp.marks : null,
                reportedPeriod: sp.reportedPeriod,
                sessionCookie: sp.sessionCookie || null,
                fetchedAt: sp.fetchedAt || new Date().toISOString(),
              };
              setPortalAtt(override);
              const studentReg = fresh.timetable.student.registrationNumber || creds.username;
              savePortalOverride(studentReg, override);
            }
            installSnapshot(fresh);
            void saveSnapshot(fresh);
            updatedAnything = true;
          }
        }
      } else {
        // 1. If portal is primary for attendance, sync portal first!
        if (isPortalPrimary && (!portalRecent || force)) {
          let portalSynced = false;
          const extStatus = await syncWithExtension(false);
          if (extStatus === "synced") {
            portalSynced = true;
            updatedAnything = true;
          }

          if (!portalSynced && portalAtt?.sessionCookie) {
            try {
              await refreshPortalAttendance(portalAtt.sessionCookie);
              portalSynced = true;
              updatedAnything = true;
            } catch (sessionErr) {
              console.error("Portal session refresh failed during manual refresh:", sessionErr);
            }
          }

          if (!portalSynced && !portalRequiresGoogleSso) {
            const pCreds = await getPortalCredentials();
            if (pCreds) {
              try {
                await autoImportAttendance(pCreds);
                portalSynced = true;
                updatedAnything = true;
              } catch (portalErr) {
                console.error("Portal attendance sync during refresh failed:", portalErr);
                if (portalErr instanceof AuthError && isBadCredentials(portalErr)) {
                  authFailed = true;
                }
              }
            }
          }

          if (!portalSynced) {
            window.dispatchEvent(new CustomEvent("skipp:request-portal-login"));
          }
        }

        // 2. Refresh academia if creds exist
        if (creds && (!academiaRecent || force) && !inCooldown()) {
          try {
            const fresh = await fetchSnapshot(creds);
            installSnapshot(fresh);
            void saveSnapshot(fresh);
            updatedAnything = true;
          } catch (acadErr) {
            console.warn("Academia refresh soft fail during refresh:", acadErr);
            if (!updatedAnything) {
              noteFailure(acadErr);
            }
          }
        }

        // 3. If academia was primary but failed or didn't return attendance, sync portal as backup
        if (!isPortalPrimary && (!updatedAnything || snapshot?.attendanceStatus !== "ready")) {
          const pCreds = await getPortalCredentials();
          if (pCreds && (!portalRecent || force)) {
            try {
              await autoImportAttendance(pCreds);
              updatedAnything = true;
            } catch (portalErr) {
              console.error("Secondary portal attendance sync during refresh failed:", portalErr);
            }
          }
        }
      }

      if (updatedAnything) return "updated";
      if (authFailed) return "failed";
      if (!academiaRecent || (portalAtt !== null && !portalRecent)) {
        return "failed";
      }
      return "fresh";
    } catch (e) {
      noteFailure(e);
      return e instanceof AuthError ? "cooldown" : "failed";
    } finally {
      setRefreshing(false);
    }
  }, [creds, portalCreds, snapshot, loginSource, installSnapshot, portalAtt, getPortalCredentials, autoImportAttendance, refreshPortalAttendance, syncWithExtension, portalRequiresGoogleSso]);

  // The attendance and marks actually on screen, and where they came from.
  // Its own memo so the update detector below can watch exactly this and
  // nothing else.
  const shown = useMemo(() => {
    // The imported portal override takes precedence when present, since the
    // student explicitly linked their student portal credentials or imported
    // attendance. If cleared, it falls back cleanly to academia.
    const academiaReady =
      snapshot?.attendanceStatus === "ready" && !!snapshot.attendance;
    const usePortal = portalAtt !== null;

    // Marks likewise: prefer portal marks if present, else academia.
    const academiaMarksReady =
      snapshot?.marksStatus === "ready" && !!snapshot.marks;
    const usePortalMarks = portalAtt?.marks != null;

    // The portal's marks table has no course-name column, so imported marks
    // arrive with an empty title and the app printed the course CODE where the
    // subject name belongs. Academia's own course list is the name everywhere
    // else in Skipp, so it supplies them here too, matched by code.
    const portalMarks = usePortalMarks ? portalAtt.marks : null;
    const courseTitles = new Map(
      (snapshot?.timetable.courses ?? []).map((c) => [
        c.code.toUpperCase(),
        c.title,
      ]),
    );
    return {
      usePortal,
      usePortalMarks,
      attendance: usePortal ? portalAtt.attendance : (snapshot?.attendance ?? null),
      attendanceSource: (usePortal ? "portal" : academiaReady ? "academia" : null) as
        | "academia"
        | "portal"
        | null,
      marks: portalMarks
        ? enrichMarkTitles(portalMarks, courseTitles)
        : snapshot?.marks
          ? enrichMarkTitles(snapshot.marks, courseTitles)
          : null,
      marksSource: (usePortalMarks ? "portal" : academiaMarksReady ? "academia" : null) as
        | "academia"
        | "portal"
        | null,
    };
  }, [snapshot, portalAtt]);

  const value = useMemo<SessionValue>(() => {
    const sectionState = (s: SectionStatus | undefined): SectionState =>
      creds && !snapshot ? "loading" : (s ?? "loading");
    const { usePortal, usePortalMarks } = shown;

    return {
      creds,
      portalCreds,
      student: snapshot?.timetable.student ?? null,
      timetable: snapshot?.timetable ?? null,
      attendingDayOrders: attendingOnly(
        snapshot?.timetable.dayOrders ?? [],
        optionalCourses,
      ),
      attendance: shown.attendance,
      attendanceState: usePortal
        ? "ready"
        : sectionState(snapshot?.attendanceStatus),
      attendanceMessage: usePortal ? null : (snapshot?.attendanceMessage ?? null),
      attendanceSource: shown.attendanceSource,
      reportedPeriod: usePortal ? (portalAtt?.reportedPeriod ?? null) : null,
      canImportAttendance: true, // we can always try to import via OCR
      importAttendance,
      importAttendanceHtml,
      applyPortalSnapshot,
      extensionInstalled,
      portalRequiresGoogleSso,
      syncWithExtension,
      autoImportAttendance,
      clearImportedAttendance,
      portalAtt,
      marks: shown.marks,
      marksState: usePortalMarks ? "ready" : sectionState(snapshot?.marksStatus),
      marksMessage: usePortalMarks ? null : (snapshot?.marksMessage ?? null),
      marksSource: shown.marksSource,
      fetchedAt: usePortal
        ? (portalAtt?.fetchedAt ?? snapshot?.fetchedAt ?? null)
        : (snapshot?.fetchedAt ?? null),
      isAuthed: creds != null,
      loginSource,
      restoring,
      refreshing,
      isAutoSyncing,
      customClasses,
      addCustomClass(c) {
        const next = [...customClasses, { ...c, id: newCustomId() }];
        setCustomClasses(next);
        if (reg) saveCustomClasses(reg, next);
      },
      removeCustomClass(id) {
        const next = customClasses.filter((c) => c.id !== id);
        setCustomClasses(next);
        if (reg) saveCustomClasses(reg, next);
      },
      attendanceChanges,
      optionalCourses,
      toggleOptional(dayOrder, code, isLab, covers) {
        const grid = snapshot?.timetable.dayOrders ?? [];
        // One key per real period the row stands for. An ordinary row is one
        // period; a merged lab row is its whole run, so a lab stays a single
        // decision while two theory hours are now independent.
        const keys = covers.map((startMin) =>
          optionalKey(dayOrder, code, isLab, startMin),
        );
        const dayKey = `${dayOrder ?? "?"}::${code}::${isLab ? "lab" : "th"}`;
        let next: string[];

        if (keys.every((k) => optionalCourses.includes(k))) {
          next = optionalCourses.filter((c) => !keys.includes(c));
        } else if (optionalCourses.includes(dayKey)) {
          // Written before periods were addressable, and it meant every hour of
          // this course on this day. Spell the rest out before removing one, or
          // the catch-all still in the list would swallow the removal.
          next = [
            ...optionalCourses.filter((c) => c !== dayKey),
            ...optionalKeysForDayOrder(grid, dayOrder, code, isLab).filter(
              (k) => !keys.includes(k),
            ),
          ];
        } else if (optionalCourses.includes(code)) {
          // A legacy bare code meant "this course, everywhere". Unmarking one
          // class of it has to write the rest down explicitly first, or the
          // single removal would be swallowed by the catch-all still sitting
          // in the list.
          next = [
            ...optionalCourses.filter((c) => c !== code),
            ...optionalKeysForCourse(grid, code).filter((k) => !keys.includes(k)),
          ];
        } else {
          next = [...optionalCourses, ...keys.filter((k) => !optionalCourses.includes(k))];
        }

        setOptionalCourses(next);
        if (reg) saveOptionalCourses(reg, next);
      },
      displayName: customName || officialFirst || "there",
      setDisplayName(name) {
        const trimmed = name.trim();
        // Saving a name identical to the portal's creates an override that
        // does nothing except outlive the account it was typed on, which is
        // how one student ended up greeted by another student's name.
        const custom = trimmed && trimmed !== officialFirst ? trimmed : "";
        setCustomName(custom || null);
        if (reg) saveDisplayName(reg, custom);
      },
      async login(next) {
        const snap = await fetchSnapshot(next);
        setLoginSource("academia");
        saveLoginMode("academia");
        setCreds(next);
        installSnapshot(snap);
        void saveCredentials(next);
        void saveSnapshot(snap);
      },
      async loginPortal(next, manual) {
        let sp: StudentPortalSnapshot;
        if (manual) {
          sp = await submitStudentPortalLogin({
            username: next.username,
            password: next.password,
            captcha: manual.captcha,
            sessionCookie: manual.sessionCookie,
            domainField: manual.domainField,
            captchaField: manual.captchaField,
            randomDelim: manual.randomDelim,
            honeypotField: manual.honeypotField,
            nonce: manual.nonce,
            secureToken: manual.secureToken,
            pageLoadTime: manual.pageLoadTime ?? Date.now() / 1000,
          });
        } else {
          sp = await autoStudentPortalLogin(next);
        }
        const snap = synthesizePortalSnapshot(sp, next.username);
        setLoginSource("portal");
        saveLoginMode("portal");
        setCreds(next);
        installSnapshot(snap);
        void saveCredentials(next);
        void saveSnapshot(snap);
        void savePortalCredentials(next);

        if (sp.attendanceStatus === "ready" && sp.attendance) {
          const titles = new Map(
            (snap.timetable.courses ?? []).map((c) => [
              c.code.toUpperCase(),
              c.title,
            ]),
          );
          const override: PortalOverride = {
            attendance: enrichTitles(sp.attendance, titles),
            marks: sp.marksStatus === "ready" ? sp.marks : null,
            reportedPeriod: sp.reportedPeriod,
            sessionCookie: sp.sessionCookie || null,
            fetchedAt: sp.fetchedAt || new Date().toISOString(),
          };
          setPortalAtt(override);
          const rNum = snap.timetable.student.registrationNumber;
          if (rNum) savePortalOverride(rNum, override);
        }
      },
      refresh,
      logout() {
        forgetUpdates(reg);
        setCreds(null);
        setPortalCreds(null);
        setSnapshot(null);
        clearCredentials();
        clearPortalCredentials();
        clearLoginMode();
        clearSnapshot();
        hasAttemptedSilentSync.current = false;
      },
    };
  }, [
    installSnapshot,
    creds,
    portalCreds,
    snapshot,
    loginSource,
    restoring,
    refreshing,
    customClasses,
    optionalCourses,
    attendanceChanges,
    customName,
    officialFirst,
    reg,
    refresh,
    portalAtt,
    importAttendance,
    importAttendanceHtml,
    applyPortalSnapshot,
    extensionInstalled,
    portalRequiresGoogleSso,
    syncWithExtension,
    autoImportAttendance,
    clearImportedAttendance,
    shown,
  ]);

  // What moved since the student last looked, from whichever portal is on
  // screen. Watching the EFFECTIVE numbers rather than hooking each place data
  // arrives (an academia refresh, a portal refresh, an import, a rehydrate) is
  // what makes the student portal path count: it never passes through
  // `installSnapshot`. The detector moves its own baseline as it reports, so
  // re-running on an identical object finds nothing.
  //
  // Read from `shown`, not from `value`: the context value carries callbacks
  // that touch refs, and the compiler lint (rightly) refuses to let render
  // read through it.
  useEffect(() => {
    if (!reg) return;
    const found = detectUpdates({
      reg,
      attendance: shown.attendance,
      attendanceSource: shown.attendanceSource,
      marks: shown.marks,
      marksSource: shown.marksSource,
    });
    void notifyUpdates(found);
  }, [reg, shown]);

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used within <SessionProvider>");
  return ctx;
}

/** "NIKHIL" becomes "Nikhil"; anything already mixed-case is left alone. */
function titleCase(name: string): string {
  if (!name || name !== name.toUpperCase()) return name;
  return name[0] + name.slice(1).toLowerCase();
}
