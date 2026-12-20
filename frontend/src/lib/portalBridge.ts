"use client";

export const PORTAL_LOGIN_URL =
  "https://sp.srmist.edu.in/srmiststudentportal/students/loginManager/youLogin.jsp";

export interface ExtensionSyncResult {
  ok: boolean;
  needsLogin?: boolean;
  attendanceHtml?: string;
  marksHtml?: string | null;
  error?: string;
}

export interface PortalSyncPayload {
  attendanceHtml?: string;
  marksHtml?: string;
}

function makeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createHandoffToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
}

/**
 * Persistent per-device sync key embedded in the user's saved bookmarklet so
 * they only have to create the bookmark ONCE instead of re-copying a fresh
 * one-time token on every future sync.
 */
const SYNC_KEY_STORAGE = "skipp.portal_sync_key";
const HANDOFF_KEY = "skipp.portal_handoff";
/** Also the poll deadline: matches the backend's handoff TTL of 900s. */
export const HANDOFF_MAX_AGE_MS = 15 * 60 * 1000;

export function loadSyncKey(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const existing = localStorage.getItem(SYNC_KEY_STORAGE);
    if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) {
      return existing;
    }
    return null;
  } catch {
    return null;
  }
}

export function getOrCreateSyncKey(): string {
  const existing = loadSyncKey();
  if (existing) return existing;
  const created = createHandoffToken();
  try {
    localStorage.setItem(SYNC_KEY_STORAGE, created);
  } catch {
    /* storage full or unavailable, non-fatal */
  }
  return created;
}

export interface PendingHandoff {
  token: string;
  savedAt: number;
}

export function savePendingHandoff(token: string): void {
  try {
    localStorage.setItem(
      HANDOFF_KEY,
      JSON.stringify({ token, savedAt: Date.now() } satisfies PendingHandoff),
    );
  } catch {
    /* storage full or unavailable, non-fatal */
  }
}

export function loadPendingHandoff(): PendingHandoff | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(HANDOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingHandoff;
    if (!parsed?.token) return null;
    if (Date.now() - parsed.savedAt > HANDOFF_MAX_AGE_MS) {
      localStorage.removeItem(HANDOFF_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingHandoff(): void {
  try {
    localStorage.removeItem(HANDOFF_KEY);
  } catch {
    /* non-fatal */
  }
}

export function hasExtensionAttribute(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.documentElement.getAttribute("data-skipp-extension"));
}

export function detectExtension(timeoutMs = 350): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (hasExtensionAttribute()) return Promise.resolve(true);

  return new Promise((resolve) => {
    const requestId = makeRequestId();
    let done = false;

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("skipp:extension-ready", onReady);
      window.clearTimeout(timer);
    };

    const finish = (found: boolean) => {
      if (done) return;
      done = true;
      cleanup();
      resolve(found);
    };

    const onReady = () => finish(true);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (
        data &&
        data.source === "skipp-extension" &&
        data.type === "SKIPP_PONG" &&
        data.requestId === requestId
      ) {
        finish(true);
      }
    };

    window.addEventListener("message", onMessage);
    window.addEventListener("skipp:extension-ready", onReady);
    const timer = window.setTimeout(() => finish(hasExtensionAttribute()), timeoutMs);

    window.postMessage(
      { source: "skipp-app", type: "SKIPP_PING", requestId },
      window.location.origin,
    );
  });
}

export function requestExtensionSync(
  interactive = false,
): Promise<ExtensionSyncResult> {
  if (typeof window === "undefined") {
    return Promise.resolve({ ok: false, error: "Not running in browser." });
  }

  return new Promise((resolve) => {
    const requestId = makeRequestId();
    const timeoutMs = interactive ? 185000 : 12000;
    let done = false;

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };

    const finish = (result: ExtensionSyncResult) => {
      if (done) return;
      done = true;
      cleanup();
      resolve(result);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (
        data &&
        data.source === "skipp-extension" &&
        data.type === "SKIPP_SYNC_RESULT" &&
        data.requestId === requestId
      ) {
        finish({
          ok: Boolean(data.ok),
          needsLogin: Boolean(data.needsLogin),
          attendanceHtml: data.attendanceHtml,
          marksHtml: data.marksHtml ?? null,
          error: data.error,
        });
      }
    };

    window.addEventListener("message", onMessage);
    const timer = window.setTimeout(() => {
      finish({
        ok: false,
        error: interactive
          ? "Student Portal sync timed out."
          : "Skipp Sync extension did not respond.",
      });
    }, timeoutMs);

    window.postMessage(
      {
        source: "skipp-app",
        type: "SKIPP_SYNC_REQUEST",
        interactive,
        requestId,
      },
      window.location.origin,
    );
  });
}

/**
 * Build a self-contained bookmarklet that runs same-origin on sp.srmist.edu.in,
 * fetches attendance + marks + component-wise inner marks, compresses them, and
 * navigates straight back into Skipp with the payload in the URL hash.
 */
export function buildPortalBookmarklet(
  skippOrigin: string,
  handoffToken?: string,
): string {
  const cleanOrigin = skippOrigin.replace(/\/$/, "");
  const handoffQuery = handoffToken
    ? `&sp_handoff=${encodeURIComponent(handoffToken)}`
    : "";

  const code = `(async()=>{
try{
if(!location.hostname.endsWith('srmist.edu.in')){location.href='${PORTAL_LOGIN_URL}';return;}
const t=document.createElement('div');
t.textContent='Syncing attendance to Skipp...';
t.style.cssText='position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#111;color:#fff;padding:10px 16px;border-radius:999px;font:600 13px/1.2 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35)';
document.body.appendChild(t);
const p=async(u,b='')=>{const r=await fetch(u,{method:'POST',credentials:'include',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:b});return r.text();};
const b='/srmiststudentportal/students/report';
const a=await p(b+'/studentAttendanceDetails.jsp');
const l=a.toLowerCase();
if((l.includes('g_id_onload')||l.includes('/srmiststudentportal/slogin')||l.includes('youlogin'))&&!l.includes('course wise attendance')){
t.remove();alert('Sign in with your @srmist.edu.in Google account first, then tap Skipp Sync again.');return;
}
let m='';
try{
const mh=await p(b+'/studentInternalMarkDetails.jsp');
if(mh&&mh.toLowerCase().includes('<table')){
const re=/funViewComponentWiseMarks\\(([^)]+)\\)/gi;
const seen=new Set();const jobs=[];let x;
while((x=re.exec(mh))!==null){
const args=x[1].split(',').map(s=>s.trim().replace(/^['"]|['"]$/g,''));
if(args.length>=3&&args[0]&&!seen.has(args[0])){
seen.add(args[0]);
const esc=v=>String(v||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
jobs.push(p(b+'/studentInternalMarkDetailsInner.jsp',new URLSearchParams({iden:'1',hdnSubjectId:args[0],status:args[3]||'2'}).toString())
.then(ih=>ih&&ih.toLowerCase().includes('<table')?'<div class="skipp-inner-marks" data-subject-code="'+esc(args[1])+'" data-subject-desc="'+esc(args[2])+'" data-subject-id="'+esc(args[0])+'">'+ih+'</div>':'').catch(()=>''));
}}
const blocks=(await Promise.all(jobs)).filter(Boolean);
m=blocks.length?mh+'<!-- SKIPP INNER MARKS START -->'+blocks.join('')+'<!-- SKIPP INNER MARKS END -->':mh;
}}catch{}
const raw=JSON.stringify({a,m});
const enc=new TextEncoder().encode(raw);
let out='';let mode='r';
if(typeof CompressionStream!=='undefined'){
const cs=new CompressionStream('gzip');
const w=cs.writable.getWriter();w.write(enc);w.close();
const buf=new Uint8Array(await new Response(cs.readable).arrayBuffer());
let bin='';for(let i=0;i<buf.length;i+=8192)bin+=String.fromCharCode(...buf.subarray(i,i+8192));
out=btoa(bin).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');mode='g';
}else{
let bin='';for(let i=0;i<enc.length;i+=8192)bin+=String.fromCharCode(...enc.subarray(i,i+8192));
out=btoa(bin).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
}
location.href='${cleanOrigin}/dashboard?sp_sync=1${handoffQuery}#sp_payload='+mode+':'+out;
}catch(e){alert('Skipp sync failed: '+(e&&e.message||e));}
})();`;

  return `javascript:${code.replace(/\n+/g, "")}`;
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const pad = b64u.length % 4 === 0 ? "" : "=".repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function decodePortalSyncHash(
  hash: string,
): Promise<PortalSyncPayload | null> {
  if (!hash) return null;
  const match = hash.match(/sp_payload=([rg]):([A-Za-z0-9_-]+)/);
  if (!match) return null;

  const [, mode, encoded] = match;
  const bytes = base64UrlToBytes(encoded);
  let jsonText: string;

  if (mode === "g") {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("Browser cannot decompress Skipp sync payload.");
    }
    const ds = new DecompressionStream("gzip");
    const writer = ds.writable.getWriter();
    writer.write(bytes as BufferSource);
    writer.close();
    jsonText = await new Response(ds.readable).text();
  } else {
    jsonText = new TextDecoder().decode(bytes);
  }

  const parsed = JSON.parse(jsonText) as { a?: string; m?: string };
  if (!parsed || (!parsed.a && !parsed.m)) return null;
  return {
    attendanceHtml: parsed.a || undefined,
    marksHtml: parsed.m || undefined,
  };
}
