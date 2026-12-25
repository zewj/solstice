// Cover generator: make a 640 px cover for one of your playlists from a grid of its album art or a gradient of their colors.
//   Palette: "Cover generator: make a playlist cover" (shows a preview; uploads only when you confirm)
(async () => {
  await solstice.ready;

  const NAME = "Cover generator";
  const NS = "cover-generator";
  const SIZE = 640;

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
    const rel = t.release ?? t.album?.releaseDate ?? t.album?.date ?? t.album?.release ?? t.releaseDate;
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

  // spotify:image:<id> -> https URL; i.scdn.co sends CORS headers, so the canvas stays exportable.
  const imageUrl = (img) => {
    const u = img?.url ?? "";
    return u.startsWith("spotify:image:") ? `https://i.scdn.co/image/${u.slice(14)}` : u.startsWith("https://") ? u : null;
  };
  const load = (src) =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });

  /** Distinct album covers in playlist order, largest image of each. */
  async function covers(uri, max) {
    const rows = await readAll((offset, limit) => solstice.playlists.getContents(uri, { offset, limit }), "read tracks");
    const seen = new Set();
    const urls = [];
    for (const t of rows) {
      const imgs = t?.album?.images;
      if (!t?.album?.uri || seen.has(t.album.uri) || !Array.isArray(imgs)) continue;
      const url = imageUrl(imgs.find((i) => i.label === "xlarge") ?? imgs.find((i) => i.label === "large") ?? imgs[0]);
      if (!url) continue;
      seen.add(t.album.uri);
      urls.push(url);
      if (urls.length >= max * 3) break; // spares for covers that fail to load
    }
    const imgs = [];
    for (let i = 0; i < urls.length && imgs.length < max; ) {
      const batch = urls.slice(i, i + max - imgs.length);
      i += batch.length;
      imgs.push(...(await Promise.all(batch.map(load))).filter(Boolean));
    }
    return imgs;
  }

  function draw(style, imgs) {
    const c = Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE });
    const g = c.getContext("2d");
    if (style === "gradient") {
      // Average color of each cover (scaled to 1 px), laid out on the diagonal.
      const px = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
      const cols = imgs.slice(0, 4).map((img) => {
        px.drawImage(img, 0, 0, 1, 1);
        const [r, gr, b] = px.getImageData(0, 0, 1, 1).data;
        return `rgb(${r},${gr},${b})`;
      });
      const grad = g.createLinearGradient(0, 0, SIZE, SIZE);
      cols.forEach((col, i) => grad.addColorStop(cols.length > 1 ? i / (cols.length - 1) : 0, col));
      g.fillStyle = grad;
      g.fillRect(0, 0, SIZE, SIZE);
    } else {
      const n = style === "grid3" ? 3 : 2;
      // Whole pixels: GPU canvases blend fractional edges with the empty background, leaving dark lines between cells.
      const edge = (k) => Math.round((k * SIZE) / n);
      for (let i = 0; i < n * n; i++) {
        const x = i % n, y = Math.floor(i / n);
        g.drawImage(imgs[i % imgs.length], edge(x), edge(y), edge(x + 1) - edge(x), edge(y + 1) - edge(y));
      }
    }
    return c;
  }

  const jpeg = (canvas, q) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", q));

  /** Uploads like Spotify's own edit-details dialog: uploadImage(jpeg) -> token, then updateDetails(uri, {imageUploadToken}). */
  async function upload(uri, canvas) {
    let blob;
    for (const q of [0.9, 0.7, 0.5, 0.3]) {
      blob = await jpeg(canvas, q);
      if (!blob || blob.size <= 256 * 1024) break; // shortcut: Spotify's public API caps covers at 256 KB; assume the same here
    }
    if (!blob) throw oops("export the image", canvas);
    const token = await solstice.playlists.uploadImage(blob);
    if (typeof token !== "string" || !token) throw oops("upload the image", token);
    await solstice.playlists.updateDetails(uri, { imageUploadToken: token });
  }

  solstice.commands.register({
    id: "cover-generator.make",
    title: "Cover generator: make a playlist cover",
    keywords: "image picture artwork collage mosaic gradient",
    run: safe(async () => {
      const lists = (await listPlaylists()).filter((p) => p.owned);
      if (!lists.length) return solstice.ui.toast(`${NAME}: no playlists yet`);
      const v = await form(
        "Make a playlist cover",
        [
          { key: "uri", label: "Playlist", options: lists.map((p) => [p.uri, p.name]) },
          { key: "style", label: "Style", options: [["grid2", "2 × 2 album grid"], ["grid3", "3 × 3 album grid"], ["gradient", "Gradient from album colors"]], value: "grid2" },
        ],
        "Preview",
      );
      if (!v) return;
      const imgs = await covers(v.uri, v.style === "grid3" ? 9 : 4);
      if (!imgs.length) return solstice.ui.toast(`${NAME}: couldn't load any album art from that playlist`);
      const canvas = draw(v.style, imgs);
      const name = lists.find((p) => p.uri === v.uri)?.name ?? "playlist";

      const body = document.createElement("div");
      body.style.cssText = "display:grid;gap:8px;justify-items:center";
      const img = Object.assign(document.createElement("img"), { src: canvas.toDataURL("image/jpeg", 0.9), alt: `Cover preview for ${name}`, width: 320, height: 320 });
      img.style.cssText = "border-radius:4px;aspect-ratio:1";
      const note = Object.assign(document.createElement("p"), {
        textContent:
          (imgs.length < (v.style === "grid3" ? 9 : 4) && v.style !== "gradient" ? `Only ${imgs.length} different album covers available, so some repeat. ` : "") +
          "This replaces the playlist's current cover and can't be undone here.",
      });
      note.style.cssText = "margin:0;color:var(--text-subdued,#b3b3b3);font-size:13px";
      body.append(img, note);
      solstice.ui.dialog({
        title: `New cover for "${name}"`,
        body,
        buttons: [
          { label: "Cancel" },
          {
            label: "Use as cover",
            primary: true,
            onClick: (close) => {
              close();
              safe(async () => {
                solstice.ui.toast(`${NAME}: uploading…`);
                await upload(v.uri, canvas);
                solstice.ui.toast(`${NAME}: cover set for "${name}"`);
              })();
            },
          },
        ],
      });
    }),
  });
})();
