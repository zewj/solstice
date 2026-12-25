// Queue Saver: save what's playing plus everything coming up under a name, and queue it again later.
// Palette: "Queue Saver: save queue", "Queue Saver: saved queues" (restore or delete).
(async () => {
  await solstice.ready;
  const store = solstice.storage("queue-saver");
  const toast = (t) => solstice.ui.toast(`Queue Saver: ${t}`);
  const el = (tag, props, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };

  let redrawPage = null; // set while the plugin's page is open

  /** Fills `list` with the saved queues, newest first. `onEmpty` runs after the last one is deleted. */
  function fill(list, onRestore, onEmpty) {
    const queues = store.get("queues", {});
    const names = Object.keys(queues).sort((a, b) => queues[b].at - queues[a].at);
    list.style.cssText = "list-style:none;margin:0;padding:0;display:grid;gap:8px";
    list.replaceChildren();
    names.forEach((name, i) => {
      const label = el("span", { textContent: `${name} · ${queues[name].uris.length} tracks` });
      label.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      const row = el(
        "li",
        {},
        label,
        solstice.ui.button("Restore", true, () => {
          onRestore();
          Promise.resolve(solstice.player.queue(...queues[name].uris))
            .then(() => toast(`queued "${name}"`))
            .catch((e) => toast(`restore failed: ${e?.message ?? e}`));
        }),
        solstice.ui.button("Delete", false, async () => {
          if (!(await solstice.ui.confirm("Delete saved queue?", `"${name}" will be removed.`, "Delete"))) return;
          const all = store.get("queues", {});
          delete all[name];
          store.set("queues", all);
          redrawPage?.();
          fill(list, onRestore, onEmpty);
          const next = list.children[Math.min(i, list.children.length - 1)];
          if (next) next.querySelector("button").focus();
          else onEmpty();
        }),
      );
      row.style.cssText = "display:flex;gap:8px;align-items:center";
      list.append(row);
    });
  }

  async function save(name) {
    if (Object.hasOwn(store.get("queues", {}), name) &&
      !(await solstice.ui.confirm("Replace saved queue?", `A queue named "${name}" is already saved. Replace it?`, "Replace"))) return;
    const q = await solstice.player.api.getQueue();
    if (!Array.isArray(q?.queued)) {
      console.warn("[queue-saver] getQueue returned", q);
      return toast("couldn't read the queue (Spotify changed?)");
    }
    // Ads and other non-playable rows are dropped.
    const uris = [solstice.player.state()?.item, ...q.queued, ...(q.nextUp ?? [])]
      .map((i) => i?.uri)
      .filter((u) => /^spotify:(track|episode|local):/.test(u ?? ""));
    if (!uris.length) return toast("nothing to save");
    store.set("queues", { ...store.get("queues", {}), [name]: { at: Date.now(), uris } });
    redrawPage?.();
    toast(`saved "${name}" (${uris.length} tracks)`);
  }

  solstice.commands.register({
    id: "queue-saver.save",
    title: "Queue Saver: save queue",
    run() {
      const input = el("input", { type: "text", value: new Date().toLocaleString() });
      input.setAttribute("aria-label", "Name");
      input.style.cssText =
        "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);" +
        "background:var(--background-base,#121212);color:var(--text-base,#fff);font:inherit";
      const ok = (close) => {
        const name = input.value.trim();
        if (!name) return input.focus();
        close();
        save(name).catch((e) => toast(`save failed: ${e?.message ?? e}`));
      };
      const { el: dlg } = solstice.ui.dialog({
        title: "Save queue as",
        body: input,
        buttons: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: ok }],
      });
      input.onkeydown = (e) => e.key === "Enter" && ok(() => dlg.close());
      input.select();
    },
  });

  solstice.commands.register({
    id: "queue-saver.list",
    title: "Queue Saver: saved queues",
    keywords: "restore load",
    run() {
      if (!Object.keys(store.get("queues", {})).length) return toast("nothing saved yet");
      const list = el("ul");
      const { close } = solstice.ui.dialog({ title: "Saved queues", body: list });
      fill(list, close, close);
    },
  });

  solstice.settings?.register?.({
    file: "queue-saver.js",
    title: "Saved queues",
    render(container) {
      const list = el("ul");
      const empty = el("p", { textContent: "Nothing saved yet.", tabIndex: -1 });
      const draw = () => {
        fill(list, () => {}, () => empty.focus());
        empty.hidden = list.children.length > 0;
      };
      container.append(list, empty);
      redrawPage = draw;
      draw();
      return () => {
        if (redrawPage === draw) redrawPage = null;
      };
    },
    hideCommands: ["queue-saver.list"],
  });
})();
