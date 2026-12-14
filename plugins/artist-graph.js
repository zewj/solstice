// Artist graph: a web of artists related to the one playing (two hops), drawn as a map with a list version.
// Click or press Enter on an artist to open their page. Palette: "Artist graph: show related artists"
(async () => {
  await solstice.ready;

  const NAME = "Artist graph";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const HOP1 = 8; // related artists around the center
  const HOP2 = 3; // new artists around each of those (one request each, so keep it small)
  const SVGNS = "http://www.w3.org/2000/svg";
  let busy = false;

  async function related(uri) {
    const r = await solstice.graphql("queryArtistRelated", { uri, locale: "" });
    const items = r?.data?.artistUnion?.relatedContent?.relatedArtists?.items;
    if (!Array.isArray(items)) throw Object.assign(new Error("related"), { raw: r });
    return items.filter((a) => a?.uri && a.profile?.name).map((a) => ({ uri: a.uri, name: a.profile.name }));
  }

  // Nodes: { uri, name, hop, x, y, kids: [] }; positions on two rings, hop-2 nodes fanned around their parent.
  async function build(center) {
    const seen = new Set([center.uri]);
    const root = { ...center, hop: 0, x: 0, y: 0, kids: [] };
    const first = (await related(center.uri)).slice(0, HOP1);
    first.forEach((a) => seen.add(a.uri));
    first.forEach((a, i) => {
      const ang = (i / first.length) * 2 * Math.PI - Math.PI / 2;
      root.kids.push({ ...a, hop: 1, ang, x: 150 * Math.cos(ang), y: 150 * Math.sin(ang), kids: [] });
    });
    const spread = Math.PI / (first.length * 1.6);
    for (const p of root.kids) {
      let more;
      try {
        more = (await related(p.uri)).filter((a) => !seen.has(a.uri)).slice(0, HOP2);
      } catch (e) {
        console.warn(`[${NAME}] skipped ${p.name}`, e?.raw ?? e); // that artist just gets no outer ring
        continue;
      }
      more.forEach((a, j) => {
        seen.add(a.uri);
        const ang = p.ang + (j - (more.length - 1) / 2) * spread;
        p.kids.push({ ...a, hop: 2, x: 290 * Math.cos(ang), y: 290 * Math.sin(ang), kids: [] });
      });
    }
    return root;
  }

  const el = (tag, attrs = {}) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };

  function draw(root, open) {
    const svg = el("svg", { viewBox: "-400 -340 800 680", width: "100%", role: "group", "aria-label": `Artists related to ${root.name}` });
    svg.style.cssText = "display:block;max-height:60vh";
    const style = el("style");
    style.textContent =
      ".ag-n{cursor:pointer;outline:none}.ag-n:focus-visible circle,.ag-n:hover circle{stroke:var(--text-base,#fff);stroke-width:3}";
    const edges = el("g", { "aria-hidden": "true" });
    const nodes = el("g");
    svg.append(style, edges, nodes);
    const node = (n) => {
      const r = [16, 10, 7][n.hop];
      const g = el("g", { class: "ag-n", tabindex: "0", role: "link", "aria-label": `Open ${n.name}` });
      const c = el("circle", {
        cx: n.x,
        cy: n.y,
        r,
        fill: n.hop === 0 ? "var(--essential-bright-accent,#1ed760)" : "var(--background-elevated-highlight,#2a2a2a)",
        stroke: n.hop === 2 ? "var(--essential-subdued,#7c7c7c)" : "var(--text-subdued,#a7a7a7)",
        "stroke-width": 1.5,
      });
      const t = el("text", {
        x: n.x,
        y: n.y + r + 13,
        "text-anchor": "middle",
        "font-size": n.hop === 2 ? 11 : 13,
        fill: n.hop === 2 ? "var(--text-subdued,#a7a7a7)" : "var(--text-base,#fff)",
      });
      t.textContent = n.name.length > 22 ? n.name.slice(0, 21) + "…" : n.name;
      const title = el("title");
      title.textContent = n.name;
      g.append(title, c, t);
      g.addEventListener("click", () => open(n));
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") e.preventDefault(), open(n);
      });
      nodes.append(g);
    };
    const walk = (p) => {
      for (const k of p.kids) {
        edges.append(el("line", { x1: p.x, y1: p.y, x2: k.x, y2: k.y, stroke: "var(--essential-subdued,#7c7c7c)", "stroke-width": 1 }));
        walk(k);
      }
    };
    walk(root);
    // Nodes after edges so they paint on top; center first so Tab starts there, then each artist and its own ring.
    node(root);
    root.kids.forEach((k) => {
      node(k);
      k.kids.forEach(node);
    });
    return svg;
  }

  function list(root, open) {
    const details = document.createElement("details");
    details.style.cssText = "margin-top:12px";
    const summary = document.createElement("summary");
    summary.textContent = "Show as a list";
    summary.style.cssText = "cursor:pointer;color:var(--text-subdued,#a7a7a7)";
    details.append(summary);
    const ul = (nodes) => {
      const u = document.createElement("ul");
      u.style.cssText = "margin:4px 0;padding-left:20px";
      for (const n of nodes) {
        const li = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = n.name;
        b.style.cssText =
          "border:0;background:none;color:inherit;font:inherit;padding:2px 0;cursor:pointer;text-decoration:underline;text-underline-offset:3px";
        b.addEventListener("click", () => open(n));
        li.append(b);
        if (n.kids.length) li.append(ul(n.kids));
        u.append(li);
      }
      return u;
    };
    details.append(ul([root]));
    return details;
  }

  solstice.commands.register({
    id: "artist-graph.show",
    title: "Artist graph: show related artists",
    keywords: "related artists web map similar",
    async run() {
      if (busy) return toast("already working");
      busy = true;
      try {
        const a = solstice.player.state()?.item?.artists?.[0];
        if (!a?.uri?.startsWith("spotify:artist:")) return toast("play a song first");
        toast("mapping related artists…");
        const root = await build({ uri: a.uri, name: a.name });
        if (!root.kids.length) return toast(`Spotify lists no related artists for ${a.name}`);
        const body = document.createElement("div");
        const { close } = solstice.ui.dialog({ title: `Around ${a.name}`, body, width: "min(820px,94vw)" });
        const open = (n) => {
          close();
          solstice.platform.getHistory().push(`/artist/${n.uri.split(":")[2]}`);
        };
        body.append(draw(root, open), list(root, open));
      } catch (e) {
        console.warn(`[${NAME}]`, e?.raw ?? e);
        toast("couldn't read related artists (Spotify changed?)");
      } finally {
        busy = false;
      }
    },
  });
})();
