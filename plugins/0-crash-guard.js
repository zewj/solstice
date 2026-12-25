// Crash guard: notices Solstice files that keep throwing right after start and offers to switch them off.
//   "Crash guard: show recorded errors"  lists what it caught this session
// Named 0-... so it loads before the other files. Report-only: nothing is disabled without your click.
(() => {
  const START = Date.now();
  const WINDOW_MS = 30000;
  const LIMIT = 5;
  const counts = new Map();
  const warned = new Set();
  const log = [];

  const fileOf = (text) => (/\/solstice-ext\/([\w.-]+)/.exec(String(text || "")) || [])[1];

  function offerDisable(name) {
    const ui = window.solstice && window.solstice.ui;
    if (!ui) return console.error(`[crash-guard] ${name} keeps failing`);
    ui.toast(`${name} keeps failing`, 6000);
    ui.dialog({
      title: `${name} keeps failing`,
      body: `It threw ${counts.get(name)} errors in its first 30 seconds. Switch it off and reload Spotify? You can turn it back on in Solstice settings.`,
      buttons: [
        { label: "Not now" },
        {
          label: "Turn off and reload",
          primary: true,
          onClick: () => {
            let off = [];
            try {
              off = JSON.parse(localStorage.getItem("solstice.disabled") || "[]");
            } catch {} // unreadable: the loader treats it as empty too
            try {
              localStorage.setItem("solstice.disabled", JSON.stringify([...new Set(off).add(name)]));
            } catch (e) {
              console.error("[crash-guard]", e);
              return ui.toast(`Couldn't switch off ${name}: ${e.message}`, 6000); // reloading would only bring the errors back
            }
            location.reload();
          },
        },
      ],
    });
  }

  function record(name, message) {
    if (!name || name === "0-crash-guard.js") return;
    log.push({ name, message: String(message).slice(0, 300), at: Date.now() - START });
    if (log.length > 100) log.shift();
    if (Date.now() - START > WINDOW_MS) return;
    const n = (counts.get(name) || 0) + 1;
    counts.set(name, n);
    if (n > LIMIT && !warned.has(name)) {
      warned.add(name);
      offerDisable(name);
    }
  }

  window.addEventListener("error", (e) => {
    try {
      record(fileOf(e.filename) || fileOf(e.error && e.error.stack), e.message);
    } catch {}
  });
  window.addEventListener("unhandledrejection", (e) => {
    try {
      const r = e.reason;
      record(fileOf(r && r.stack), (r && r.message) || r);
    } catch {}
  });

  try {
    window.solstice.commands.register({
      id: "crash-guard.log",
      title: "Crash guard: show recorded errors",
      keywords: "errors debug",
      run: () => {
        const text = log.length
          ? log.map((l) => `${(l.at / 1000).toFixed(1)} s  ${l.name}: ${l.message}`).join("\n")
          : "No errors from Solstice files this session.";
        const pre = Object.assign(document.createElement("pre"), { textContent: text });
        pre.style.cssText = "white-space:pre-wrap;font:12px ui-monospace,monospace;margin:0";
        window.solstice.ui.dialog({ title: "Crash guard", body: pre });
      },
    });
  } catch (e) {
    console.error("[crash-guard]", e);
  }
})();
