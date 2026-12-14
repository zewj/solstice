// Update checker: tells you when Spotify updated itself and whether Solstice still reaches its services.
//   "Update checker: run health check"
// Runs both checks on start; the version is read from the user agent ("Spotify/1.3.13...").
(async () => {
  await solstice.ready;

  const store = solstice.storage("update-checker");
  const SERVICES = ["PlayerAPI", "PlaybackAPI", "LibraryAPI", "PlaylistAPI"];

  function health() {
    return SERVICES.filter((name) => {
      try {
        return !solstice.service(name);
      } catch {
        return true;
      }
    });
  }

  try {
    const version = (/Spotify\/([\d.]+)/.exec(navigator.userAgent) || [])[1];
    const last = store.get("version", null);
    if (version && version !== last) {
      store.set("version", version);
      if (last) solstice.ui.toast(`Spotify updated to ${version}: if something broke, open Solstice settings`, 8000);
    }
  } catch (e) {
    console.error("[update-checker]", e);
  }

  // Same 2 s settle delay the loader uses before its own service check.
  setTimeout(() => {
    try {
      const failed = health();
      if (failed.length) solstice.ui.toast(`Solstice can't reach: ${failed.join(", ")}`, 8000);
    } catch (e) {
      console.error("[update-checker]", e);
    }
  }, 2000);

  solstice.commands.register({
    id: "update-checker.health",
    title: "Update checker: run health check",
    keywords: "services status",
    run: () => {
      const failed = health();
      solstice.ui.toast(failed.length ? `Not reachable: ${failed.join(", ")}` : `All ${SERVICES.length} services reachable`);
    },
  });
})();
