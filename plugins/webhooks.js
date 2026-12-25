// Webhooks: POSTs a JSON event to your URLs when a track starts, pauses or resumes.
//   Settings: on its Solstice page, or palette "Webhooks: settings". Sends nothing until you add a URL.
(async () => {
  await solstice.ready;
  const NAME = "Webhooks";
  const store = solstice.storage("webhooks");
  const EVENTS = { start: "Track starts", pause: "Pause", resume: "Resume" };
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);

  // Why a URL can't be used, or "" if it can. Credentials in a URL would end up in logs and the Network panel.
  const problem = (s) => {
    try {
      const u = new URL(s);
      if (!["http:", "https:"].includes(u.protocol)) return "not an http(s) URL";
      return u.username || u.password ? "remove the user:password@ part (put a token in the path or query instead)" : "";
    } catch {
      return "not an http(s) URL";
    }
  };
  const host = (s) => {
    try {
      return new URL(s).host;
    } catch {
      return ""; // may still hold a token, e.g. when only the https:// is missing
    }
  };
  // How messages name a URL: by position and host, since the path or query can hold a token.
  const name = (u, i) => `URL ${i + 1}${host(u) && ` (${host(u)})`}`;

  const payload = (event, s) => ({
    event,
    at: new Date().toISOString(),
    track: s?.item && {
      uri: s.item.uri,
      name: s.item.name,
      artists: (s.item.artists || []).map((a) => a.name),
      album: s.item.album?.name,
      durationMs: s.item.duration?.milliseconds,
    },
    context: s?.context?.uri,
  });

  // text/plain keeps it a "simple" request (no CORS preflight); with no-cors the response can't be read.
  const post = (url, body, mode = "no-cors") =>
    fetch(url, { method: "POST", mode, headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });

  // One request at a time per URL: parallel ones can overtake each other, so a server could see "pause" before "start".
  const queues = new Map();
  function send(event, s) {
    if (!store.get("events", { start: true, pause: true, resume: true })[event]) return;
    const body = payload(event, s);
    for (const url of new Set(store.get("urls", []).filter((u) => !problem(u)))) {
      const next = (queues.get(url) ?? Promise.resolve())
        .then(() => store.get("urls", []).includes(url) && post(url, body)) // the URL may be removed while the event waits
        .catch((e) => console.warn(`[webhooks] ${host(url)}`, e));
      queues.set(url, next);
    }
  }

  // Re-injecting the file must not leave the old watcher running.
  window.__solsticeWebhooksOff?.();
  // "start" fires the first time a new track is seen playing, so skipping while paused and then playing is a start.
  let prev = null, announced = null;
  window.__solsticeWebhooksOff = solstice.player.onChange((s) => {
    const last = prev;
    prev = s;
    if (!s?.item) return;
    if (!last) return void (announced = s.item.uri); // first call is the state at load, not an event
    if (!s.isPaused && s.item.uri !== announced) (announced = s.item.uri), send("start", s);
    else if (s.item.uri === last.item?.uri && s.isPaused !== last.isPaused) send(s.isPaused ? "pause" : "resume", s);
  });

  // Test with a fixed sample so no listening data leaves the machine while you set things up.
  // shortcut: tries a readable cors POST, then no-cors; a server without CORS gets both. Fine for a manual test.
  async function test(url) {
    const sample = { ...payload("test", null), track: { uri: "spotify:track:test", name: "Solstice test", artists: ["Solstice"] } };
    try {
      const r = await post(url, sample, "cors");
      return `HTTP ${r.status}`;
    } catch (e) {
      if (e?.name === "TimeoutError") return "no answer within 10 seconds";
      try {
        await post(url, sample);
        return "sent; the server doesn't allow reading its reply (CORS), so delivery can't be confirmed";
      } catch (e) {
        return `failed: ${e?.message ?? e}`;
      }
    }
  }

  // The form, for the dialog and the Solstice page. sendTest() and save() report problems in the form; save() returns what it did, or "".
  function form() {
    const field = "display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:inherit;font:inherit";
    const checkbox = (text) => {
      const l = document.createElement("label");
      l.style.cssText = "display:flex;gap:6px;align-items:center;cursor:pointer;margin-top:6px";
      const c = Object.assign(document.createElement("input"), { type: "checkbox" });
      l.append(c, text);
      return [l, c];
    };
    const body = document.createElement("div");
    const label = document.createElement("label");
    label.textContent = "URLs, one per line (http or https)";
    const area = document.createElement("textarea");
    area.rows = 4;
    area.spellcheck = false;
    area.placeholder = "https://example.com/hook";
    area.style.cssText = field;
    label.append(area);

    // Saved URLs can hold tokens, so they start as dots.
    const [showLabel, show] = checkbox("Show URLs");
    const mask = () => (area.style.webkitTextSecurity = show.checked ? "none" : "disc");
    show.onchange = mask;

    const set = document.createElement("fieldset");
    set.style.cssText = "border:0;padding:0;margin:16px 0 0;display:flex;gap:16px;flex-wrap:wrap";
    set.append(Object.assign(document.createElement("legend"), { textContent: "Send on" }));
    const boxes = Object.entries(EVENTS).map(([k, text]) => {
      const [l, c] = checkbox(text);
      set.append(l);
      return [k, c];
    });

    const note = document.createElement("p");
    note.style.cssText = "color:var(--text-subdued,#b3b3b3);font-size:13px;margin:12px 0 0";
    note.textContent =
      "Events are sent as a JSON body with Content-Type text/plain and no-cors, so Spotify can't read the replies. " +
      "Use https; plain http only works for localhost (Spotify blocks it to LAN and public addresses). A test may arrive twice at servers without CORS.";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.style.cssText = "margin:12px 0 0;white-space:pre-wrap";
    body.append(label, showLabel, set, note, status);

    const load = () => {
      const urls = store.get("urls", []), ev = store.get("events", { start: true, pause: true, resume: true });
      area.value = urls.join("\n");
      for (const [k, c] of boxes) c.checked = !!ev[k];
      show.checked = !urls.length;
      mask();
      status.textContent = "";
    };
    load();

    const read = () => [...new Set(area.value.split("\n").map((s) => s.trim()).filter(Boolean))];
    const valid = () => {
      const bad = read().flatMap((u, i) => (problem(u) ? `${name(u, i)}: ${problem(u)}` : []));
      if (bad.length) status.textContent = `Can't use: ${bad.join("; ")}`;
      return !bad.length;
    };
    return {
      body,
      status,
      load,
      async sendTest() {
        if (!valid()) return;
        if (!read().length) return void (status.textContent = "Add a URL first.");
        status.textContent = "Sending…";
        const lines = await Promise.all(read().map(async (u, i) => `${name(u, i)}: ${await test(u)}`));
        status.textContent = lines.join("\n");
      },
      save() {
        if (!valid()) return "";
        const urls = read();
        store.set("urls", urls);
        store.set("events", Object.fromEntries(boxes.map(([k, c]) => [k, c.checked])));
        page?.load(); // also after a save in the dialog, or the page would keep the old values
        return urls.length ? `sending to ${urls.length} URL${urls.length > 1 ? "s" : ""}` : "off (no URLs)";
      },
    };
  }

  let page = null; // the form on the Solstice page while that is open
  solstice.settings?.register?.({
    file: "webhooks.js",
    render(container) {
      const f = (page = form());
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin-top:16px";
      const save = () => {
        const done = f.save();
        if (done) f.status.textContent = `Saved: ${done}.`;
      };
      row.append(solstice.ui.button("Save", true, save), solstice.ui.button("Send test", false, f.sendTest));
      container.append(f.body, row);
      return () => {
        if (page === f) page = null;
      };
    },
    hideCommands: ["webhooks.settings"],
  });

  function settings() {
    const f = form();
    solstice.ui.dialog({
      title: "Webhooks",
      body: f.body,
      width: "min(560px,90vw)",
      buttons: [
        { label: "Send test", onClick: f.sendTest },
        { label: "Cancel" },
        {
          label: "Save",
          primary: true,
          onClick: (close) => {
            const done = f.save();
            if (!done) return;
            close();
            toast(done);
          },
        },
      ],
    });
  }

  solstice.commands.register({ id: "webhooks.settings", title: "Webhooks: settings", keywords: "http post integration url", run: settings });
})();
