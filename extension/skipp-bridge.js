(() => {
  const EXT_VERSION = "1.0.0";
  const ROOT_ATTR = "data-skipp-extension";

  try {
    document.documentElement.setAttribute(ROOT_ATTR, EXT_VERSION);
    window.dispatchEvent(
      new CustomEvent("skipp:extension-ready", { detail: { version: EXT_VERSION } })
    );
  } catch {
    // Ignore if DOM isn't ready yet; DOMContentLoaded listener below covers it.
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.setAttribute(ROOT_ATTR, EXT_VERSION);
    window.dispatchEvent(
      new CustomEvent("skipp:extension-ready", { detail: { version: EXT_VERSION } })
    );
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "skipp-app") return;

    if (data.type === "SKIPP_PING") {
      window.postMessage(
        {
          source: "skipp-extension",
          type: "SKIPP_PONG",
          requestId: data.requestId,
          version: EXT_VERSION,
        },
        window.location.origin
      );
      return;
    }

    if (data.type === "SKIPP_SYNC_REQUEST") {
      chrome.runtime.sendMessage(
        {
          type: "SYNC_PORTAL",
          interactive: Boolean(data.interactive),
        },
        (response) => {
          const runtimeErr = chrome.runtime.lastError?.message;
          window.postMessage(
            {
              source: "skipp-extension",
              type: "SKIPP_SYNC_RESULT",
              requestId: data.requestId,
              ...(runtimeErr
                ? { ok: false, error: runtimeErr }
                : response || { ok: false, error: "No response from extension." }),
            },
            window.location.origin
          );
        }
      );
    }
  });
})();
