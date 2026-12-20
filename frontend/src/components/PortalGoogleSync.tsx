"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui";
import { PortalStatus } from "@/components/PortalFields";
import { useSession } from "@/context/SessionContext";
import { pollPortalHandoff } from "@/lib/api";
import {
  buildPortalBookmarklet,
  clearPendingHandoff,
  createHandoffToken,
  HANDOFF_MAX_AGE_MS,
  loadPendingHandoff,
  PORTAL_LOGIN_URL,
  savePendingHandoff,
} from "@/lib/portalBridge";

export function PortalGoogleSync({
  active = true,
  onSuccess,
  onDismiss,
  dismissLabel = "Not now",
}: {
  active?: boolean;
  onSuccess: () => void;
  onDismiss?: () => void;
  dismissLabel?: string;
}) {
  const {
    extensionInstalled,
    syncWithExtension,
    importAttendanceHtml,
    applyPortalSnapshot,
  } = useSession();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showFallback, setShowFallback] = useState(false);
  const [pastedHtml, setPastedHtml] = useState("");

  // This modal unmounts whenever it closes, and iOS evicts the installed PWA
  // while the student is signing in over in Safari. A token minted per mount
  // therefore never matches the one the bookmarklet submitted, and the poll
  // runs out its 15 minutes receiving nothing. Restore a live token instead,
  // and resume listening if one is already pending.
  const [handoffToken] = useState(
    () => loadPendingHandoff()?.token ?? createHandoffToken(),
  );
  const [waitingHandoff, setWaitingHandoff] = useState(
    () => loadPendingHandoff() !== null,
  );

  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "https://skipp.life",
  );

  const bookmarkletHref = useMemo(
    () => buildPortalBookmarklet(origin, waitingHandoff ? handoffToken : undefined),
    [origin, waitingHandoff, handoffToken],
  );

  // Poll backend handoff token when user opens Student Portal from Mobile PWA.
  useEffect(() => {
    if (!active || !waitingHandoff) return;
    let cancelled = false;

    // The token is only collectable while the backend still holds the snapshot
    // (same 15-minute TTL). Past that, polling can only ever come back empty —
    // e.g. the backend restarted and dropped its in-process store. Stop and say
    // so rather than showing "Listening..." forever.
    const giveUp = () => {
      if (cancelled) return;
      clearPendingHandoff();
      setWaitingHandoff(false);
      setError("That sync window expired. Tap Copy Bookmarklet to start again.");
    };
    const deadline = window.setTimeout(giveUp, HANDOFF_MAX_AGE_MS);

    const timer = window.setInterval(async () => {
      try {
        const res = await pollPortalHandoff(handoffToken);
        if (cancelled) return;
        if (res.ready && res.snapshot) {
          clearPendingHandoff();
          setWaitingHandoff(false);
          applyPortalSnapshot(res.snapshot);
          setDone("Synced from Student Portal!");
          window.setTimeout(() => {
            if (!cancelled) onSuccess();
          }, 600);
        }
      } catch {
        // Keep polling quietly until deadline or manual dismiss.
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearTimeout(deadline);
    };
  }, [active, waitingHandoff, handoffToken, applyPortalSnapshot, onSuccess]);

  const handleExtensionSync = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const status = await syncWithExtension(true);
      if (status === "synced") {
        setDone("Synced with Google Sign-In!");
        window.setTimeout(onSuccess, 600);
        return;
      }
      if (status === "needs_login") {
        setError("Finish signing in with your @srmist.edu.in Google account in the popup.");
        return;
      }
      setError("Skipp Sync extension did not respond. Reload the extension and try again.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sync via extension.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyBookmarklet = async () => {
    setError(null);
    const code = buildPortalBookmarklet(origin, handoffToken);
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      // Persist before listening: the bookmarklet carries this token, so the
      // token has to survive the PWA being evicted while the student is over
      // in Safari running it.
      savePendingHandoff(handoffToken);
      setWaitingHandoff(true);
      window.setTimeout(() => setCopied(false), 3000);
    } catch {
      setError("Could not copy automatically. Long-press the Skipp Sync link instead.");
    }
  };

  const handleOpenPortal = () => {
    savePendingHandoff(handoffToken);
    setWaitingHandoff(true);
    window.open(PORTAL_LOGIN_URL, "_blank", "noopener");
  };

  const handlePasteImport = async () => {
    if (!pastedHtml.trim()) {
      setError("Paste the attendance page HTML first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await importAttendanceHtml(pastedHtml);
      setDone("Attendance imported!");
      window.setTimeout(onSuccess, 600);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not parse pasted HTML.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 flex flex-col gap-3">
      {extensionInstalled ? (
        <>
          <div className="rounded-control border border-line bg-ink-2 p-4">
            <p className="text-body font-medium text-text-1">
              Skipp Sync extension connected
            </p>
            <p className="mt-1 text-callout text-text-2">
              Sign in once with your <strong>@srmist.edu.in</strong> Google account.
              After that, opening Skipp updates attendance automatically.
            </p>
          </div>
          <PortalStatus error={error} done={done} />
          <Button
            type="button"
            variant="primary"
            size="lg"
            full
            disabled={busy}
            onClick={() => void handleExtensionSync()}
          >
            {busy ? "Waiting for Google Sign-In..." : "Sync with Google"}
          </Button>
        </>
      ) : (
        <>
          <div className="rounded-control border border-line bg-ink-2 p-4">
            <p className="text-body font-medium text-text-1">
              SRM now requires Google Sign-In (@srmist.edu.in)
            </p>
            <p className="mt-1 text-callout text-text-2">
              NetID &amp; password login was turned off on Dec 15. Use the{" "}
              <strong>Skipp Sync</strong> desktop extension for automatic updates on
              every open, or sync in 1 tap with the bookmarklet below on mobile/desktop.
            </p>
          </div>

          <div className="rounded-control border border-line bg-ink-2 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-label uppercase text-text-3">
                1-Tap Bookmarklet Sync
              </span>
              {waitingHandoff && (
                <span className="text-caption text-text-2">Listening for sync...</span>
              )}
            </div>
            <ol className="space-y-1.5 text-callout text-text-2 list-decimal list-inside">
              <li>
                Save a bookmark named <strong>Skipp Sync</strong> and paste the
                copied script as its URL (once).
              </li>
              <li>
                Open the Student Portal and sign in with your{" "}
                <strong>@srmist.edu.in</strong> Google account.
              </li>
              <li>
                Tap the <strong>Skipp Sync</strong> bookmark on the portal page to
                bounce right back with updated attendance &amp; marks.
              </li>
            </ol>

            <div className="flex flex-col gap-2 pt-1 sm:flex-row">
              <Button
                type="button"
                variant="primary"
                size="md"
                full
                onClick={() => void handleCopyBookmarklet()}
              >
                {copied ? "Bookmarklet Copied!" : "1. Copy Bookmarklet"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="md"
                full
                onClick={handleOpenPortal}
              >
                2. Open Student Portal
              </Button>
            </div>

            <div className="flex items-center justify-between pt-1 text-caption text-text-3">
              <span>Desktop: drag to bookmarks bar →</span>
              <a
                href={bookmarkletHref}
                onClick={(e) => {
                  e.preventDefault();
                  void handleCopyBookmarklet();
                }}
                className="rounded-pill border border-line bg-surface px-2.5 py-1 font-medium text-text-1 hover:border-accent"
              >
                Skipp Sync
              </a>
            </div>
          </div>

          <PortalStatus error={error} done={done} />

          <button
            type="button"
            onClick={() => setShowFallback((v) => !v)}
            className="self-start text-caption text-text-3 underline underline-offset-2 hover:text-text-2"
          >
            {showFallback ? "Hide HTML fallback" : "Or paste portal HTML manually"}
          </button>

          {showFallback && (
            <div className="space-y-2 rounded-control border border-line bg-ink-2 p-3">
              <textarea
                value={pastedHtml}
                onChange={(e) => setPastedHtml(e.target.value)}
                rows={4}
                placeholder="Paste studentAttendanceDetails.jsp HTML source here..."
                className="w-full rounded-control border border-line bg-surface p-2 text-caption text-text-1 outline-none focus:border-accent"
              />
              <Button
                type="button"
                variant="secondary"
                size="md"
                full
                disabled={busy || !pastedHtml.trim()}
                onClick={() => void handlePasteImport()}
              >
                {busy ? "Parsing..." : "Import HTML"}
              </Button>
            </div>
          )}
        </>
      )}

      {onDismiss && (
        <Button type="button" variant="quiet" full onClick={onDismiss} disabled={busy}>
          {dismissLabel}
        </Button>
      )}

      <p className="px-1 text-center text-callout text-text-3">
        Skipp never asks for or stores your Google password.
      </p>
    </div>
  );
}
