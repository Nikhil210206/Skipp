"""Request/response schemas for the student portal fallback (WebView model).

The student signs in inside an in-app WebView (a real login, real captcha), the
WebView fetches the report pages same-origin and posts their HTML here. So the
request carries scraped HTML, never a password: the backend does not sign in for
this source. See core/student_portal.py for why.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from models.attendance import Attendance
from models.marks import Marks
from models.timetable import CalendarDay, Timetable

SectionStatus = Literal["ready", "gated", "error"]


class _CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class StudentPortalParseRequest(_CamelModel):
    """Report HTML captured by a real, signed-in WebView session.

    `attendance_html` is required; `marks_html` is optional because marks are
    the lesser half of this fallback and are frequently unpublished. Neither
    carries credentials: they are the report pages a real login produced.
    """

    attendance_html: str | None = Field(default=None, description="studentAttendanceDetails.jsp body")
    marks_html: str | None = Field(
        default=None, description="studentInternalMarkDetails.jsp body, if fetched"
    )


class StudentPortalHandoffRequest(_CamelModel):
    """Cross-context mobile handoff payload (e.g. Safari bookmarklet -> iOS PWA)."""

    token: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    attendance_html: str | None = Field(default=None)
    marks_html: str | None = Field(default=None)

class StudentPortalCaptchaResponse(_CamelModel):
    """The initialized session and captcha image for a backend login."""
    session_cookie: str
    domain_field: str
    captcha_field: str
    random_delim: str
    honeypot_field: str
    nonce: str = ""
    secure_token: str = ""
    captcha_base64: str
    page_load_time: float

class StudentPortalLoginRequest(_CamelModel):
    """The submitted credentials, captcha, and session metadata to complete login."""
    username: str
    password: str
    captcha: str
    session_cookie: str
    domain_field: str
    captcha_field: str
    random_delim: str
    honeypot_field: str
    nonce: str = ""
    secure_token: str = ""
    page_load_time: float = 0.0


class StudentPortalRefreshRequest(_CamelModel):
    """A stored session cookie used to refresh attendance without entering captcha."""
    session_cookie: str


class StudentPortalSnapshot(_CamelModel):
    """What one signed-in WebView session yields, parsed.

    Deliberately NOT a `Snapshot`: this source has no timetable, no calendar and
    no day orders, so returning the app's full snapshot shape would mean
    inventing three sections. The app merges this into what academia gave it.
    """

    attendance: Attendance | None = None
    attendance_status: SectionStatus = "error"
    attendance_message: str | None = None
    marks: Marks | None = None
    marks_status: SectionStatus = "error"
    marks_message: str | None = None
    #: The window the portal's own report covers, e.g.
    #: "21/Jul/2026 To 14/Aug/2026". The portal lags real time by a few days,
    #: and a student who just sat a class needs to know that before concluding
    #: their attendance is wrong.
    reported_period: str | None = None
    timetable: Timetable | None = None
    calendar: list[CalendarDay] = Field(
        default_factory=list,
        description="University academic calendar days for the semester",
    )
    session_cookie: str | None = Field(
        default=None,
        description="Active JSESSIONID cookie string for background automatic sync",
    )
    fetched_at: str = Field(description="ISO timestamp of this parse")


class StudentPortalHandoffStatus(_CamelModel):
    """Polling response for a pending mobile handoff token."""

    ready: bool
    snapshot: StudentPortalSnapshot | None = None
