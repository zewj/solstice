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

  const save = () => store.set("snippets", snippets);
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
        // There is no unregister, so a deleted snippet's command stays until restart.
        run: () => (find(s.id) ? run(find(s.id)) : solstice.ui.toast(`Snippet "${s.name}" was deleted`)),
      });
    }
  }

  const field = "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:inherit;font:inherit";

  function manage() {
    const body = document.createElement("div");
    body.className = "solstice-snippets";
    let editing = null;

    const render = () => {
      body.innerHTML = `
<style>
  .solstice-snippets :focus-visible { outline: 2px solid var(--text-base, #fff); outline-offset: 2px; }
  .solstice-snippets ul { list-style: none; margin: 0 0 16px; padding: 0; display: grid; gap: 8px; }
  .solstice-snippets li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .solstice-snippets li .name { flex: 1; min-width: 140px; overflow-wrap: anywhere; }
  .solstice-snippets label { cursor: pointer; }
</style>
<p role="note" style="margin:0 0 16px;padding:10px 12px;border:2px solid var(--text-base,#fff);border-radius:8px"><strong>Warning:</strong> ${WARNING}</p>
<h3 style="margin:0 0 8px;font-size:15px">Saved snippets</h3>
<ul></ul>
<h3 style="margin:0 0 8px;font-size:15px" id="solstice-snip-form-title"></h3>
<div style="display:grid;gap:8px">
  <label for="solstice-snip-name">Name</label>
  <input id="solstice-snip-name" autocomplete="off" style="${field}">
  <label for="solstice-snip-kind">Type</label>
  <select id="solstice-snip-kind" style="${field}"><option value="js">JavaScript</option><option value="css">CSS</option></select>
  <label for="solstice-snip-code">Code</label>
  <textarea id="solstice-snip-code" rows="8" spellcheck="false" style="${field};font:13px/1.5 Consolas,monospace;resize:vertical"></textarea>
  <p id="solstice-snip-error" aria-live="polite" style="margin:0"></p>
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
          s.auto = box.checked;
          save();
          applyCss();
        };
        auto.append(box, s.kind === "js" ? "Run at startup" : "Applied");
        li.append(name, auto);
        if (s.kind === "js") li.append(solstice.ui.button("Run", false, () => run(s)));
        li.append(
          solstice.ui.button("Edit", false, () => {
            editing = s;
            render();
            body.querySelector("#solstice-snip-name").focus();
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
                    snippets = snippets.filter((x) => x !== s);
                    if (editing === s) editing = null;
                    save();
                    applyCss();
                    render();
                    body.querySelector("#solstice-snip-name").focus(); // the Delete button that had focus is gone
                  },
                },
              ],
            }),
          ),
        );
        list.appendChild(li);
      }

      const $ = (id) => body.querySelector(id);
      $("#solstice-snip-form-title").textContent = editing ? `Edit "${editing.name}"` : "Add a snippet";
      if (editing) {
        $("#solstice-snip-name").value = editing.name;
        $("#solstice-snip-kind").value = editing.kind;
        $("#solstice-snip-code").value = editing.code;
      }
      const actions = $(".actions");
      if (editing) actions.append(solstice.ui.button("Cancel edit", false, () => ((editing = null), render())));
      actions.append(
        solstice.ui.button(editing ? "Save changes" : "Add snippet", true, () => {
          const name = $("#solstice-snip-name").value.trim();
          const code = $("#solstice-snip-code").value;
          if (!name || !code.trim()) {
            $("#solstice-snip-error").textContent = "Give the snippet a name and some code.";
            return;
          }
          const data = { name, kind: $("#solstice-snip-kind").value, code };
          if (editing) Object.assign(editing, data);
          else snippets.push({ id: Date.now().toString(36), auto: false, ...data });
          editing = null;
          save();
          applyCss();
          register();
          render();
          solstice.ui.toast(`Saved snippet "${name}"`);
        }),
      );
    };

    render();
    const { el } = solstice.ui.dialog({ title: "Snippets", body, width: "min(640px,92vw)" });
    el.querySelector("#solstice-snip-name")?.focus();
  }

  applyCss();
  register();
  for (const s of snippets) if (s.kind === "js" && s.auto) run(s);
})();
