// Credits browser: the playing track's credits grouped by role; click a person to open their artist page,
// or to search for their other work when Spotify has no page for them. Palette: "Credits browser: show credits for this track"
(async () => {
  await solstice.ready;

  const NAME = "Credits browser";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);

  function go(person, close) {
    close();
    const id = person.uri?.startsWith("spotify:artist:") && person.uri.split(":")[2];
    solstice.platform.getHistory().push(id ? `/artist/${id}` : `/search/${encodeURIComponent(person.name)}`);
  }

  solstice.commands.register({
    id: "credits-browser.show",
    title: "Credits browser: show credits for this track",
    keywords: "credits producer writer composer songwriter",
    async run() {
      try {
        const item = solstice.player.state()?.item;
        if (!item?.uri?.startsWith("spotify:track:")) return toast("play a song first");
        const r = await solstice.graphql("queryTrackCreditsGroupedModal", {
          trackUri: item.uri,
          contributorsLimit: 100,
          contributorsOffset: 0,
          enableCreditsRecognition: false,
          enableAiDisclosure: false, // sent by Spotify since 1.3.14
        });
        const items = r?.data?.trackUnion?.creditsTrait?.contributors?.items;
        if (!Array.isArray(items)) {
          console.warn(`[${NAME}]`, r);
          return toast("couldn't read the credits (Spotify changed?)");
        }
        // group -> person name -> { person, roles }, so "Max Martin: Composer, Lyricist" is one entry.
        const groups = new Map();
        for (const c of items) {
          if (!c?.name) continue;
          const g = c.roleGroup?.name || "Other";
          if (!groups.has(g)) groups.set(g, new Map());
          const people = groups.get(g);
          if (!people.has(c.name)) people.set(c.name, { person: c, roles: [] });
          const p = people.get(c.name);
          if (c.role && !p.roles.includes(c.role)) p.roles.push(c.role);
          if (!p.person.uri && c.uri) p.person = c;
        }

        const body = document.createElement("div");
        const { close } = solstice.ui.dialog({ title: `Credits: ${item.name}`, body });
        if (!groups.size) {
          body.textContent = "Spotify has no credits for this track.";
          return;
        }
        for (const [group, people] of groups) {
          const h = document.createElement("h3");
          h.textContent = group;
          h.style.cssText = "margin:16px 0 6px;font-size:15px";
          const ul = document.createElement("ul");
          ul.style.cssText = "list-style:none;margin:0;padding:0";
          for (const { person, roles } of people.values()) {
            const li = document.createElement("li");
            const b = document.createElement("button");
            b.type = "button";
            b.style.cssText =
              "display:block;width:100%;text-align:left;padding:6px 8px;margin:0 -8px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;cursor:pointer";
            b.onmouseenter = () => (b.style.background = "var(--background-elevated-highlight,#2a2a2a)");
            b.onmouseleave = () => (b.style.background = "none");
            const who = document.createElement("span");
            who.textContent = person.name;
            const what = document.createElement("span");
            what.textContent = roles.length ? ` · ${roles.join(", ")}` : "";
            what.style.color = "var(--text-subdued,#a7a7a7)";
            b.append(who, what);
            b.title = person.uri?.startsWith("spotify:artist:") ? "Open artist page" : "Search Spotify for this name";
            b.addEventListener("click", () => go(person, close));
            li.append(b);
            ul.append(li);
          }
          body.append(h, ul);
        }
      } catch (e) {
        console.warn(`[${NAME}]`, e);
        toast("couldn't load credits (Spotify changed?)");
      }
    },
  });
})();
