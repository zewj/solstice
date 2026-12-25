// Folders plus: makes a playlist folder and moves playlists into it by rule (name contains..., or made by me).
//   Palette: "Folders plus: move playlists into a folder". Spotify doesn't store folder colors or icons, so there are none.
(async () => {
  await solstice.ready;
  const NAME = "Folders plus";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const root = () => solstice.service("RootlistAPI");

  // getContents() nests folder children under `items`; flatten:true drops them, so walk it ourselves.
  // Each playlist comes back with the folder it sits in and the uris of every folder above it.
  function walk(items, parent = null, out = { playlists: [], folders: [] }, ancestors = []) {
    for (const i of items || []) {
      if (i.type === "folder") {
        out.folders.push(i);
        walk(i.items, i, out, [...ancestors, i.uri]);
      } else if (i.type === "playlist") out.playlists.push({ ...i, parent, ancestors });
    }
    return out;
  }

  function form() {
    const field = "display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:var(--background-base,#121212);color:inherit;font:inherit";
    const wrap = document.createElement("div");
    const text = (label, placeholder) => {
      const l = Object.assign(document.createElement("label"), { textContent: label });
      l.style.cssText = "display:block;margin-top:12px";
      const i = Object.assign(document.createElement("input"), { type: "text", placeholder, spellcheck: false });
      i.style.cssText = field;
      l.append(i);
      wrap.append(l);
      return i;
    };
    const folder = text("Folder (made if it doesn't exist)", "Folder name");
    folder.parentElement.style.marginTop = "0";
    const contains = text("Playlist name contains (leave empty for any)", "e.g. mix");
    const mineL = document.createElement("label");
    mineL.style.cssText = "display:flex;gap:6px;align-items:center;margin-top:12px;cursor:pointer";
    const mine = Object.assign(document.createElement("input"), { type: "checkbox" });
    mineL.append(mine, "Only playlists I made");
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.style.cssText = "margin:12px 0 0";
    wrap.append(mineL, status);
    return { wrap, folder, contains, mine, status };
  }

  async function run() {
    const f = form();
    const d = solstice.ui.dialog({
      title: "Move playlists into a folder",
      body: f.wrap,
      buttons: [
        { label: "Cancel" },
        {
          label: "Find playlists",
          primary: true,
          onClick: async (close) => {
            const name = f.folder.value.trim();
            const needle = f.contains.value.trim().toLowerCase();
            if (!name) return void (f.status.textContent = "Give the folder a name.");
            if (!needle && !f.mine.checked) return void (f.status.textContent = "Pick at least one rule.");
            let tree;
            try {
              tree = walk((await root().getContents()).items);
            } catch (e) {
              console.warn("[folders-plus]", e);
              return void (f.status.textContent = "Couldn't read your library (Spotify changed?)");
            }
            if (!d.el.open) return; // cancelled, or a second click already went on, while the library was read
            const same = tree.folders.filter((x) => x.name === name);
            const target = same[0];
            const picks = tree.playlists.filter(
              (p) =>
                (!target || !p.ancestors.includes(target.uri)) &&
                (!needle || (p.name || "").toLowerCase().includes(needle)) &&
                (!f.mine.checked || p.isOwnedBySelf),
            );
            if (!picks.length) return void (f.status.textContent = "No playlists match (or they're already in that folder).");
            close();
            const ok = await solstice.ui.confirm(
              "Move playlists",
              `Move ${picks.length} playlist${picks.length > 1 ? "s" : ""} out of their current folders into "${name}"${target ? "" : " (new folder)"}? ` +
                (same.length > 1 ? `${same.length} folders are named "${name}"; using the first one. ` : "") +
                picks.slice(0, 8).map((p) => p.name).join(", ") + (picks.length > 8 ? ", …" : ""),
              "Move",
            );
            if (!ok) return;
            try {
              const uri = target?.uri ?? (await root().createFolder(name, { before: "start" }))?.uri;
              if (!uri) throw new Error("createFolder returned no uri");
              // Same shape Spotify's own drop-on-folder handler uses: after the folder row = inside it.
              await root().move(picks.map((p) => ({ uri: p.uri })), { after: { uri } });
              // move() swallows its own errors, so count what actually landed in the folder.
              const now = walk((await root().getContents()).items).playlists;
              const landed = picks.filter((p) => now.some((q) => q.uri === p.uri && q.parent?.uri === uri)).length;
              toast(landed === picks.length ? `moved ${landed} into "${name}"` : `moved ${landed} of ${picks.length} into "${name}" (Spotify changed?)`);
            } catch (e) {
              console.warn("[folders-plus]", e);
              toast(`couldn't move: ${e?.message ?? e} (Spotify changed?)`);
            }
          },
        },
      ],
    });
  }

  solstice.commands.register({
    id: "folders-plus.move",
    title: "Folders plus: move playlists into a folder",
    keywords: "folder organize sort library rule",
    run,
  });
})();
