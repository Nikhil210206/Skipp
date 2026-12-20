"""Skipp backend: FastAPI scraper for the SRM academia portal.

Routes: /health, POST /refresh (the one the app uses), plus the single-section
/timetable, /attendance and /marks, and POST /feedback.

Security (non-negotiable): the password is never written to disk, a database,
or a log. It lives in memory for the duration of one request only, on the
`LoginRequest` model, and the authenticated session is closed before we
return. The net id (on a successful sign-in, see `_login_or_4xx`) and the
student's name (once the timetable page parses, in `/timetable` and
`/refresh`) are logged to stdout, which the platform surfaces as ephemeral
runtime logs and never persists to a database.

`/feedback` is the one route that carries no credentials at all: it neither
signs in nor touches the portal, it forwards a message the student wrote to a
webhook and keeps nothing.
"""
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

import logging
import os
import re
import time
from datetime import datetime, timezone
from typing import Optional

from core.audit import record_activity, render_activity_html, get_activity_history
from core.client import (
    TimeBudgetExceeded,
    PAGE_ACADEMIC_PLANNER,
    PAGE_ATTENDANCE,
    PAGE_TIMETABLE,
    PAGE_UNIFIED_TIMETABLE,
)
from core.feedback import (
    FeedbackDeliveryFailed,
    FeedbackNotConfigured,
    deliver as deliver_feedback,
)
from core.student_portal import looks_signed_out as sp_looks_signed_out
from models.student_portal import (
    StudentPortalHandoffRequest,
    StudentPortalHandoffStatus,
    StudentPortalParseRequest,
    StudentPortalSnapshot,
)
from services.sp_attendance import (
    AttendanceUnavailable as SPAttendanceUnavailable,
    parse_attendance as parse_sp_attendance,
    reported_period as sp_reported_period,
)
from services.sp_marks import (
    MarksUnavailable as SPMarksUnavailable,
    parse_marks as parse_sp_marks,
)
from services.sp_timetable import parse_sp_timetable
from core.session import (
    AppSessionError,
    CaptchaRequired,
    SignInLimitReached,
    InvalidCredentials,
    PageError,
    PageInaccessible,
    PageNotFound,
    PortalError,
    UserNotFound,
    login,
)
from datetime import datetime, timezone

from models.attendance import Attendance
from models.feedback import FeedbackRequest
from models.marks import Marks
from models.schedule import CalendarDay
from models.snapshot import Snapshot
from models.timetable import Timetable
from services.academic_planner import parse_planner, semester_anchor
from services.attendance import AttendanceUnavailable, parse_attendance
from services.creator import PageEmptyError
from services.marks import MarksUnavailable, parse_marks
from services.schedule import build_day_orders
from services.timetable import parse_timetable
from services.unified_timetable import parse_unified_timetable


# Logging configuration: clean info logs for Skipp, silence noisy 3rd-party loggers
logging.basicConfig(level=logging.INFO)
log = logging.getLogger("skipp.api")

for noisy_logger in (
    "httpx",
    "httpcore",
    "urllib3",
    "ddddocr",
    "onnxruntime",
    "watchfiles",
):
    logging.getLogger(noisy_logger).setLevel(logging.WARNING)

# Attendance and marks both render on the attendance page; marks appears once
# the university publishes internal assessments.
PAGE_MARKS = PAGE_ATTENDANCE

app = FastAPI(title="Skipp API", version="0.0.1")

# CORS. In dev the frontend runs on :3000, on localhost or a LAN IP (so a phone
# on the same Wi-Fi can reach it). In production the deployed origin is named
# explicitly in SKIPP_ALLOWED_ORIGINS (comma separated), because the dev regex
# only matches http:// and would reject the real https:// site.
DEV_ORIGIN_RE = (
    r"http://(localhost|127\.0\.0\.1|"
    r"(?:192\.168|10|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+):3000"
)
_named = [
    o.strip().rstrip("/")
    for o in os.environ.get("SKIPP_ALLOWED_ORIGINS", "").split(",")
    if o.strip()
]
_allowed = list(_named)
if "https://sp.srmist.edu.in" not in _allowed:
    _allowed.append("https://sp.srmist.edu.in")

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed,
    # Dropped in production: a deployment that names its origins should not also
    # accept every LAN address. Keyed on what the ENVIRONMENT named, not on the
    # final list: the portal origin above is always appended, so testing the
    # list switched the dev regex off everywhere and local dev got a 400 on
    # every preflight from localhost:3000.
    allow_origin_regex=None if _named else DEV_ORIGIN_RE,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class LoginRequest(BaseModel):
    """Credentials for a single scrape request. Never persisted."""

    username: str = Field(description="SRM net id or full email")
    password: str = Field(repr=False)


@app.get("/health")
def health() -> dict:
    """Liveness probe, plus the CORS config the process actually loaded.

    Origins are not secret (they are echoed in Access-Control-Allow-Origin on
    every successful preflight), and having the deployment state visible turns
    "why is CORS failing" from guesswork into one request. Nothing else about
    the environment is exposed.
    """
    return {
        "status": "ok",
        "service": "skipp-api",
        "version": os.environ.get("RENDER_GIT_COMMIT", "0.0.2"),
        "allowedOrigins": _allowed,
        "devOriginRegexActive": not _named,
    }


# --- Abuse limits ------------------------------------------------------------
#
# Every request here spends a real Zoho sign-in against a real student's daily
# cap, so an unthrottled endpoint is not merely a load problem: anyone who knows
# the URL can burn a stranger's access to their own attendance, and the typed
# `user_not_found` / `wrong_password` replies make it a Net ID oracle while they
# are at it. CORS does not help, it restrains browsers and not curl.
#
# This is a floor, not a fix. Fluid Compute reuses instances so the counters do
# survive between requests, but they are per instance and reset on a cold start.
# The real answer is a shared secret in front or a KV backed limiter; until that
# is decided, this makes casual scripted abuse expensive without touching the
# normal path (a student signs in far below these numbers).

_RATE: dict[str, list[float]] = {}
_PER_IP_PER_HOUR = 20
_PER_ACCOUNT_PER_HOUR = 10
#: Feedback spends no sign-in, so it is not rationed against anyone's portal
#: cap. It is still a route that puts a stranger's text in front of a person,
#: so it gets a ceiling of its own: enough for somebody with several things to
#: say, far short of a script filling the channel.
_FEEDBACK_PER_IP_PER_HOUR = 8
_WINDOW = 3600.0


def _client_ip(request: Request) -> str:
    """The caller, as far as the platform will tell us.

    `x-forwarded-for` is a chain and only the FIRST entry is the origin client;
    taking the last would let a caller append their own and rotate it freely.
    """
    fwd = request.headers.get("x-forwarded-for", "")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _rate_check(request: Request, username: str) -> None:
    """Refuse when one caller, or one account, is being hammered."""
    now = time.monotonic()
    for key, ceiling in (
        (f"ip:{_client_ip(request)}", _PER_IP_PER_HOUR),
        # Lowercased so casing cannot be used to multiply the allowance.
        (f"acct:{username.strip().lower()}", _PER_ACCOUNT_PER_HOUR),
    ):
        hits = [t for t in _RATE.get(key, []) if now - t < _WINDOW]
        if len(hits) >= ceiling:
            raise _fail(
                429,
                "captcha",
                "Too many sign-in attempts. Wait a while and try again.",
            )
        hits.append(now)
        _RATE[key] = hits
    _prune(now)


def _prune(now: float) -> None:
    """Drop keys nobody is using.

    Unbounded growth would be its own denial of service on a long lived
    instance. Called by every limiter, not just the sign-in one, so a route
    that is never signed into cannot fill the table on its own.
    """
    if len(_RATE) > 2048:
        for k in [k for k, v in _RATE.items() if not v or now - v[-1] > _WINDOW]:
            _RATE.pop(k, None)


def _feedback_rate_check(request: Request) -> None:
    """Refuse when one caller is filling the feedback channel."""
    now = time.monotonic()
    key = f"fb:{_client_ip(request)}"
    hits = [t for t in _RATE.get(key, []) if now - t < _WINDOW]
    if len(hits) >= _FEEDBACK_PER_IP_PER_HOUR:
        raise _fail(
            429,
            "too_many",
            "That is a lot of feedback for one hour. Send the rest later.",
        )
    hits.append(now)
    _RATE[key] = hits
    _prune(now)


@app.exception_handler(TimeBudgetExceeded)
def _slow_portal(_: Request, exc: TimeBudgetExceeded) -> JSONResponse:
    """The portal outran our wall-clock budget, so we stopped on our own terms.

    504 rather than 500: nothing is broken and nothing the student typed is
    wrong. The session was logged out on the way down, so retrying is safe.
    """
    return JSONResponse(
        status_code=504,
        content={
            "detail": {
                "code": "slow_portal",
                "message": str(exc) or "The portal took too long to answer.",
            }
        },
    )


def _fail(status: int, code: str, message: str) -> HTTPException:
    """
    Errors carry a machine-readable code beside the prose.

    CAPTCHA and the daily sign-in cap are both 429 but need completely different
    advice, and matching on the message text would break the moment the wording
    changes.
    """
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def _login_or_4xx(
    req: LoginRequest,
    action: str = "Academia Login",
    ip: str = "unknown",
    t0: float = 0.0,
):
    """Authenticate, mapping login failures to clean HTTP errors.

    Logs student activity and outcome cleanly to stdout and activity history.
    Never stores or logs passwords.
    """
    try:
        session = login(req.username, req.password)
    except UserNotFound as e:
        record_activity(
            action=action,
            username=req.username,
            status="USER_NOT_FOUND",
            status_code=404,
            details="User not found on portal",
            duration_s=time.monotonic() - t0 if t0 else 0.0,
            ip=ip,
        )
        raise _fail(404, "user_not_found", str(e)) from e
    except InvalidCredentials as e:
        record_activity(
            action=action,
            username=req.username,
            status="WRONG_PASSWORD",
            status_code=401,
            details="Invalid username or password",
            duration_s=time.monotonic() - t0 if t0 else 0.0,
            ip=ip,
        )
        raise _fail(401, "wrong_password", str(e)) from e
    except CaptchaRequired as e:
        record_activity(
            action=action,
            username=req.username,
            status="CAPTCHA_REQUIRED",
            status_code=429,
            details="Captcha required by portal",
            duration_s=time.monotonic() - t0 if t0 else 0.0,
            ip=ip,
        )
        raise _fail(429, "captcha", str(e)) from e
    except SignInLimitReached as e:
        record_activity(
            action=action,
            username=req.username,
            status="SIGNIN_LIMIT",
            status_code=429,
            details="Daily sign-in limit reached on portal",
            duration_s=time.monotonic() - t0 if t0 else 0.0,
            ip=ip,
        )
        raise _fail(429, "signin_limit", str(e)) from e
    except PortalError as e:
        record_activity(
            action=action,
            username=req.username,
            status="PORTAL_ERROR",
            status_code=502,
            details=str(e),
            duration_s=time.monotonic() - t0 if t0 else 0.0,
            ip=ip,
        )
        raise _fail(502, "portal", str(e)) from e
    return session


@app.post("/timetable", response_model=Timetable)
def timetable(req: LoginRequest, request: Request) -> Timetable:
    """Log in and return courses + day-order schedules + semester calendar.

    All three pages are fetched in one session. The day-order enrichment is
    best-effort: if the unified time table or planner can't be fetched/parsed,
    we still return the course list (empty dayOrders/calendar).
    """
    t0 = time.monotonic()
    ip = _client_ip(request)
    _rate_check(request, req.username)
    session = _login_or_4xx(req, action="Academia Timetable", ip=ip, t0=t0)
    try:
        tt = parse_timetable(session.fetch_page(PAGE_TIMETABLE))
        _enrich_with_day_orders(session, tt)
        record_activity(
            action="Academia Timetable",
            username=req.username,
            student_name=tt.student.name if tt.student else None,
            section=tt.student.section if tt.student else None,
            status="SUCCESS",
            status_code=200,
            details=f"{len(tt.courses)} courses",
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        return tt
    except PageEmptyError as e:
        record_activity(
            action="Academia Timetable",
            username=req.username,
            status="PAGE_EMPTY",
            status_code=502,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=502, detail=str(e)) from e
    except PageNotFound as e:
        record_activity(
            action="Academia Timetable",
            username=req.username,
            status="PAGE_NOT_FOUND",
            status_code=404,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=404, detail=str(e)) from e
    except (AppSessionError, PageError) as e:
        record_activity(
            action="Academia Timetable",
            username=req.username,
            status="PAGE_ERROR",
            status_code=502,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=502, detail=str(e)) from e
    finally:
        session.close()


@app.post("/refresh", response_model=Snapshot)
def refresh(req: LoginRequest, request: Request) -> Snapshot:
    """Everything from ONE login: timetable + attendance + marks.

    This is the endpoint the app should use: a whole browsing session costs a
    single Zoho sign-in (which is daily-capped). Only a timetable failure is
    fatal; attendance/marks each carry their own status (ready/gated/error).
    """
    t0 = time.monotonic()
    ip = _client_ip(request)
    _rate_check(request, req.username)
    session = _login_or_4xx(req, action="Academia Refresh", ip=ip, t0=t0)
    try:
        tt = parse_timetable(session.fetch_page(PAGE_TIMETABLE))
        _enrich_with_day_orders(session, tt)

        att, att_status, att_msg = _try_section(
            lambda: parse_attendance(session.fetch_page(PAGE_ATTENDANCE)),
            _GATED_MSG,
        )
        marks, marks_status, marks_msg = _try_section(
            lambda: parse_marks(session.fetch_page(PAGE_MARKS)),
            _MARKS_GATED_MSG,
        )
        if marks:  # the marks table has no title column, fill from the timetable
            titles = {c.code: c.title for c in tt.courses}
            for s in marks.subjects:
                s.title = titles.get(s.code, s.code)

        details = f"{len(tt.courses)} courses, Att: {att_status.upper()}, Marks: {marks_status.upper()}"
        record_activity(
            action="Academia Refresh",
            username=req.username,
            student_name=tt.student.name if tt.student else None,
            section=tt.student.section if tt.student else None,
            status="SUCCESS",
            status_code=200,
            details=details,
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        return Snapshot(
            timetable=tt,
            attendance=att,
            attendance_status=att_status,
            attendance_message=att_msg,
            marks=marks,
            marks_status=marks_status,
            marks_message=marks_msg,
            fetched_at=datetime.now(timezone.utc).isoformat(),
        )
    except PageEmptyError as e:
        record_activity(
            action="Academia Refresh",
            username=req.username,
            status="PAGE_EMPTY",
            status_code=502,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=502, detail=str(e)) from e
    except PageNotFound as e:
        record_activity(
            action="Academia Refresh",
            username=req.username,
            status="PAGE_NOT_FOUND",
            status_code=404,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=404, detail=str(e)) from e
    except (AppSessionError, PageError) as e:
        record_activity(
            action="Academia Refresh",
            username=req.username,
            status="PAGE_ERROR",
            status_code=502,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=502, detail=str(e)) from e
    finally:
        session.close()


def _try_section(fetch, gated_msg: str) -> tuple:
    """Run a section fetch, mapping gated/failed states to a status tuple.

    Returns (data_or_None, status, message). It never raises: a gated or broken
    section must not sink the whole snapshot.
    """
    try:
        return fetch(), "ready", None
    except TimeBudgetExceeded:
        # Not a section failure. Carrying on would spend the little time left
        # on calls that must also fail, and return a hollow 200 while doing it.
        raise
    except (PageInaccessible, AttendanceUnavailable, MarksUnavailable):
        return None, "gated", gated_msg
    except (PageNotFound, AppSessionError, PageEmptyError, PageError) as e:
        return None, "error", str(e)
    except Exception as e:  # noqa: BLE001  (a parser bug is non-fatal)
        log.warning("section fetch failed: %s", e)
        return None, "error", "Couldn't load this section."


def _enrich_with_day_orders(session, tt: Timetable) -> None:
    """Add day-order schedules + calendar to a parsed Timetable, best-effort."""
    try:
        grid = parse_unified_timetable(session.fetch_page(PAGE_UNIFIED_TIMETABLE))
        tt.day_orders = build_day_orders(tt.courses, grid)
    except TimeBudgetExceeded:
        raise
    except Exception as e:  # noqa: BLE001  (enrichment must never fail the call)
        log.warning("day-order enrichment failed: %s", e)
    try:
        from services.academic_calendar_data import CALENDAR_DATA
        tt.calendar = [CalendarDay(**d) for d in CALENDAR_DATA]
    except Exception as e:  # noqa: BLE001
        log.warning("calendar enrichment failed: %s", e)


@app.post("/attendance", response_model=Attendance)
def attendance(req: LoginRequest, request: Request) -> Attendance:
    """Log in and return attendance + the bunk predictor.

    The `My_Attendance` page is admin-gated at semester start; until it's live
    we return a clean 503. Once populated, the parser runs automatically.
    """
    t0 = time.monotonic()
    ip = _client_ip(request)
    _rate_check(request, req.username)
    session = _login_or_4xx(req, action="Academia Attendance", ip=ip, t0=t0)
    try:
        raw = session.fetch_page(PAGE_ATTENDANCE)
        att = parse_attendance(raw)
        record_activity(
            action="Academia Attendance",
            username=req.username,
            status="SUCCESS",
            status_code=200,
            details=f"{len(att.subjects)} subjects",
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        return att
    except (PageInaccessible, AttendanceUnavailable) as e:
        record_activity(
            action="Academia Attendance",
            username=req.username,
            status="GATED",
            status_code=503,
            details="Attendance is gated",
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=503, detail=_GATED_MSG) from e
    except PageNotFound as e:
        record_activity(
            action="Academia Attendance",
            username=req.username,
            status="NOT_FOUND",
            status_code=404,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=404, detail=str(e)) from e
    except (AppSessionError, PageEmptyError, PageError) as e:
        raise HTTPException(status_code=502, detail=str(e)) from e
    finally:
        session.close()


@app.post("/marks", response_model=Marks)
def marks(req: LoginRequest, request: Request) -> Marks:
    """Log in and return internal marks per subject.

    Marks publish onto the attendance page once assessments happen; until then
    this returns a clean 503, then works automatically.
    """
    t0 = time.monotonic()
    ip = _client_ip(request)
    _rate_check(request, req.username)
    session = _login_or_4xx(req, action="Academia Marks", ip=ip, t0=t0)
    try:
        raw = session.fetch_page(PAGE_MARKS)
        m = parse_marks(raw)
        record_activity(
            action="Academia Marks",
            username=req.username,
            status="SUCCESS",
            status_code=200,
            details=f"{len(m.subjects)} subjects",
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        return m
    except (PageInaccessible, MarksUnavailable) as e:
        record_activity(
            action="Academia Marks",
            username=req.username,
            status="GATED",
            status_code=503,
            details="Marks are gated",
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise HTTPException(status_code=503, detail=_MARKS_GATED_MSG) from e
    except PageNotFound as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except (AppSessionError, PageEmptyError, PageError) as e:
        raise HTTPException(status_code=502, detail=str(e)) from e
    finally:
        session.close()


@app.post("/feedback")
def feedback(req: FeedbackRequest, request: Request) -> dict:
    """Forward one piece of student feedback. No portal, no sign-in, no store.

    Deliberately not silent on failure. Every other route here can afford to
    degrade (a gated section returns a status and the app carries on), but a
    feedback box that accepts a message and drops it is worse than no feedback
    box, because the student believes they have been heard.
    """
    t0 = time.monotonic()
    ip = _client_ip(request)
    _feedback_rate_check(request)
    try:
        deliver_feedback(req, request.headers.get("user-agent"))
    except FeedbackNotConfigured as e:
        log.warning("feedback received but no webhook is configured")
        record_activity(
            action="Student Feedback",
            username="anonymous",
            status="CONFIG_ERROR",
            status_code=503,
            details="No webhook configured",
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise _fail(
            503,
            "feedback_off",
            "Feedback isn't switched on right now. Try again later.",
        ) from e
    except FeedbackDeliveryFailed as e:
        log.warning("feedback delivery failed: %s", e)
        record_activity(
            action="Student Feedback",
            username="anonymous",
            status="FAILED",
            status_code=502,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        raise _fail(
            502,
            "feedback_failed",
            "Couldn't send that just now. Try again in a bit.",
        ) from e
    record_activity(
        action="Student Feedback",
        username="anonymous",
        status="DELIVERED",
        status_code=200,
        details=f"{req.kind}, {req.rating}★",
        duration_s=time.monotonic() - t0,
        ip=ip,
    )
    return {"ok": True}


# --- Student portal fallback (WebView model) ---------------------------------
#
# As of August 2026 academia stopped publishing attendance while the student
# portal (sp.srmist.edu.in) kept publishing it. The portal refuses scripted
# logins (an anti-bot fingerprint gate we do not forge), so Skipp signs the
# student in inside a real in-app WebView instead. That WebView fetches the
# report pages same-origin and posts their HTML to this ONE route, which parses
# it. No credentials reach the backend for this source, and it spends no Zoho
# sign-in, so it cannot touch anyone's SI503 daily cap.
#
# It still gets a limiter, keyed by IP, because it accepts a body and does real
# parsing work: a floor against someone hammering it, nothing more.

_SP_PARSE_PER_IP_PER_HOUR = 40


def _sp_rate_check(request: Request) -> None:
    now = time.monotonic()
    key = f"spp:{_client_ip(request)}"
    hits = [t for t in _RATE.get(key, []) if now - t < _WINDOW]
    if len(hits) >= _SP_PARSE_PER_IP_PER_HOUR:
        raise _fail(
            429,
            "too_many",
            "Too many student portal refreshes. Wait a while and try again.",
        )
    hits.append(now)
    _RATE[key] = hits
    _prune(now)


from services.sp_auto import auto_login_and_fetch
from core.student_portal_client import init_login_session, submit_login_and_fetch, refresh_session_and_fetch, StudentPortalClientError
from models.student_portal import StudentPortalCaptchaResponse, StudentPortalLoginRequest, StudentPortalRefreshRequest

@app.get("/sp/captcha", response_model=StudentPortalCaptchaResponse)
async def sp_captcha() -> StudentPortalCaptchaResponse:
    """Initialize a student portal login session and return the captcha."""
    try:
        return await init_login_session()
    except StudentPortalClientError as e:
        msg = str(e)
        if "google_sso_required" in msg.lower():
            raise _fail(
                400,
                "google_sso_required",
                "SRM Student Portal now uses Google Sign-In (@srmist.edu.in).",
            )
        raise _fail(502, "upstream_error", msg)


def _get_fallback_calendar() -> list[CalendarDay]:
    """Provide the university-wide academic planner calendar (AY 2026-27 ODD)."""
    try:
        from services.academic_calendar_data import CALENDAR_DATA
        return [CalendarDay(**d) for d in CALENDAR_DATA]
    except Exception as e:
        log.warning("failed to load fallback academic calendar: %s", e)
    return []


# A handoff only completes after a human finishes a real Google sign-in on the
# portal and then runs the bookmarklet. Doing that on a phone means leaving the
# PWA for Safari and coming back, which routinely takes longer than the three
# minutes this used to allow — the snapshot was discarded before anyone could
# collect it. Fifteen minutes matches the lifetime the client keeps its pending
# token for, so the two halves agree on when a handoff is still collectable.
_HANDOFF_TTL_SECONDS = 900.0
_HANDOFF_MAX_ITEMS = 500
# In-process: a restart (Render's free tier spins down when idle) drops pending
# handoffs. That is a lost sync, not a wrong one — the student taps again.
_handoff_store: dict[str, tuple[float, StudentPortalSnapshot]] = {}


def _prune_handoff_store(now: float | None = None) -> None:
    ts = now if now is not None else time.monotonic()
    expired = [k for k, (expires_at, _) in _handoff_store.items() if expires_at <= ts]
    for k in expired:
        _handoff_store.pop(k, None)
    if len(_handoff_store) > _HANDOFF_MAX_ITEMS:
        oldest = sorted(_handoff_store.items(), key=lambda item: item[1][0])
        for k, _ in oldest[: len(_handoff_store) - _HANDOFF_MAX_ITEMS]:
            _handoff_store.pop(k, None)


def _parse_portal_html(
    attendance_html: str | None,
    marks_html: str | None,
) -> StudentPortalSnapshot:
    """Parse captured Student Portal attendance and marks HTML into a snapshot."""
    if not attendance_html and not marks_html:
        raise _fail(400, "missing_body", "Provide attendance_html or marks_html.")

    if attendance_html and sp_looks_signed_out(attendance_html):
        raise _fail(
            401,
            "session_expired",
            "The student portal session has expired. Open it and sign in again.",
        )

    attendance = marks = None
    att_status: str = "error"
    marks_status: str = "error"
    att_msg = marks_msg = None
    period = None

    if attendance_html:
        try:
            attendance = parse_sp_attendance(attendance_html)
            period = sp_reported_period(attendance_html)
            att_status = "ready"
        except SPAttendanceUnavailable as e:
            att_status, att_msg = "gated", str(e)
    else:
        att_status, att_msg = "gated", "Attendance was not provided."

    if marks_html:
        if sp_looks_signed_out(marks_html):
            marks_status, marks_msg = "gated", "The marks page session has expired."
        else:
            try:
                marks = parse_sp_marks(marks_html)
                marks_status = "ready"
            except SPMarksUnavailable as e:
                marks_status, marks_msg = "gated", str(e)
    else:
        marks_status, marks_msg = "gated", "Marks were not fetched."

    return StudentPortalSnapshot(
        attendance=attendance,
        attendance_status=att_status,
        attendance_message=att_msg,
        marks=marks,
        marks_status=marks_status,
        marks_message=marks_msg,
        reported_period=period,
        calendar=_get_fallback_calendar(),
        fetched_at=datetime.now(timezone.utc).isoformat(),
    )


@app.post("/sp/parse", response_model=StudentPortalSnapshot)
def sp_parse(req: StudentPortalParseRequest, request: Request) -> StudentPortalSnapshot:
    """Parse report HTML captured from an authenticated student portal session."""
    t0 = time.monotonic()
    ip = _client_ip(request)
    _sp_rate_check(request)

    snap = _parse_portal_html(req.attendance_html, req.marks_html)

    record_activity(
        action="Student Portal Parse (Client)",
        username="client session",
        status="SUCCESS",
        status_code=200,
        details=f"Att: {snap.attendance_status.upper()}, Marks: {snap.marks_status.upper()}",
        duration_s=time.monotonic() - t0,
        ip=ip,
    )
    return snap


@app.post("/sp/handoff", response_model=StudentPortalSnapshot)
def sp_handoff_submit(req: StudentPortalHandoffRequest, request: Request) -> StudentPortalSnapshot:
    """Parse and temporarily store a snapshot for a polling mobile PWA."""
    t0 = time.monotonic()
    ip = _client_ip(request)
    _sp_rate_check(request)

    snap = _parse_portal_html(req.attendance_html, req.marks_html)
    now = time.monotonic()
    _prune_handoff_store(now)
    _handoff_store[req.token] = (now + _HANDOFF_TTL_SECONDS, snap)

    record_activity(
        action="Student Portal Handoff",
        username="mobile handoff",
        status="SUCCESS",
        status_code=200,
        details=f"Att: {snap.attendance_status.upper()}, Marks: {snap.marks_status.upper()}",
        duration_s=time.monotonic() - t0,
        ip=ip,
    )
    return snap


_HANDOFF_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")


@app.get("/sp/handoff/{token}", response_model=StudentPortalHandoffStatus)
def sp_handoff_poll(token: str) -> StudentPortalHandoffStatus:
    """Retrieve and consume a pending mobile handoff snapshot once."""
    if not token or not _HANDOFF_TOKEN_RE.match(token):
        raise _fail(400, "invalid_token", "Invalid sync handoff token.")
    now = time.monotonic()
    _prune_handoff_store(now)
    entry = _handoff_store.pop(token, None)
    if not entry:
        return StudentPortalHandoffStatus(ready=False, snapshot=None)
    expires_at, snap = entry
    if expires_at <= now:
        return StudentPortalHandoffStatus(ready=False, snapshot=None)
    return StudentPortalHandoffStatus(ready=True, snapshot=snap)


@app.post("/sp/login", response_model=StudentPortalSnapshot)
async def sp_login(req: StudentPortalLoginRequest, request: Request) -> StudentPortalSnapshot:
    """Submit credentials and captcha, simulate anti-bot payload, and fetch attendance."""
    t0 = time.monotonic()
    ip = _client_ip(request)
    _sp_rate_check(request)

    clean_username = req.username.strip()
    if "@" in clean_username:
        clean_username = clean_username.split("@")[0].strip()

    if not clean_username:
        raise _fail(400, "invalid_credentials", "Net ID should not be empty.")
    import re
    if len(clean_username) > 8 or re.match(r"^[a-zA-Z]{2}\d{8,}", clean_username):
        raise _fail(
            400,
            "invalid_credentials",
            "The student portal requires your SRM Net ID (e.g. ab1234), not your registration number.",
        )
    clean_password = req.password or ""
    if not clean_password:
        raise _fail(400, "invalid_credentials", "Password should not be empty.")

    req.username = clean_username
    req.password = clean_password

    try:
        att_html, marks_html, tt_html, cookies = await submit_login_and_fetch(req)
    except StudentPortalClientError as e:
        msg = str(e)
        record_activity(
            action="Student Portal Login (Manual)",
            username=clean_username,
            status="FAILED",
            status_code=400,
            details=msg,
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        if "google_sso_required" in msg.lower():
            raise _fail(400, "google_sso_required", "SRM Student Portal now uses Google Sign-In (@srmist.edu.in).")
        if "temporarily locked" in msg.lower():
            raise _fail(429, "account_locked", msg)
        if "Invalid captcha" in msg or "Failed to solve CAPTCHA" in msg:
            raise _fail(400, "invalid_captcha", "Incorrect captcha. Please try again.")
        if "Incorrect NetID or password" in msg or "Invalid username or password" in msg or "attempts remaining" in msg.lower() or "invalid credentials" in msg.lower():
            raise _fail(401, "invalid_credentials", msg)
        if "security verification" in msg.lower() or "security check failed" in msg.lower():
            raise _fail(400, "security_failed", msg)
        if "network error" in msg.lower() or "timeout" in msg.lower() or "failed to fetch" in msg.lower() or "proxy" in msg.lower():
            raise _fail(503, "portal_unreachable", msg)
        raise _fail(400, "login_failed", msg)
    except Exception as e:
        record_activity(
            action="Student Portal Login (Manual)",
            username=clean_username,
            status="ERROR",
            status_code=500,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        log.exception("Unhandled exception in sp_login: %s", e)
        raise _fail(500, "internal_error", f"Internal server error: {str(e)}")

    if tt_html:
        log.debug("student portal timetable html fetched, length: %d", len(tt_html))
        try:
            from pathlib import Path
            p = Path(__file__).parent / "captures" / "last_sp_timetable.html"
            p.write_text(tt_html, encoding="utf-8")
        except Exception:
            pass

    attendance = marks = None
    att_status: str = "error"
    marks_status: str = "error"
    att_msg = marks_msg = None
    period = None

    if att_html:
        try:
            attendance = parse_sp_attendance(att_html)
            period = sp_reported_period(att_html)
            att_status = "ready"
        except SPAttendanceUnavailable as e:
            if sp_looks_signed_out(att_html):
                log.warning("Session expired trigger on attendance fetch, length: %d", len(att_html))
                raise _fail(
                    401,
                    "session_expired",
                    "The student portal session expired immediately after login.",
                )
            att_status, att_msg = "gated", str(e)
    else:
        att_status, att_msg = "gated", _GATED_MSG

    if marks_html and not sp_looks_signed_out(marks_html):
        try:
            marks = parse_sp_marks(marks_html)
            marks_status = "ready"
        except SPMarksUnavailable as e:
            marks_status, marks_msg = "gated", str(e)
    else:
        marks_status, marks_msg = "gated", "Marks were not fetched."

    timetable = None
    if tt_html and not sp_looks_signed_out(tt_html):
        try:
            known = None
            if attendance and attendance.subjects:
                from models.timetable import Course
                known = [
                    Course(
                        code=s.code,
                        title=s.title,
                        faculty=s.faculty,
                        slot=s.slot,
                        category=s.category or "Theory",
                        regn_type="Regular",
                        academic_year="AY2026-27-ODD",
                    )
                    for s in attendance.subjects
                ]
            timetable = parse_sp_timetable(tt_html, default_netid=clean_username, known_courses=known)
        except Exception as e:
            log.warning("Failed to parse student portal timetable: %s", e)

    s_name = timetable.student.name if (timetable and timetable.student) else None
    s_sec = timetable.student.section if (timetable and timetable.student) else None
    details = f"Att: {att_status.upper()}, Marks: {marks_status.upper()}, TT: {'OK' if timetable else 'None'}"

    record_activity(
        action="Student Portal Login (Manual)",
        username=clean_username,
        student_name=s_name,
        section=s_sec,
        status="SUCCESS",
        status_code=200,
        details=details,
        duration_s=time.monotonic() - t0,
        ip=ip,
    )

    return StudentPortalSnapshot(
        attendance=attendance,
        attendance_status=att_status,
        attendance_message=att_msg,
        marks=marks,
        marks_status=marks_status,
        marks_message=marks_msg,
        reported_period=period,
        timetable=timetable,
        calendar=_get_fallback_calendar(),
        session_cookie=cookies,
        fetched_at=datetime.now(timezone.utc).isoformat(),
    )


@app.post("/sp/refresh", response_model=StudentPortalSnapshot)
async def sp_refresh(req: StudentPortalRefreshRequest, request: Request) -> StudentPortalSnapshot:
    """Use an active session cookie to refresh attendance and marks without re-authenticating."""
    t0 = time.monotonic()
    ip = _client_ip(request)
    _sp_rate_check(request)

    if not req.session_cookie or not req.session_cookie.strip():
        raise _fail(401, "session_expired", "No active portal session found. Please sign in.")

    try:
        att_html, marks_html, tt_html, updated_cookies = await refresh_session_and_fetch(req.session_cookie)
    except StudentPortalClientError as e:
        msg = str(e)
        record_activity(
            action="Student Portal Refresh (Cookie)",
            username="cookie session",
            status="FAILED",
            status_code=400,
            details=msg,
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        if "session_expired" in msg.lower() or "expired" in msg.lower():
            raise _fail(401, "session_expired", "Student portal session expired. Please enter captcha to renew.")
        if "network error" in msg.lower() or "timeout" in msg.lower() or "failed to fetch" in msg.lower() or "proxy" in msg.lower():
            raise _fail(503, "portal_unreachable", msg)
        raise _fail(400, "refresh_failed", msg)
    except Exception as e:
        record_activity(
            action="Student Portal Refresh (Cookie)",
            username="cookie session",
            status="ERROR",
            status_code=500,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        log.exception("Unhandled exception in sp_refresh: %s", e)
        raise _fail(500, "internal_error", f"Internal server error: {str(e)}")

    attendance = marks = None
    att_status: str = "error"
    marks_status: str = "error"
    att_msg = marks_msg = None
    period = None

    if att_html:
        try:
            attendance = parse_sp_attendance(att_html)
            period = sp_reported_period(att_html)
            att_status = "ready"
        except SPAttendanceUnavailable as e:
            if sp_looks_signed_out(att_html):
                raise _fail(401, "session_expired", "Student portal session expired.")
            att_status, att_msg = "gated", str(e)
    else:
        att_status, att_msg = "gated", _GATED_MSG

    if marks_html and not sp_looks_signed_out(marks_html):
        try:
            marks = parse_sp_marks(marks_html)
            marks_status = "ready"
        except SPMarksUnavailable as e:
            marks_status, marks_msg = "gated", str(e)
    else:
        marks_status, marks_msg = "gated", "Marks were not fetched."

    record_activity(
        action="Student Portal Refresh (Cookie)",
        username="cookie session",
        status="SUCCESS",
        status_code=200,
        details=f"Att: {att_status.upper()}, Marks: {marks_status.upper()}",
        duration_s=time.monotonic() - t0,
        ip=ip,
    )

    return StudentPortalSnapshot(
        attendance=attendance,
        attendance_status=att_status,
        attendance_message=att_msg,
        marks=marks,
        marks_status=marks_status,
        marks_message=marks_msg,
        reported_period=period,
        calendar=_get_fallback_calendar(),
        session_cookie=updated_cookies,
        fetched_at=datetime.now(timezone.utc).isoformat(),
    )


@app.post("/sp/auto-login", response_model=StudentPortalSnapshot)
async def sp_auto_login(req: LoginRequest, request: Request) -> StudentPortalSnapshot:
    """Submit credentials and use OCR to bypass captcha automatically."""
    t0 = time.monotonic()
    ip = _client_ip(request)
    _sp_rate_check(request)

    clean_username = req.username.strip()
    if "@" in clean_username:
        clean_username = clean_username.split("@")[0].strip()

    if not clean_username:
        raise _fail(400, "invalid_credentials", "Net ID should not be empty.")
    import re
    if len(clean_username) > 8 or re.match(r"^[a-zA-Z]{2}\d{8,}", clean_username):
        raise _fail(
            400,
            "invalid_credentials",
            "The student portal requires your SRM Net ID (e.g. ab1234), not your registration number.",
        )
    clean_password = req.password or ""
    if not clean_password:
        raise _fail(400, "invalid_credentials", "Password should not be empty.")

    try:
        att_html, marks_html, tt_html, cookies = await auto_login_and_fetch(clean_username, clean_password)
    except StudentPortalClientError as e:
        msg = str(e)
        record_activity(
            action="Student Portal Auto-Login",
            username=clean_username,
            status="FAILED",
            status_code=400,
            details=msg,
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        if "google_sso_required" in msg.lower():
            raise _fail(400, "google_sso_required", "SRM Student Portal now uses Google Sign-In (@srmist.edu.in).")
        if "temporarily locked" in msg.lower():
            raise _fail(429, "account_locked", msg)
        if "Invalid captcha" in msg or "Failed to solve CAPTCHA" in msg:
            raise _fail(400, "invalid_captcha", "Failed to solve portal CAPTCHA. Please enter the captcha manually.")
        if "Incorrect NetID or password" in msg or "Invalid username or password" in msg or "attempts remaining" in msg.lower() or "invalid credentials" in msg.lower():
            raise _fail(401, "invalid_credentials", msg)
        if "security verification" in msg.lower() or "security check failed" in msg.lower():
            raise _fail(400, "security_failed", msg)
        if "network error" in msg.lower() or "timeout" in msg.lower() or "failed to fetch" in msg.lower() or "proxy" in msg.lower():
            raise _fail(503, "portal_unreachable", msg)
        raise _fail(400, "login_failed", msg)
    except Exception as e:
        record_activity(
            action="Student Portal Auto-Login",
            username=clean_username,
            status="ERROR",
            status_code=500,
            details=str(e),
            duration_s=time.monotonic() - t0,
            ip=ip,
        )
        log.exception("Unhandled exception in sp_auto_login: %s", e)
        raise _fail(500, "internal_error", f"Internal server error: {str(e)}")

    if tt_html:
        log.debug("student portal timetable html fetched, length: %d", len(tt_html))
        try:
            from pathlib import Path
            p = Path(__file__).parent / "captures" / "last_sp_timetable.html"
            p.write_text(tt_html, encoding="utf-8")
        except Exception:
            pass

    if marks_html:
        log.debug("student portal marks html fetched, length: %d", len(marks_html))
        try:
            from pathlib import Path
            p = Path(__file__).parent / "captures" / "last_sp_marks.html"
            p.write_text(marks_html, encoding="utf-8")
        except Exception:
            pass

    attendance = marks = None
    att_status: str = "error"
    marks_status: str = "error"
    att_msg = marks_msg = None
    period = None

    if att_html:
        try:
            attendance = parse_sp_attendance(att_html)
            period = sp_reported_period(att_html)
            att_status = "ready"
        except SPAttendanceUnavailable as e:
            if sp_looks_signed_out(att_html):
                raise _fail(
                    401,
                    "session_expired",
                    "The student portal session expired immediately after login.",
                )
            att_status, att_msg = "gated", str(e)
    else:
        att_status, att_msg = "gated", _GATED_MSG

    if marks_html and not sp_looks_signed_out(marks_html):
        try:
            marks = parse_sp_marks(marks_html)
            marks_status = "ready"
        except SPMarksUnavailable as e:
            marks_status, marks_msg = "gated", str(e)
    else:
        marks_status, marks_msg = "gated", "Marks were not fetched."

    timetable = None
    if tt_html and not sp_looks_signed_out(tt_html):
        try:
            known = None
            if attendance and attendance.subjects:
                from models.timetable import Course
                known = [
                    Course(
                        code=s.code,
                        title=s.title,
                        faculty=s.faculty,
                        slot=s.slot,
                        category=s.category or "Theory",
                        regn_type="Regular",
                        academic_year="AY2026-27-ODD",
                    )
                    for s in attendance.subjects
                ]
            timetable = parse_sp_timetable(tt_html, default_netid=clean_username, known_courses=known)
        except Exception as e:
            log.warning("Failed to parse student portal timetable: %s", e)

    s_name = timetable.student.name if (timetable and timetable.student) else None
    s_sec = timetable.student.section if (timetable and timetable.student) else None
    details = f"Att: {att_status.upper()}, Marks: {marks_status.upper()}, TT: {'OK' if timetable else 'None'}"

    record_activity(
        action="Student Portal Auto-Login",
        username=clean_username,
        student_name=s_name,
        section=s_sec,
        status="SUCCESS",
        status_code=200,
        details=details,
        duration_s=time.monotonic() - t0,
        ip=ip,
    )

    return StudentPortalSnapshot(
        attendance=attendance,
        attendance_status=att_status,
        attendance_message=att_msg,
        marks=marks,
        marks_status=marks_status,
        marks_message=marks_msg,
        reported_period=period,
        timetable=timetable,
        calendar=_get_fallback_calendar(),
        session_cookie=cookies,
        fetched_at=datetime.now(timezone.utc).isoformat(),
    )


@app.get("/activity", response_class=HTMLResponse)
def activity_view(request: Request, key: Optional[str] = None):
    """Clean arranged web dashboard for viewing student logins and access history."""
    admin_key = os.environ.get("SKIPP_ADMIN_KEY")
    if admin_key and key != admin_key:
        raise HTTPException(status_code=401, detail="Unauthorized. Provide valid ?key= parameter.")
    return render_activity_html(admin_key_configured=bool(admin_key))


@app.get("/activity/json")
def activity_json(request: Request, key: Optional[str] = None, limit: int = 100):
    """JSON API for activity logs."""
    admin_key = os.environ.get("SKIPP_ADMIN_KEY")
    if admin_key and key != admin_key:
        raise HTTPException(status_code=401, detail="Unauthorized. Provide valid ?key= parameter.")
    return get_activity_history(limit=limit)


_GATED_MSG = (
    "Attendance isn't available on the portal yet "
    "(the university enables it once classes are recorded)."
)
_MARKS_GATED_MSG = (
    "Marks aren't published on the portal yet "
    "(they appear once internal assessments are graded)."
)


class _StripMountPath:
    """Serves the path the caller asked for, not the one the platform mounted.

    On Vercel this app is a function at `api/index.py` and `vercel.json`
    rewrites every request to `/api/index/$1`, so a request for `/health`
    arrives asking for `/api/index/health` and matches no route. The whole API
    then answers FastAPI's own `{"detail":"Not Found"}` while the middleware,
    and therefore CORS, keeps working perfectly, which reads as a broken login
    rather than a broken deployment.

    This has to live on the app rather than around it. Wrapping the ASGI app in
    `api/index.py` was tried first and had no effect in production: the runtime
    does not necessarily serve the object exported from that module. Middleware
    registered here provably runs, because the CORS rejection does.

    Locally there is no prefix to remove, so this is a no-op under uvicorn.
    """

    #: Where the serverless function is mounted.
    MOUNT = "/api/index"

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") == "http":
            path = scope.get("path", "")
            if path == self.MOUNT or path.startswith(self.MOUNT + "/"):
                trimmed = path[len(self.MOUNT) :] or "/"
                scope = {**scope, "path": trimmed, "raw_path": trimmed.encode()}
        await self.app(scope, receive, send)


# Added last so it is the outermost layer: the path is corrected before routing
# and before CORS ever looks at it.
app.add_middleware(_StripMountPath)
