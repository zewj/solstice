// Home Assistant: fires a Home Assistant webhook trigger when a track starts or playback pauses.
//   Palette: "Home Assistant: setup". Sends nothing until set up.
(async () => {
  await solstice.ready;
  const NAME = "Home Assistant";
  const store = solstice.storage("home-assistant");
  const EVENTS = { start: "Track starts", pause: "Pause" };
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);

  const hookUrl = (base, id) => {
    try {
      const u = new URL(base);
      if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || !id) return null;
      return `${u.origin}/api/webhook/${encodeURIComponent(id)}`; // origin only: a pasted dashboard URL (/lovelace/0) still works
    } catch {
      return null;
    }
  };

  // Home Assistant only parses JSON bodies sent as application/json, which would need a CORS preflight it
  // doesn't answer; so the fields also go in the query string (trigger.query in automations).
  function fire(url, fields) {
    const q = new URLSearchParams(Object.entries(fields).filter(([, v]) => v != null));
    return fetch(`${url}?${q}`, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(fields), signal: AbortSignal.timeout(10000) });
  }

  const fields = (event, s) => ({
    event,
    title: s?.item?.name,
    artist: (s?.item?.artists || []).map((a) => a.name).join(", "),
    album: s?.item?.album?.name,
    uri: s?.item?.uri,
  });

  // One request at a time: parallel ones can overtake each other, so automations could see "pause" before "start".
  let queue = Promise.resolve();
  function send(event, s) {
    const body = fields(event, s);
    queue = queue
      .then(() => {
        const cfg = store.get("config", null); // read when sending: it may be turned off while the event waits
        const url = cfg && hookUrl(cfg.base, cfg.id);
        if (url && cfg.events?.[event]) return fire(url, body);
      })
      .catch((e) => console.warn("[home-assistant]", e));
  }

  window.__solsticeHassOff?.(); // re-injecting must not leave the old watcher running
  // "start" fires the first time a new track is seen playing, so skipping while paused and then playing is a start.
  let prev = null, announced = null;
  window.__solsticeHassOff = solstice.player.onChange((s) => {
    const last = prev;
    prev = s;
    if (!s?.item) return;
    if (!last) return void (announced = s.item.uri); // first call is the state at load, not an event
    if (!s.isPaused && s.item.uri !== announced) (announced = s.item.uri), send("start", s);
    else if (s.isPaused && !last.isPaused && s.item.uri === last.item?.uri) send("pause", s);
  });

  const config = () => store.get("config", { base: "", id: "", events: { start: true, pause: true } });
  const save = (patch) => store.set("config", { ...config(), ...patch });
  async function test(url) {
    try {
      await fire(url, { event: "test", title: "Solstice test", artist: "Solstice" });
    } catch (e) {
      throw new Error(`Couldn't reach it: ${e?.message ?? e}`);
    }
    return "Sent. Check the automation's trace in Home Assistant.";
  }
  const INVALID = "Enter an http(s) address (without a user:password@ part) and a webhook ID.";
  const HOW =
    "In Home Assistant, add an automation with a Webhook trigger using this ID. Event, title, artist, album and uri " +
    "arrive as {{ trigger.query.title }} etc.";
  const TRACE = "Spotify can't read Home Assistant's reply, so check the automation's trace.";
  const HTTPS = "Use your Home Assistant's https address, such as Nabu Casa or your own certificate; plain http only works for localhost.";
  const PLAIN = "The webhook ID works like a password and is kept in Spotify's localStorage as plain text.";

  function setup() {
    const cfg = config();
    const field = "display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:inherit;font:inherit";
    const input = (text, type, value, placeholder) => {
      const l = document.createElement("label");
      l.style.cssText = "display:block;margin-top:12px";
      l.textContent = text;
      const i = Object.assign(document.createElement("input"), { type, value, placeholder, spellcheck: false, autocomplete: "off" });
      i.style.cssText = field;
      l.append(i);
      return [l, i];
    };
    const [baseL, base] = input("Home Assistant address", "text", cfg.base, "https://example.ui.nabu.casa");
    const [idL, id] = input("Webhook ID", "password", cfg.id, "spotify_now_playing");
    baseL.style.marginTop = "0";

    const set = document.createElement("fieldset");
    set.style.cssText = "border:0;padding:0;margin:16px 0 0;display:flex;gap:16px;flex-wrap:wrap";
    set.append(Object.assign(document.createElement("legend"), { textContent: "Trigger on" }));
    const boxes = Object.entries(EVENTS).map(([k, text]) => {
      const l = document.createElement("label");
      l.style.cssText = "display:flex;gap:6px;align-items:center;cursor:pointer;margin-top:6px";
      const c = Object.assign(document.createElement("input"), { type: "checkbox", checked: !!cfg.events?.[k] });
      l.append(c, text);
      set.append(l);
      return [k, c];
    });

    const note = document.createElement("p");
    note.style.cssText = "color:var(--text-subdued,#b3b3b3);font-size:13px;margin:12px 0 0";
    note.textContent = [HOW, TRACE, HTTPS, PLAIN].join(" ");
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.style.cssText = "margin:12px 0 0";
    const body = document.createElement("div");
    body.append(baseL, idL, set, note, status);

    const url = () => hookUrl(base.value.trim(), id.value.trim());
    const invalid = () => (status.textContent = INVALID);
    solstice.ui.dialog({
      title: "Home Assistant",
      body,
      width: "min(560px,90vw)",
      buttons: [
        {
          label: "Send test",
          onClick: async () => {
            if (!url()) return void invalid();
            status.textContent = "Sending…";
            try {
              status.textContent = await test(url());
            } catch (e) {
              status.textContent = e.message;
            }
          },
        },
        { label: "Cancel" },
        {
          label: "Save",
          primary: true,
          onClick: (close) => {
            if (!url()) return void invalid();
            save({
              base: base.value.trim(),
              id: id.value.trim(),
              events: Object.fromEntries(boxes.map(([k, c]) => [k, c.checked])),
            });
            close();
            page?.refresh();
            toast("saved");
          },
        },
      ],
    });
  }

  solstice.commands.register({ id: "home-assistant.setup", title: "Home Assistant: setup", keywords: "hass webhook automation smart home", run: setup });
  solstice.commands.register({
    id: "home-assistant.off",
    title: "Home Assistant: turn off",
    keywords: "hass webhook disable",
    run: () => (store.remove("config"), page?.refresh(), toast("off, setup removed")),
  });

  const page = solstice.settings?.register?.({
    file: "home-assistant.js",
    fields: [
      {
        type: "text",
        label: "Address",
        help: `${HTTPS} Sending starts once the address and webhook ID are both set.`,
        placeholder: "https://example.ui.nabu.casa",
        get: () => config().base,
        set(v) {
          if (!hookUrl(v.trim(), "x")) throw new Error("Enter an http(s) address without a user:password@ part.");
          save({ base: v.trim() });
        },
      },
      {
        type: "secret",
        label: "Webhook ID",
        help: `${HOW} ${PLAIN} "Turn off" erases it.`,
        get: () => config().id,
        set(v) {
          if (!v.trim()) throw new Error("Enter a webhook ID.");
          save({ id: v.trim() });
        },
      },
      ...Object.entries(EVENTS).map(([k, label]) => ({
        type: "toggle",
        label,
        get: () => !!config().events?.[k],
        set: (on) => save({ events: { ...config().events, [k]: on } }),
      })),
      {
        type: "button",
        label: "Connection",
        button: "Send test",
        help: TRACE,
        run() {
          const { base, id } = config();
          const url = hookUrl(base, id);
          if (!url) throw new Error(INVALID);
          return test(url);
        },
      },
    ],
    hideCommands: ["home-assistant.setup"],
  });
})();
