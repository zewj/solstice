// Snippet runner: keep small JS and CSS snippets; run JS on demand or at startup, switch CSS on and off.
//   Palette: "Snippet runner: manage snippets", "Snippet runner: run <name>" (one per JS snippet)
// JS snippets run with full access to Spotify and your account, same as an extension file.
(async () => {
  await solstice.ready;

  const store = solstice.storage("snippet-runner");
  const WARNING =
    "JavaScript snippets run with full access to Spotify and your logged-in account: they can read your library, " +
    "play, delete playlists, and send data anywhere. Only save code you wrote or fully understand.";
  let snippets = store.get("snippets", []); // [{ id, name, kind: "js" | "css", code, auto }]

  /** Stores first, so a full localStorage never leaves the list and the saved copy different. */
  function save(next) {
    try {
      store.set("snippets", next);
    } catch (e) {
      console.error("[snippet-runner]", e);
      solstice.ui.toast(`Snippets couldn't be saved: ${e?.message ?? e}`, 6000);
      return false;
    }
    const gone = snippets.filter((s) => s.kind === "js" && next.find((x) => x.id === s.id)?.kind !== "js");
    snippets = next;
    for (const s of gone) solstice.commands.unregister?.(`snippet-runner.run.${s.id}`);
    applyCss();
    return true;
  }
  const find = (id) => snippets.find((s) => s.id === id);

  function run(s) {
    try {
      const result = new Function(s.code)();
      Promise.resolve(result).catch((e) => solstice.ui.toast(`Snippet "${s.name}" failed: ${e?.message ?? e}`));
    } catch (e) {
      const why = e instanceof EvalError ? "Spotify's security policy blocked it" : e?.message ?? e;
      solstice.ui.toast(`Snippet "${s.name}" failed: ${why}`);
    }
  }

  function applyCss() {
    for (const el of document.querySelectorAll("style[data-solstice-snippet]")) el.remove();
    for (const s of snippets) {
      if (s.kind !== "css" || !s.auto) continue;
      const style = document.createElement("style");
      style.dataset.solsticeSnippet = s.id;
      style.textContent = s.code;
      document.body.appendChild(style);
    }
  }

  function register() {
    solstice.commands.register({ id: "snippet-runner.manage", title: "Snippet runner: manage snippets", keywords: "script code css js custom", run: manage });
    for (const s of snippets) {
      if (s.kind !== "js") continue;
      solstice.commands.register({
        id: `snippet-runner.run.${s.id}`,
        title: `Snippet runner: run ${s.name}`,
        keywords: "snippet script js",
        // On a loader without commands.unregister, the command of a snippet that was deleted or turned into CSS stays until restart.
        run: () => {
          const now = find(s.id);
          if (now?.kind === "js") run(now);
          else solstice.ui.toast(now ? `Snippet "${now.name}" is CSS now` : `Snippet "${s.name}" was deleted`);
        },
      });
    }
  }

  const field = "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:inherit;font:inherit";

  let page = null; // the manager on the plugin's page, while that is open

  /** The manager for the dialog, or for the plugin's page. */
  function buildManager(onPage) {
    const h = onPage ? "h5" : "h3";
    const end = onPage ? "-page" : ""; // the dialog can open over the page: ids must differ
    const note = onPage ? "" : ";padding:10px 12px;border:2px solid var(--text-base,#fff);border-radius:8px";
    const fields = ["name", "kind", "code"].map((k) => `#solstice-snip-${k}${end}`);
    const body = document.createElement("div");
    body.className = "solstice-snippets";
    let editing = null;
    let clean = []; // the form as last drawn, to tell unsaved typing apart
    const values = () => fields.map((f) => body.querySelector(f).value);
    const put = (next) => {
      if (!save(next)) return false;
      if (!onPage) page?.redraw();
      return true;
    };
    /** Draws the current snippets again and keeps unsaved typing. */
    const redraw = () => {
      const draft = values();
      const dirty = draft.some((v, i) => v !== clean[i]);
      editing = (editing && find(editing.id)) ?? null;
      render();
      if (dirty) fields.forEach((f, i) => (body.querySelector(f).value = draft[i]));
    };

    const render = () => {
      body.innerHTML = `
<style>
  .solstice-snippets :focus-visible { outline: 2px solid var(--text-base, #fff); outline-offset: 2px; }
  .solstice-snippets ul { list-style: none; margin: 0 0 16px; padding: 0; display: grid; gap: 8px; }
  .solstice-snippets li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .solstice-snippets li .name { flex: 1; min-width: 140px; overflow-wrap: anywhere; }
  .solstice-snippets label { cursor: pointer; }
</style>
<p role="note" style="margin:0 0 16px${note}"><strong>Warning:</strong> ${WARNING}</p>
<${h} style="margin:0 0 8px;font-size:15px">Saved snippets</${h}>
<ul></ul>
<${h} style="margin:0 0 8px;font-size:15px" class="form-title"></${h}>
<div style="display:grid;gap:8px">
  <label for="solstice-snip-name${end}">Name</label>
  <input id="solstice-snip-name${end}" autocomplete="off" style="${field}">
  <label for="solstice-snip-kind${end}">Type</label>
  <select id="solstice-snip-kind${end}" style="${field}"><option value="js">JavaScript</option><option value="css">CSS</option></select>
  <label for="solstice-snip-code${end}">Code</label>
  <textarea id="solstice-snip-code${end}" rows="8" spellcheck="false" style="${field};font:13px/1.5 Consolas,monospace;resize:vertical"></textarea>
  <p class="error" aria-live="polite" style="margin:0"></p>
  <div class="actions" style="display:flex;gap:8px;justify-content:flex-end"></div>
</div>`;
      const list = body.querySelector("ul");
      if (!snippets.length) {
        list.innerHTML = `<li style="color:var(--text-subdued,#b3b3b3)">No snippets yet. Add one below.</li>`;
      }
      for (const s of snippets) {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = `${s.name} (${s.kind === "js" ? "JavaScript" : "CSS"})`;
        const auto = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = !!s.auto;
        box.style.cssText = "margin:0 6px 0 0;cursor:pointer";
        box.onchange = () => {
          if (!put(snippets.map((x) => (x.id === s.id ? { ...x, auto: box.checked } : x)))) box.checked = !box.checked;
        };
        auto.append(box, s.kind === "js" ? "Run at startup" : "Applied");
        li.append(name, auto);
        if (s.kind === "js") li.append(solstice.ui.button("Run", false, () => run(s)));
        li.append(
          solstice.ui.button("Edit", false, () => {
            editing = s;
            render();
            body.querySelector(fields[0]).focus();
          }),
          solstice.ui.button("Delete", false, () =>
            solstice.ui.dialog({
              title: `Delete "${s.name}"?`,
              body: "This can't be undone.",
              buttons: [
                { label: "Cancel" },
                {
                  label: "Delete",
                  primary: true,
                  onClick: (close) => {
                    close();
                    if (!put(snippets.filter((x) => x.id !== s.id))) return;
                    if (editing?.id === s.id) (editing = null), render();
                    else redraw(); // unsaved work on another snippet
                    body.querySelector(fields[0]).focus(); // the Delete button that had focus is gone
                  },
                },
              ],
            }),
          ),
        );
        list.appendChild(li);
      }

      const $ = (id) => body.querySelector(id);
      $(".form-title").textContent = editing ? `Edit "${editing.name}"` : "Add a snippet";
      if (editing) {
        [editing.name, editing.kind, editing.code].forEach((v, i) => ($(fields[i]).value = v));
      }
      clean = values();
      const actions = $(".actions");
      if (editing) actions.append(solstice.ui.button("Cancel edit", false, () => ((editing = null), render())));
      actions.append(
        solstice.ui.button(editing ? "Save changes" : "Add snippet", true, () => {
          const [rawName, kind, code] = values();
          const name = rawName.trim();
          if (!name || !code.trim()) {
            $(".error").textContent = "Give the snippet a name and some code.";
            return;
          }
          const data = { name, kind, code };
          // A new type starts switched off: an applied stylesheet must not become code that runs at startup.
          const edit = (x) => ({ ...x, ...data, auto: x.kind === data.kind && x.auto });
          const next = editing
            ? snippets.map((x) => (x.id === editing.id ? edit(x) : x))
            : [...snippets, { id: Date.now().toString(36), auto: false, ...data }];
          if (!put(next)) return; // the form keeps the text
          editing = null;
          register();
          render();
          solstice.ui.toast(`Saved snippet "${name}"`);
        }),
      );
    };

    render();
    return { body, redraw };
  }

  function manage() {
    const { el } = solstice.ui.dialog({ title: "Snippets", body: buildManager(false).body, width: "min(640px,92vw)" });
    el.querySelector("#solstice-snip-name")?.focus();
  }

  applyCss();
  register();
  solstice.settings?.register?.({
    file: "snippet-runner.js",
    render(container) {
      page = buildManager(true);
      container.append(page.body);
      return () => (page = null);
    },
    hideCommands: ["snippet-runner.manage"],
  });

  // A startup snippet that hangs or reloads Spotify would lock you out of this dialog, so sit out one start
  // after three in a row that didn't last 10 s.
  const startup = snippets.filter((s) => s.kind === "js" && s.auto);
  if (startup.length) {
    const unsettled = store.get("unsettledStarts", 0);
    const skip = unsettled >= 3;
    try {
      store.set("unsettledStarts", skip ? 0 : unsettled + 1);
      if (!skip) setTimeout(() => store.remove("unsettledStarts"), 10000);
    } catch (e) {
      console.error("[snippet-runner]", e);
    }
    if (skip) solstice.ui.toast("Startup snippets skipped: Spotify closed or reloaded right after the last 3 starts. Check them in Snippet runner.", 10000);
    else for (const s of startup) run(s);
  }
})();
