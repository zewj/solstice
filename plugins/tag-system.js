// Tag system: your own tags on tracks (#gym, #study), kept on this PC.
//   Palette: "Tag system: tag current track", "Tag system: list tracks by tag", "Tag system: queue a tag"
(async () => {
  await solstice.ready;

  const NAME = "Tag system";
  const NS = "tags";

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

  // tags: { [tag]: { [trackUri]: "Title · Artist" } }
  const parse = (text) => [...new Set(text.split(/[\s,]+/).map((s) => s.replace(/^#+/, "").toLowerCase()).filter(Boolean))];
  console.assert(parse("#Gym, study  #gym") + "" === "gym,study");

  // No prototype, so #constructor and #__proto__ are ordinary tags. A damaged entry must not break every command.
  const loadTags = () => {
    const tags = Object.create(null);
    for (const [t, v] of Object.entries(store.get("tags", {}) ?? {})) if (v && typeof v === "object" && !Array.isArray(v)) tags[t] = v;
    return tags;
  };

  const tagText = (tag, tracks) => `#${tag} (${Object.keys(tracks).length})`;
  const lists = new Set(); // redraws the tag list on the Solstice page while it is shown
  const saveTags = (tags) => {
    if (!save("tags", tags)) return false;
    for (const draw of lists) draw();
    return true;
  };

  const pickTag = async (title, ok) => {
    const tags = loadTags();
    const names = Object.keys(tags).sort();
    if (!names.length) return solstice.ui.toast(`${NAME}: no tags yet`), null;
    const v = await form(title, [{ key: "tag", label: "Tag", options: names.map((n) => [n, tagText(n, tags[n])]) }], ok);
    return v && [v.tag, tags[v.tag]];
  };
  const queueTag = async (tag, tracks) => {
    const uris = Object.keys(tracks);
    await solstice.player.queue(...uris);
    solstice.ui.toast(`${NAME}: queued ${uris.length} tracks tagged #${tag}`);
  };

  const showTag = (tag, tracks) =>
    solstice.ui.dialog({
      title: `#${tag}`,
      body: listBody(`${Object.keys(tracks).length} tracks`, Object.values(tracks)),
      buttons: [
        { label: "Close" },
        { label: "Queue all", primary: true, onClick: (close) => (close(), safe(() => queueTag(tag, tracks))()) },
      ],
    });
  const deleteTag = async (tag, tracks) => {
    const n = Object.keys(tracks).length;
    const text = `This removes the tag from ${n} ${n === 1 ? "track" : "tracks"}. The tracks themselves stay where they are.`;
    if (!(await solstice.ui.confirm(`Delete #${tag}?`, text, "Delete tag"))) return false;
    const tags = loadTags(); // read again: it may have changed while the question was open
    delete tags[tag];
    return saveTags(tags);
  };

  solstice.commands.register({
    id: "tag-system.tag",
    title: "Tag system: tag current track",
    keywords: "label hashtag",
    run: safe(async () => {
      const item = solstice.player.state()?.item;
      if (!item?.uri) return solstice.ui.toast(`${NAME}: nothing is playing`);
      const tags = loadTags();
      const current = Object.keys(tags).filter((t) => tags[t][item.uri]);
      const text = label({ name: item.name ?? item.uri, artists: (item.artists || []).map((a) => a?.name).filter(Boolean) });
      const v = await form(`Tags for ${text}`, [{ key: "tags", label: "Tags, separated by spaces (e.g. #gym #study)", value: current.map((t) => `#${t}`).join(" ") }], "Save");
      if (!v) return;
      const wanted = parse(v.tags);
      for (const t of current) if (!wanted.includes(t)) delete tags[t][item.uri];
      for (const t of wanted) (tags[t] ??= {})[item.uri] = text;
      for (const t of Object.keys(tags)) if (!Object.keys(tags[t]).length) delete tags[t];
      if (saveTags(tags)) solstice.ui.toast(`${NAME}: ${wanted.length ? wanted.map((t) => `#${t}`).join(" ") : "no tags"} on ${text}`);
    }),
  });

  solstice.commands.register({
    id: "tag-system.list",
    title: "Tag system: list tracks by tag",
    keywords: "show browse",
    run: safe(async () => {
      const picked = await pickTag("List tracks by tag", "Show");
      if (!picked) return;
      showTag(...picked);
    }),
  });

  solstice.commands.register({
    id: "tag-system.queue",
    title: "Tag system: queue a tag",
    keywords: "play",
    run: safe(async () => {
      const picked = await pickTag("Queue every track with a tag", "Queue");
      if (picked) await queueTag(...picked);
    }),
  });

  solstice.settings?.register?.({
    file: "tag-system.js",
    title: "Your tags",
    hideCommands: ["tag-system.list", "tag-system.queue"],
    render(container) {
      const list = document.createElement("ul");
      list.setAttribute("role", "list"); // list-style:none would hide that it is one
      list.setAttribute("aria-label", "Your tags");
      list.tabIndex = -1; // takes the focus when the last tag is deleted
      list.style.cssText = "margin:0;padding:0;list-style:none";
      const draw = () => {
        const tags = loadTags();
        const rows = Object.keys(tags).sort().map((tag) => {
          const tracks = tags[tag];
          const row = document.createElement("li");
          row.style.cssText =
            "display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid var(--decorative-subdued,#292929)";
          const name = document.createElement("span");
          name.textContent = tagText(tag, tracks);
          name.style.cssText = "flex:1 1 140px;min-width:0;overflow-wrap:anywhere";
          const action = (text, fn) => {
            const b = solstice.ui.button(text, false, safe(fn));
            b.setAttribute("aria-label", `${text} #${tag}`);
            return b;
          };
          const remove = async () => {
            const at = [...list.children].indexOf(row);
            if (!(await deleteTag(tag, tracks))) return;
            const next = list.children[Math.min(at, list.children.length - 1)];
            (next?.querySelector("button:last-of-type") ?? list).focus();
          };
          row.append(name, action("Show", () => showTag(tag, tracks)), action("Queue", () => queueTag(tag, tracks)), action("Delete", remove));
          return row;
        });
        if (!rows.length) {
          const empty = document.createElement("li");
          empty.textContent = "No tags yet. Play a track, then use Tag current track.";
          empty.style.cssText = "color:var(--text-subdued,#b3b3b3)";
          rows.push(empty);
        }
        list.replaceChildren(...rows);
      };
      draw();
      lists.add(draw);
      container.append(list);
      return () => lists.delete(draw);
    },
  });
})();
