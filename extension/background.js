const SP_BASE = "https://sp.srmist.edu.in/srmiststudentportal";
const LOGIN_URL = `${SP_BASE}/students/loginManager/youLogin.jsp`;
const HRD_URL = `${SP_BASE}/students/template/HRDSystem.jsp`;
const ATTENDANCE_URL = `${SP_BASE}/students/report/studentAttendanceDetails.jsp`;
const MARKS_URL = `${SP_BASE}/students/report/studentInternalMarkDetails.jsp`;
const INNER_MARKS_URL = `${SP_BASE}/students/report/studentInternalMarkDetailsInner.jsp`;

const REPORT_MARKERS = [
  "course wise attendance",
  "total percentage",
  "max. hours",
  "max hours",
  "att. hours",
  "att hours",
  "internal mark",
  "test performance",
  "course code",
];

const LOGIN_MARKERS = [
  "g_id_onload",
  "/srmiststudentportal/slogin",
  "accounts.google.com/gsi/client",
  "official srmist google account",
  "scaptchaservlet",
  'name="password"',
  "loginservlet",
];

function looksSignedOut(html) {
  if (!html || html.trim().length < 30) return true;
  const lower = html.toLowerCase();
  if (REPORT_MARKERS.some((m) => lower.includes(m))) return false;
  if (LOGIN_MARKERS.some((m) => lower.includes(m))) return true;
  if (lower.includes("youlogin")) return true;
  return false;
}

async function postReport(url, body = "") {
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`Portal returned HTTP ${res.status}`);
  }
  return await res.text();
}

function parseInnerMarkCalls(marksHtml) {
  const calls = [];
  const seen = new Set();
  const re = /funViewComponentWiseMarks\(([^)]+)\)/gi;
  let match;
  while ((match = re.exec(marksHtml)) !== null) {
    const args = match[1]
      .split(",")
      .map((part) => part.trim().replace(/^['"]|['"]$/g, ""));
    if (args.length >= 3 && args[0] && !seen.has(args[0])) {
      seen.add(args[0]);
      calls.push({
        subjId: args[0],
        code: args[1],
        desc: args[2],
        status: args[3] || "2",
      });
    }
  }
  return calls;
}

async function fetchMarksWithComponents() {
  let mainHtml = null;
  try {
    const html = await postReport(MARKS_URL, "");
    if (!looksSignedOut(html) && html.toLowerCase().includes("<table")) {
      mainHtml = html;
    }
  } catch {
    // Marks may be unpublished; keep attendance working independently.
  }
  if (!mainHtml) return null;

  const calls = parseInnerMarkCalls(mainHtml);
  if (!calls.length) return mainHtml;

  const innerBlocks = await Promise.all(
    calls.map(async ({ subjId, code, desc, status }) => {
      try {
        const body = new URLSearchParams({
          iden: "1",
          hdnSubjectId: subjId,
          status,
        }).toString();
        const innerHtml = await postReport(INNER_MARKS_URL, body);
        if (innerHtml && innerHtml.toLowerCase().includes("<table")) {
          const safeCode = code.replace(/"/g, "&quot;");
          const safeDesc = desc.replace(/"/g, "&quot;");
          const safeId = subjId.replace(/"/g, "&quot;");
          return `<div class="skipp-inner-marks" data-subject-code="${safeCode}" data-subject-desc="${safeDesc}" data-subject-id="${safeId}">\n${innerHtml}\n</div>`;
        }
      } catch {
        // Ignore single component fetch error.
      }
      return null;
    })
  );

  const valid = innerBlocks.filter(Boolean);
  if (!valid.length) return mainHtml;
  return `${mainHtml}\n<!-- SKIPP INNER MARKS START -->\n${valid.join("\n")}\n<!-- SKIPP INNER MARKS END -->`;
}

async function fetchPortalReports() {
  const attendanceHtml = await postReport(ATTENDANCE_URL, "");
  if (looksSignedOut(attendanceHtml)) {
    return { ok: false, needsLogin: true, error: "Student Portal session expired." };
  }
  const marksHtml = await fetchMarksWithComponents();
  return {
    ok: true,
    needsLogin: false,
    attendanceHtml,
    marksHtml,
  };
}

let activeLoginPromise = null;

function isAuthenticatedPortalUrl(url) {
  if (!url) return false;
  if (!url.startsWith(`${SP_BASE}/students/`)) return false;
  if (url.includes("youLogin.jsp") || url.includes("/slogin")) return false;
  return true;
}

async function openInteractiveLoginAndFetch() {
  if (activeLoginPromise) return activeLoginPromise;

  activeLoginPromise = new Promise(async (resolve) => {
    let winId = null;
    let tabId = null;
    let settled = false;

    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timeoutId);
      activeLoginPromise = null;
    };

    const finish = (result, closeWindow = true) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (closeWindow && tabId !== null) {
        chrome.tabs.remove(tabId).catch(() => {});
      }
      resolve(result);
    };

    const timeoutId = setTimeout(() => {
      finish({ ok: false, needsLogin: true, error: "Sign-in timed out." }, false);
    }, 180000);

    const onRemoved = (removedTabId) => {
      if (removedTabId === tabId) {
        finish({ ok: false, needsLogin: true, error: "Sign-in window was closed." }, false);
      }
    };

    const onUpdated = async (updatedTabId, changeInfo, tab) => {
      if (updatedTabId !== tabId) return;
      const currentUrl = changeInfo.url || tab?.url || "";
      if (changeInfo.status === "complete" && isAuthenticatedPortalUrl(currentUrl)) {
        try {
          const result = await fetchPortalReports();
          if (result.ok) {
            finish(result, true);
          }
        } catch (err) {
          finish({ ok: false, error: err?.message || "Failed to fetch reports after login." }, false);
        }
      }
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    try {
      const win = await chrome.windows.create({
        url: LOGIN_URL,
        type: "popup",
        width: 480,
        height: 680,
        focused: true,
      });
      winId = win?.id ?? null;
      tabId = win?.tabs?.[0]?.id ?? null;
      if (tabId === null) {
        throw new Error("Could not open sign-in window.");
      }
    } catch {
      try {
        const tab = await chrome.tabs.create({ url: LOGIN_URL, active: true });
        tabId = tab?.id ?? null;
      } catch (err) {
        finish({ ok: false, error: err?.message || "Failed to open Student Portal." }, false);
      }
    }
  });

  return activeLoginPromise;
}

async function handleSync(interactive = false) {
  try {
    const direct = await fetchPortalReports();
    if (direct.ok) {
      return direct;
    }
    if (!interactive) {
      return direct;
    }
  } catch (err) {
    if (!interactive) {
      return {
        ok: false,
        needsLogin: true,
        error: err?.message || "Could not reach Student Portal.",
      };
    }
  }

  return await openInteractiveLoginAndFetch();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "PING") {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  if (message.type === "SYNC_PORTAL") {
    handleSync(Boolean(message.interactive))
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || "Sync failed." }));
    return true;
  }

  return false;
});
