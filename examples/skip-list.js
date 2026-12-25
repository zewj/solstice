// Skip list: block a track once and Solstice skips it every time it comes up.
//   Alt+Shift+X  block / unblock the current track     (palette: "Skip list: ...")
//   Alt+Shift+Z  unblock the last track that was auto-skipped
// (Alt+Shift+B and U are Spotify's own: Like and Friend Activity.)
(async () => {
  await solstice.ready;
  const { toast } = solstice.ui;

  const KEY = "solstice.skipList"; // also read by stats.js, so it doesn't count blocked tracks
  const load = () => {
    try {
      return new Set(JSON.parse(localStorage.getItem(KEY) || "[]"));
    } catch {
      return new Set();
    }
  };
  const save = (set) => localStorage.setItem(KEY, JSON.stringify([...set]));
  const label = (item) => `${item.name} · ${(item.artists || []).map((a) => a.name).join(", ")}`;
  let lastSkipped = null;
  let streak = 0; // consecutive auto-skips; a playlist of only blocked tracks would otherwise skip forever

  solstice.player.onChange((state) => {
    const item = state?.item;
    if (!item || state.isPaused) return;
    if (!load().has(item.uri)) {
      streak = 0;
      return;
    }
    lastSkipped = item;
    if (++streak > 5) {
      streak = 0;
      solstice.player.pause();
      toast("Skip list: paused, everything coming up is blocked");
      return;
    }
    solstice.player.next();
    toast(`Skipped ${label(item)} (blocked). Alt+Shift+Z to unblock`);
  });

  function toggleCurrent() {
    const item = solstice.player.state()?.item;
    if (!item) return toast("Skip list: nothing is playing");
    if (item.type === "ad") return toast("Skip list: only tracks and episodes can be blocked");
    const list = load();
    if (list.delete(item.uri)) {
      save(list);
      toast(`Unblocked ${label(item)}`);
    } else {
      list.add(item.uri);
      save(list);
      lastSkipped = item;
      solstice.player.next();
      toast(`Blocked ${label(item)}. Alt+Shift+Z to unblock`);
    }
  }

  function unblockLast() {
    if (!lastSkipped) return toast("Skip list: nothing was skipped yet");
    const list = load();
    list.delete(lastSkipped.uri);
    save(list);
    toast(`Unblocked ${label(lastSkipped)}`);
    lastSkipped = null;
  }

  solstice.commands.register({ id: "skip-list.toggle", title: "Skip list: block or unblock current track", run: toggleCurrent });
  solstice.commands.register({ id: "skip-list.undo", title: "Skip list: unblock last skipped track", run: unblockLast });

  document.addEventListener("keydown", (e) => {
    if (!e.altKey || !e.shiftKey || e.ctrlKey || e.repeat) return; // repeat: holding the key would toggle back and forth
    if (e.code === "KeyX") {
      e.preventDefault();
      toggleCurrent();
    } else if (e.code === "KeyZ") {
      e.preventDefault();
      unblockLast();
    }
  });
})();
