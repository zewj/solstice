// Skip list: block a track once and Solstice skips it every time it comes up.
//   Alt+Shift+X  block / unblock the current track
//   Alt+Shift+Z  unblock the last track that was auto-skipped
// (Alt+Shift+B and U are Spotify's own: Like and Friend Activity.)
(async () => {
  await solstice.ready;

  const KEY = "solstice.skipList";
  const load = () => new Set(JSON.parse(localStorage.getItem(KEY) || "[]"));
  const save = (set) => localStorage.setItem(KEY, JSON.stringify([...set]));
  const label = (item) => `${item.name} · ${(item.artists || []).map((a) => a.name).join(", ")}`;
  let lastSkipped = null;

  function toast(text) {
    document.getElementById("solstice-skip-toast")?.remove();
    const el = document.createElement("div");
    el.id = "solstice-skip-toast";
    el.setAttribute("role", "status");
    el.textContent = text;
    el.style.cssText =
      "position:fixed;bottom:96px;left:50%;transform:translateX(-50%);z-index:99999;padding:10px 16px;" +
      "border-radius:8px;background:#f5a623;color:#1a1a1a;font:600 13px system-ui,sans-serif;box-shadow:0 4px 12px #0006";
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  solstice.player.onChange((state) => {
    const item = state?.item;
    if (!item || state.isPaused || !load().has(item.uri)) return;
    lastSkipped = item;
    solstice.player.next();
    toast(`Skipped ${label(item)} (blocked). Alt+Shift+Z to unblock`);
  });

  document.addEventListener("keydown", (e) => {
    if (!e.altKey || !e.shiftKey || e.ctrlKey) return;
    const list = load();
    if (e.code === "KeyX") {
      const item = solstice.player.state()?.item;
      if (!item) return;
      e.preventDefault();
      if (list.delete(item.uri)) {
        save(list);
        toast(`Unblocked ${label(item)}`);
      } else {
        list.add(item.uri);
        save(list);
        lastSkipped = item;
        solstice.player.next();
        toast(`Blocked ${label(item)}. Alt+Shift+Z to undo`);
      }
    } else if (e.code === "KeyZ" && lastSkipped) {
      e.preventDefault();
      list.delete(lastSkipped.uri);
      save(list);
      toast(`Unblocked ${label(lastSkipped)}`);
      lastSkipped = null;
    }
  });
})();
