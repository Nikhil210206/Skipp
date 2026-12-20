const syncBtn = document.getElementById("syncBtn");
const openSkippBtn = document.getElementById("openSkippBtn");
const statusEl = document.getElementById("status");

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = kind;
}

syncBtn.addEventListener("click", () => {
  syncBtn.disabled = true;
  setStatus("Checking Student Portal session...");

  chrome.runtime.sendMessage({ type: "SYNC_PORTAL", interactive: true }, (res) => {
    syncBtn.disabled = false;
    if (chrome.runtime.lastError) {
      setStatus(chrome.runtime.lastError.message, "err");
      return;
    }
    if (res?.ok) {
      setStatus("Portal session ready! Open Skipp to view updated attendance.", "ok");
    } else {
      setStatus(res?.error || "Could not verify Student Portal session.", "err");
    }
  });
});

openSkippBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: "https://skipp.life/dashboard" });
});
