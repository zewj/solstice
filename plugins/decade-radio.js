// Decade radio: queues tracks from a year range, optionally narrowed to a genre (Spotify search "year:" and "genre:").
// Palette: "Decade radio: queue tracks from a year range"
(async () => {
  await solstice.ready;

  const NAME = "Decade radio";
  const toast = (t) => solstice.ui.toast(`${NAME}: ${t}`);
  const store = solstice.storage("decade-radio");

  async function search(term, offset) {
    const r = await solstice.graphql("searchTracks", {
      searchTerm: term,
      offset,
      limit: 50,
      numberOfTopResults: 5,
      includeAudiobooks: false,
      includePreReleases: false,
      includeLocalConcertsField: false,
      includeArtistHasConcertsField: false,
    });
    const items = r?.data?.searchV2?.tracksV2?.items;
    if (!Array.isArray(items)) throw Object.assign(new Error("search"), { raw: r });
    return items.map((i) => i?.item?.data?.uri).filter((u) => u?.startsWith("spotify:track:"));
  }

  function field(label, input) {
    const wrap = document.createElement("label");
    wrap.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;margin:10px 0";
    input.style.cssText =
      "width:160px;padding:6px 8px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);background:transparent;color:inherit;font:inherit";
    wrap.append(label, input);
    return wrap;
  }

  solstice.commands.register({
    id: "decade-radio.queue",
    title: "Decade radio: queue tracks from a year range",
    keywords: "year decade era 80s 90s genre",
    run() {
      const last = store.get("last", { from: 1990, to: 1999, genre: "", n: 30 });
      const num = (v) => Object.assign(document.createElement("input"), { type: "number", min: 1900, max: 2100, value: v });
      const from = num(last.from);
      const to = num(last.to);
      const genre = Object.assign(document.createElement("input"), { type: "text", value: last.genre, placeholder: "any genre" });
      const count = Object.assign(document.createElement("input"), { type: "number", min: 5, max: 50, value: last.n });
      const body = document.createElement("div");
      body.append(field("From year", from), field("To year", to), field("Genre (optional)", genre), field("How many tracks", count));
      solstice.ui.dialog({
        title: "Decade radio",
        body,
        buttons: [
          { label: "Cancel" },
          {
            label: "Queue",
            primary: true,
            async onClick(close) {
              let a = Math.round(Number(from.value)), b = Math.round(Number(to.value));
              if (!a || !b) return toast("enter both years");
              if (a > b) [a, b] = [b, a];
              const n = Math.min(50, Math.max(1, Math.round(Number(count.value) || 30)));
              const g = genre.value.trim().replace(/"/g, "");
              close();
              try {
                store.set("last", { from: a, to: b, genre: g, n });
              } catch (e) {
                console.warn(`[${NAME}] last choice not saved`, e); // full storage must not stop the search
              }
              try {
                const term = `year:${a}-${b}` + (g ? ` genre:"${g}"` : "");
                // A random page of the top 200 so each run differs; fall back to page one when it's short.
                let uris = await search(term, 50 * Math.floor(Math.random() * 4));
                if (uris.length < n) uris = [...new Set([...uris, ...(await search(term, 0))])];
                if (!uris.length) return toast(`nothing found for ${a}–${b}${g ? ` ${g}` : ""}`);
                // Fisher-Yates: sorting by a random comparator favours some positions.
                for (let i = uris.length - 1; i > 0; i--) {
                  const j = Math.floor(Math.random() * (i + 1));
                  [uris[i], uris[j]] = [uris[j], uris[i]];
                }
                uris = uris.slice(0, n);
                await solstice.player.queue(...uris);
                toast(`queued ${uris.length} tracks from ${a}–${b}`);
              } catch (e) {
                console.warn(`[${NAME}]`, e?.raw ?? e);
                toast("couldn't search (Spotify changed?)");
              }
            },
          },
        ],
      });
    },
  });
})();
