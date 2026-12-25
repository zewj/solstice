// Hide UI: hide parts of Spotify you don't use (podcasts, audiobooks, individual Home shelves).
//   Palette: "Hide UI: choose what to hide"
// Ads and Premium/upsell buttons are deliberately out of scope.
(async () => {
  await solstice.ready;

  // Spotify's DOM, not a stable API: check these live after each Spotify update.
  const SEL = {
    shelf: 'section[data-testid="component-shelf"]',
    shelfTitle: "h2",
    chip: 'button, [role="checkbox"], [role="button"]',
    podcastCard: '[data-encore-id="card"]:has(a[href^="/show/"], a[href^="/episode/"])',
    audiobookCard: '[data-encore-id="card"]:has(a[href^="/audiobook/"])',
    audiobookLink: 'a[href^="/audiobook"]',
    episodesLink: 'a[href="/collection/your-episodes"]',
  };
  const GROUPS = {
    podcasts: { label: "Podcasts and shows", css: `${SEL.podcastCard}, ${SEL.episodesLink}`, chips: ["Podcasts", "Podcasts & Shows"] },
    audiobooks: { label: "Audiobooks", css: `${SEL.audiobookCard}, ${SEL.audiobookLink}`, chips: ["Audiobooks"] },
  };

  const store = solstice.storage("hide-ui");
  const STYLE_ID = "solstice-hide-ui";
  const MARK = "data-solstice-hidden";
  let groups = new Set(store.get("groups", []));
  let shelves = new Set(store.get("shelves", []));

  const shelfTitle = (s) => s.querySelector(SEL.shelfTitle)?.textContent.trim() || "";

  function sweep() {
    try {
      const chips = new Set([...groups].flatMap((g) => GROUPS[g]?.chips || []));
      for (const el of document.querySelectorAll(`[${MARK}]`)) el.removeAttribute(MARK);
      if (shelves.size) for (const s of document.querySelectorAll(SEL.shelf)) if (shelves.has(shelfTitle(s))) s.setAttribute(MARK, "");
      if (chips.size) for (const c of document.querySelectorAll(SEL.chip)) if (chips.has(c.textContent.trim()) && !c.closest("dialog.sol")) c.setAttribute(MARK, "");
    } catch (e) {
      console.error("[hide-ui]", e);
    }
  }

  function applyCss() {
    document.getElementById(STYLE_ID)?.remove();
    const rules = [`[${MARK}]`, ...[...groups].map((g) => GROUPS[g]?.css).filter(Boolean)];
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `${rules.join(",\n")} { display: none !important; }`;
    document.body.appendChild(style);
  }

  function save() {
    store.set("groups", [...groups]);
    store.set("shelves", [...shelves]);
    applyCss();
    sweep();
  }

  let queued = false;
  new MutationObserver(() => {
    // Nothing chosen: no frame callback at all. Otherwise one sweep per frame, however many batches arrive.
    if (queued || !(groups.size || shelves.size)) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      sweep();
    });
  }).observe(document.body, { childList: true, subtree: true });

  function checkbox(label, checked, onChange) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;gap:10px;align-items:center;padding:4px 0;cursor:pointer";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = checked;
    box.style.cssText = "width:18px;height:18px;margin:0;cursor:pointer;accent-color:var(--essential-bright-accent,#1ed760)";
    box.onchange = () => onChange(box.checked);
    row.append(box, document.createTextNode(label));
    return row;
  }

  function fieldset(legend) {
    const f = document.createElement("fieldset");
    f.style.cssText = "border:0;margin:0 0 16px;padding:0;display:grid;gap:2px";
    const l = document.createElement("legend");
    l.textContent = legend;
    l.style.cssText = "font-weight:700;margin-bottom:6px;padding:0";
    f.appendChild(l);
    return f;
  }

  function choose() {
    const body = document.createElement("div");
    body.className = "solstice-hide-ui";
    body.innerHTML = `<style>.solstice-hide-ui :focus-visible { outline: 2px solid var(--text-base, #fff); outline-offset: 2px; }</style>`;

    const kinds = fieldset("Content types");
    for (const [id, g] of Object.entries(GROUPS)) {
      kinds.appendChild(
        checkbox(g.label, groups.has(id), (on) => {
          on ? groups.add(id) : groups.delete(id);
          save();
        }),
      );
    }

    // Shelves on screen now, plus ones hidden earlier (those are off screen, so not found by the scan).
    const titles = new Set([...document.querySelectorAll(SEL.shelf)].map(shelfTitle).filter(Boolean));
    for (const t of shelves) titles.add(t);
    const home = fieldset("Home shelves");
    if (!titles.size) {
      const p = document.createElement("p");
      p.textContent = "No shelves found. Open Home, then run this command again to list its shelves.";
      p.style.cssText = "margin:0;color:var(--text-subdued,#b3b3b3)";
      home.appendChild(p);
    }
    for (const t of titles) {
      home.appendChild(
        checkbox(t, shelves.has(t), (on) => {
          on ? shelves.add(t) : shelves.delete(t);
          save();
        }),
      );
    }

    body.append(kinds, home);
    const { el } = solstice.ui.dialog({ title: "Hide parts of Spotify", body });
    el.querySelector("input")?.focus();
  }

  if (groups.size || shelves.size) save();
  solstice.commands.register({ id: "hide-ui.choose", title: "Hide UI: choose what to hide", keywords: "podcasts audiobooks shelves home declutter", run: choose });
})();
