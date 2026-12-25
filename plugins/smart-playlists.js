// Smart playlists: rules over your Liked Songs (artist is/contains, liked after, duration, explicit) that
// rebuild into a real playlist on demand. Rebuilding replaces that playlist's contents (it asks before removing tracks).
//   Palette: "Smart playlists: new smart playlist", "Smart playlists: rebuild all", "Smart playlists: rebuild one", "Smart playlists: delete a rule"
(async () => {
  await solstice.ready;

  const NAME = "Smart playlists";
  const NS = "smart-playlists";

  // --- shared helpers (same block in every Library & playlists plugin; files load independently) ---
  const PAGE = 100;
  const LIKED = "liked";
  const oops = (what, raw) => Object.assign(new Error(what), { what, raw });
  // Every command runs through this: nothing ever throws out of a callback.
  const safe = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      console.warn(`[${NAME}]`, e?.what ?? "", e?.raw ?? e);
      solstice.ui.toast(`${NAME}: couldn't ${e?.what ?? "finish"} (Spotify changed?)`);
    }
  };
  const store = solstice.storage(NS);
  const save = (key, value) => {
    try {
      store.set(key, value);
      return true;
    } catch (e) {
      console.warn(`[${NAME}] storage full?`, e);
      solstice.ui.toast(`${NAME}: couldn't save (storage full?)`);
      return false;
    }
  };

  // Reads every page; throws when the shape is unexpected or the read comes back short,
  // so destructive actions never run on a partial list.
  async function readAll(fetchPage, what) {
    const out = [];
    let total = null;
    let firstUri;
    for (;;) {
      const r = await fetchPage(out.length, PAGE);
      const items = Array.isArray(r?.items) ? r.items : null;
      if (!items) throw oops(what, r);
      if (typeof r.totalLength === "number") total = r.totalLength;
      const first = items[0]?.uid ?? items[0]?.uri; // uid: the same song can sit at offset 0 and 100
      if (!items.length || (out.length && first && first === firstUri)) break; // offset ignored
      firstUri = first;
      out.push(...items);
      if (total != null && out.length >= total) break; // no total: keep going until an empty page (Spotify may cap below PAGE)
    }
    if (total != null && out.length < total) throw oops(`${what} completely (got ${out.length} of ${total})`, out);
    return out.filter(Boolean);
  }

  const norm = (t) => {
    const rel = t.album?.releaseDate ?? t.album?.date ?? t.album?.release ?? t.releaseDate;
    const relStr = typeof rel === "object" && rel ? rel.isoString ?? rel.year : rel;
    return {
      uri: t.uri,
      uid: t.uid,
      name: t.name ?? "",
      artists: (t.artists || []).map((a) => a?.name).filter(Boolean),
      album: t.album?.name ?? "",
      albumUri: t.album?.uri,
      ms: t.duration?.milliseconds ?? (typeof t.duration === "number" ? t.duration : null),
      addedAt: t.addedAt ? +new Date(t.addedAt) || null : null,
      explicit: !!(t.isExplicit ?? t.explicit),
      released: relStr != null && !isNaN(Date.parse(String(relStr))) ? Date.parse(String(relStr)) : null, // 0 = 1970 is a real date
    };
  };

  /** Tracks of a playlist uri, or of Liked Songs when uri === LIKED. */
  async function readTracks(uri) {
    const items = await readAll(
      (offset, limit) =>
        uri === LIKED ? solstice.library.getTracks({ offset, limit }) : solstice.playlists.getContents(uri, { offset, limit }),
      "read tracks",
    );
    return items.filter((t) => typeof t?.uri === "string").map(norm);
  }

  /** The user's playlists as [{uri, name, owned}]. RootlistAPI first, then the library filtered to playlists. */
  async function listPlaylists() {
    // Folders hold their playlists under `items`; asking for { flatten: true } drops those playlists.
    const flat = (list) => list.flatMap((i) => (i?.type === "folder" ? flat(i.items || []) : [i]));
    let raw;
    try {
      raw = await solstice.service("RootlistAPI").getContents();
    } catch (e) {
      raw = e;
    }
    let items = Array.isArray(raw?.items) ? flat(raw.items) : null;
    if (!items) {
      try {
        const lib = solstice.library;
        const f = lib.getContentsPrimaryFilterId?.("playlist");
        items = await readAll((offset, limit) => lib.getContents({ offset, limit, ...(f ? { filters: [f] } : {}) }), "read playlists");
      } catch (e) {
        throw oops("read playlists", [raw, e]);
      }
    }
    const list = items
      .filter((p) => typeof p?.uri === "string" && p.uri.startsWith("spotify:playlist:"))
      .map((p) => ({ uri: p.uri, name: p.name ?? p.uri, owned: p.isOwnedBySelf ?? p.owner?.isSelf ?? false }));
    // Zero playlists is a real (empty) library; items without a uri mean the API shape changed.
    if (!list.length && items.some((p) => typeof p?.uri !== "string")) throw oops("read playlists", raw);
    return list;
  }

  async function createPlaylist(name) {
    const r = await solstice.service("RootlistAPI").createPlaylist(name, { before: "start" });
    const uri = typeof r === "string" ? r : r?.uri;
    if (typeof uri !== "string" || !uri.startsWith("spotify:playlist:")) throw oops("create a playlist", r);
    return uri;
  }

  /** Appends uris in order. Tries {after:"end"}; if Spotify rejects that, inserts chunks in reverse at {before:"start"}. */
  async function addTracks(playlist, uris) {
    const chunks = [];
    for (let i = 0; i < uris.length; i += PAGE) chunks.push(uris.slice(i, i + PAGE));
    if (!chunks.length) return;
    try {
      await solstice.playlists.add(playlist, chunks[0], { after: "end" });
    } catch (e) {
      console.warn(`[${NAME}] add {after:"end"} failed, trying {before:"start"}`, e);
      for (const c of chunks.reverse()) await solstice.playlists.add(playlist, c, { before: "start" });
      return;
    }
    for (const c of chunks.slice(1)) await solstice.playlists.add(playlist, c, { after: "end" });
  }

  /** Removes exactly these rows (by uid, so other copies of the same song stay). */
  async function removeRows(playlist, rows) {
    if (rows.some((t) => !t.uid)) throw oops("remove tracks safely (Spotify gave no track uids)", rows[0]);
    for (let i = 0; i < rows.length; i += PAGE)
      await solstice.playlists.remove(playlist, rows.slice(i, i + PAGE).map(({ uri, uid }) => ({ uri, uid })));
  }

  const INPUT_CSS =
    "padding:8px;border-radius:4px;font:14px system-ui,sans-serif;color:var(--text-base,#fff);" +
    "background:var(--background-tinted-base,#2a2a2a);border:1px solid var(--essential-subdued,#7c7c7c)";

  /** Dialog form. fields: [{key, label, options?:[[value,text]], multiple?, type?, value?}]. Resolves values or null. */
  function form(title, fields, okLabel = "OK") {
    return new Promise((resolve) => {
      const body = document.createElement("div");
      body.style.cssText = "display:grid;gap:12px";
      const inputs = {};
      for (const f of fields) {
        const label = document.createElement("label");
        label.style.cssText = "display:grid;gap:4px;font-size:13px;color:var(--text-subdued,#b3b3b3)";
        let el;
        if (f.options) {
          el = document.createElement("select");
          el.multiple = !!f.multiple;
          if (f.multiple) el.size = Math.min(10, f.options.length);
          for (const [value, text] of f.options) el.add(new Option(text, value, false, value === f.value));
        } else {
          el = document.createElement("input");
          el.type = f.type || "text";
          if (el.type === "checkbox") el.checked = !!f.value;
          else el.value = f.value ?? "";
        }
        if (el.type !== "checkbox") el.style.cssText = INPUT_CSS;
        label.append(f.label, el);
        body.append(label);
        inputs[f.key] = el;
      }
      let done = false;
      const read = () =>
        Object.fromEntries(
          Object.entries(inputs).map(([k, el]) => [
            k,
            el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.type === "checkbox" ? el.checked : el.value,
          ]),
        );
      const d = solstice.ui.dialog({
        title,
        body,
        buttons: [
          { label: "Cancel" },
          {
            label: okLabel,
            primary: true,
            onClick: (close) => {
              done = true;
              resolve(read());
              close();
            },
          },
        ],
      });
      d.el.addEventListener("close", () => done || resolve(null));
      inputs[fields[0]?.key]?.focus();
    });
  }

  /** Scrollable list of lines for a result dialog body. */
  function listBody(intro, lines) {
    const wrap = document.createElement("div");
    const p = document.createElement("p");
    p.textContent = intro;
    p.style.cssText = "margin:0 0 8px;color:var(--text-subdued,#b3b3b3)";
    const ol = document.createElement("ol");
    ol.style.cssText = "margin:0;padding-left:20px;max-height:50vh;overflow:auto;display:grid;gap:4px";
    for (const line of lines) ol.append(Object.assign(document.createElement("li"), { textContent: line }));
    wrap.append(p, ol);
    return wrap;
  }

  /** Checkbox list for a confirm dialog. rows: [{text, checked}]. checked() returns the ticked indices. */
  function checkBody(intro, rows) {
    const wrap = document.createElement("div");
    const p = document.createElement("p");
    p.textContent = intro;
    p.style.cssText = "margin:0 0 8px;color:var(--text-subdued,#b3b3b3)";
    const list = document.createElement("div");
    list.style.cssText = "max-height:50vh;overflow:auto;display:grid;gap:6px";
    const boxes = rows.map((r) => {
      const l = document.createElement("label");
      l.style.cssText = "display:flex;gap:8px;align-items:flex-start";
      const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: r.checked !== false });
      l.append(box, r.text);
      list.append(l);
      return box;
    });
    wrap.append(p, list);
    return { el: wrap, checked: () => boxes.flatMap((b, i) => (b.checked ? [i] : [])) };
  }

  const label = (t) => `${t.name} · ${t.artists.join(", ")}`;
  // --- end shared helpers ---

  // rules: [{ id, name, artistMode: "any"|"is"|"contains", artist, after: "YYYY-MM-DD", minMin, maxMin, explicit: "any"|"only"|"none", target }]
  function matches(r, t) {
    const q = r.artist.trim().toLowerCase();
    const names = t.artists.map((a) => a.toLowerCase());
    if (r.artistMode === "is" && !names.includes(q)) return false;
    if (r.artistMode === "contains" && !names.some((a) => a.includes(q))) return false;
    if (r.after && !(t.addedAt >= Date.parse(`${r.after}T00:00:00`))) return false;
    if (r.minMin !== "" && !(t.ms >= r.minMin * 60000)) return false;
    if (r.maxMin !== "" && !(t.ms != null && t.ms <= r.maxMin * 60000)) return false;
    if (r.explicit === "only" && !t.explicit) return false;
    if (r.explicit === "none" && t.explicit) return false;
    return true;
  }
  const base = { artistMode: "any", artist: "", after: "", minMin: "", maxMin: "", explicit: "any" };
  console.assert(matches({ ...base, artistMode: "contains", artist: "beat", maxMin: "4" }, { artists: ["The Beatles"], ms: 200000, explicit: false }));
  console.assert(!matches({ ...base, explicit: "none" }, { artists: [], ms: 1, explicit: true }));

  async function rebuild(rule, liked) {
    const uris = liked.filter((t) => matches(rule, t)).map((t) => t.uri);
    let old = null;
    if (rule.target) {
      try {
        old = await readTracks(rule.target);
      } catch (e) {
        // A short or failed read must not orphan the playlist or repoint the rule; leave it as is.
        console.warn(`[${NAME}] target playlist unreadable`, e?.raw ?? e);
        solstice.ui.toast(`${NAME}: couldn't read "${rule.name}", left it unchanged (deleted? delete the rule and make it again)`);
        return null;
      }
      if (old.some((t) => !t.uid)) throw oops("remove tracks safely (Spotify gave no track uids)", old[0]);
    } else {
      rule.target = await createPlaylist(rule.name);
      const rules = store.get("rules", []);
      const i = rules.findIndex((r) => r.id === rule.id);
      if (i >= 0) rules[i] = rule;
      save("rules", rules);
    }
    // Only the difference: add missing tracks, then drop rows by uid that no longer match (or are repeats).
    // A failed add never empties the playlist, and old + new never sit together near Spotify's size cap.
    const want = new Set(uris);
    const keep = new Set();
    const drop = (old ?? []).filter((t) => !want.has(t.uri) || keep.has(t.uri) || (keep.add(t.uri), false));
    // Tracks added by hand look the same as tracks that stopped matching, so ask before removing any.
    const gone = drop.filter((t) => !want.has(t.uri)).length;
    if (
      gone &&
      !(await solstice.ui.confirm(
        `Rebuild "${rule.name}"?`,
        `${gone} of its ${old.length} tracks don't match the rule and will be removed, including any you added yourself.`,
        "Remove and rebuild",
      ))
    ) {
      solstice.ui.toast(`${NAME}: left "${rule.name}" unchanged`);
      return null;
    }
    await addTracks(rule.target, uris.filter((u) => !keep.has(u)));
    if (drop.length) await removeRows(rule.target, drop);
    return uris.length;
  }

  let busy = null; // rules being rebuilt; a second run at the same time could create a rule's playlist twice
  async function rebuildMany(rules) {
    if (busy) return solstice.ui.toast(`${NAME}: a rebuild is still running, try again when it's done`);
    busy = rules;
    redraw();
    try {
      const liked = await readTracks(LIKED);
      for (const r of rules) {
        const n = await rebuild(r, liked);
        if (n != null) solstice.ui.toast(`${NAME}: "${r.name}" has ${n} tracks`);
      }
    } finally {
      busy = null;
      redraw();
    }
  }

  function deleteRule(rule) {
    if (!save("rules", store.get("rules", []).filter((r) => r.id !== rule.id))) return;
    solstice.ui.toast(`${NAME}: deleted "${rule.name}"`);
    redraw();
  }

  // --- list on the plugin's page ---
  const lists = new Set();
  const redraw = () => lists.forEach((draw) => draw());

  function summary(r) {
    const parts = [];
    if (r.artistMode === "is") parts.push(`artist is ${r.artist.trim()}`);
    if (r.artistMode === "contains") parts.push(`artist name contains ${r.artist.trim()}`);
    if (r.after) parts.push(`liked after ${r.after}`);
    if (r.minMin) parts.push(`longer than ${r.minMin} min`);
    if (r.maxMin) parts.push(`shorter than ${r.maxMin} min`);
    if (r.explicit === "only") parts.push("only explicit");
    if (r.explicit === "none") parts.push("no explicit");
    const text = parts.join(", ") || "all Liked Songs";
    return text[0].toUpperCase() + text.slice(1);
  }

  function renderRules(box) {
    box.tabIndex = -1;
    const draw = () => {
      const focused = box.contains(document.activeElement) ? document.activeElement : null;
      const rules = store.get("rules", []);
      if (!rules.length) {
        const p = document.createElement("p");
        p.textContent = "No smart playlists yet.";
        p.style.cssText = "color:var(--text-subdued,#b3b3b3)";
        box.replaceChildren(p);
        if (focused) box.focus();
        return;
      }
      const ul = document.createElement("ul");
      ul.style.cssText = "margin:0;padding:0;list-style:none;display:grid;gap:16px";
      let refocus = null;
      for (const rule of rules) {
        const li = document.createElement("li");
        li.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:8px";
        const text = document.createElement("div");
        text.style.cssText = "flex:1 1 200px;min-width:0;overflow-wrap:anywhere";
        const name = document.createElement("div");
        name.textContent = rule.name;
        const line = document.createElement("div");
        line.textContent = summary(rule);
        line.style.cssText = "font-size:13px;color:var(--text-subdued,#b3b3b3)";
        text.append(name, line);
        const add = (action, title, run) => {
          const b = solstice.ui.button(title, false, safe(run));
          b.setAttribute("aria-label", `${title} ${rule.name}`);
          b.dataset.key = `${action} ${rule.id}`;
          if (focused?.dataset.key === b.dataset.key) refocus = b;
          return b;
        };
        const rebuildButton = add("rebuild", busy?.some((r) => r.id === rule.id) ? "Rebuilding…" : "Rebuild", async () => {
          const now = store.get("rules", []).find((r) => r.id === rule.id);
          if (now) await rebuildMany([now]);
        });
        if (busy) {
          // Not `disabled`: that would drop the keyboard focus.
          rebuildButton.setAttribute("aria-disabled", "true");
          rebuildButton.style.opacity = "0.6";
        }
        const deleteButton = add("delete", "Delete", async () => {
          if (await solstice.ui.confirm(`Delete "${rule.name}"?`, "Only the rule is deleted. The Spotify playlist stays.", "Delete")) deleteRule(rule);
        });
        li.append(text, rebuildButton, deleteButton);
        ul.append(li);
      }
      box.replaceChildren(ul);
      if (focused) (refocus ?? box).focus();
    };
    lists.add(draw);
    draw();
    return () => lists.delete(draw);
  }

  const pickRule = async (title, ok) => {
    const rules = store.get("rules", []);
    if (!rules.length) return solstice.ui.toast(`${NAME}: no smart playlists yet`), null;
    const v = await form(title, [{ key: "id", label: "Smart playlist", options: rules.map((r) => [r.id, r.name]) }], ok);
    return v && rules.find((r) => r.id === v.id);
  };

  solstice.commands.register({
    id: "smart-playlists.new",
    title: "Smart playlists: new smart playlist",
    keywords: "rule filter auto",
    run: safe(async () => {
      const v = await form(
        "New smart playlist (from Liked Songs)",
        [
          { key: "name", label: "Name", value: "Smart playlist" },
          { key: "artistMode", label: "Artist", options: [["any", "Any artist"], ["is", "Artist is"], ["contains", "Artist name contains"]] },
          { key: "artist", label: "Artist name" },
          { key: "after", label: "Liked after (optional)", type: "date" },
          { key: "minMin", label: "Longer than (minutes, optional)", type: "number" },
          { key: "maxMin", label: "Shorter than (minutes, optional)", type: "number" },
          { key: "explicit", label: "Explicit", options: [["any", "Any"], ["only", "Only explicit"], ["none", "No explicit"]] },
        ],
        "Create",
      );
      if (!v) return;
      const rule = { ...v, id: String(Date.now()), name: v.name.trim() || "Smart playlist", target: null };
      if (rule.artistMode !== "any" && !rule.artist.trim()) return solstice.ui.toast(`${NAME}: enter an artist name`);
      if (!save("rules", [...store.get("rules", []), rule])) return;
      redraw();
      await rebuildMany([rule]);
    }),
  });

  solstice.commands.register({
    id: "smart-playlists.rebuild-all",
    title: "Smart playlists: rebuild all",
    keywords: "refresh update",
    run: safe(async () => {
      const rules = store.get("rules", []);
      if (!rules.length) return solstice.ui.toast(`${NAME}: no smart playlists yet`);
      await rebuildMany(rules);
    }),
  });

  solstice.commands.register({
    id: "smart-playlists.rebuild-one",
    title: "Smart playlists: rebuild one",
    keywords: "refresh update",
    run: safe(async () => {
      const rule = await pickRule("Rebuild a smart playlist", "Rebuild");
      if (rule) await rebuildMany([rule]);
    }),
  });

  solstice.commands.register({
    id: "smart-playlists.delete",
    title: "Smart playlists: delete a rule",
    keywords: "remove forget",
    run: safe(async () => {
      const rule = await pickRule("Delete a rule (the Spotify playlist stays)", "Delete");
      if (rule) deleteRule(rule);
    }),
  });

  solstice.settings?.register?.({
    file: "smart-playlists.js",
    title: "Your smart playlists",
    render: renderRules,
    hideCommands: ["smart-playlists.rebuild-one", "smart-playlists.delete"],
  });
})();
