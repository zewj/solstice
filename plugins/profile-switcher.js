// Profile switcher: named sets of which Solstice files are on.
//   "Profile switcher: save current set as profile"   "Profile switcher: switch profile"   "Profile switcher: delete profile"
// A profile stores the files that are off, so files you install later start switched on.
(async () => {
  await solstice.ready;

  const SELF = "profile-switcher.js";
  const store = solstice.storage("profiles");
  const profiles = () => Object.assign(Object.create(null), store.get("all", {})); // no prototype: any name is safe
  const currentOff = () => {
    try {
      return JSON.parse(localStorage.getItem("solstice.disabled") || "[]");
    } catch {
      return [];
    }
  };

  // Never throw out of a callback: report instead.
  const guard = (fn) => (...args) => {
    try {
      return fn(...args);
    } catch (e) {
      solstice.ui.toast(`Profile switcher: ${e?.message ?? e}`);
    }
  };

  function pick(title, names, onPick) {
    if (!names.length) return solstice.ui.toast("No saved profiles yet. Save one first.");
    const { el } = solstice.ui.dialog({
      title,
      body: "Pick a profile.",
      buttons: [{ label: "Cancel" }, ...names.map((name) => ({ label: name, onClick: guard((close) => (close(), onPick(name))) }))],
    });
    el.lastChild.style.flexWrap = "wrap"; // the button row: many profiles must not overflow
  }

  solstice.commands.register({
    id: "profiles.save",
    title: "Profile switcher: save current set as profile",
    run: () => {
      const wrap = document.createElement("div");
      const label = Object.assign(document.createElement("label"), { htmlFor: "solstice-profile-name", textContent: "Profile name" });
      label.style.cssText = "display:block;margin-bottom:6px";
      const input = Object.assign(document.createElement("input"), { id: "solstice-profile-name", type: "text", placeholder: "minimal" });
      input.style.cssText =
        "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);" +
        "background:var(--background-base,#121212);color:inherit;font:14px system-ui,sans-serif";
      wrap.append(label, input);
      const save = (close) => {
        const name = input.value.trim();
        if (!name) return input.focus();
        close();
        const write = () => {
          const all = profiles();
          all[name] = currentOff().filter((f) => f !== SELF);
          store.set("all", all);
          solstice.ui.toast(`Saved profile "${name}" (${all[name].length} files off)`);
        };
        if (!Object.hasOwn(profiles(), name)) return write();
        solstice.ui.confirm("Replace profile?", `A profile named "${name}" already exists. Replace it?`, "Replace").then((ok) => ok && guard(write)());
      };
      const { close } = solstice.ui.dialog({ title: "Save profile", body: wrap, buttons: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: guard(save) }] });
      input.onkeydown = guard((e) => e.key === "Enter" && save(close));
      input.focus();
    },
  });

  solstice.commands.register({
    id: "profiles.switch",
    title: "Profile switcher: switch profile",
    keywords: "everything minimal",
    run: () => {
      const all = { everything: [], ...profiles() };
      pick("Switch profile", Object.keys(all), (name) => {
        const known = new Set(window.solsticeFiles || []);
        const off = all[name].filter((f) => known.has(f) && f !== SELF);
        localStorage.setItem("solstice.disabled", JSON.stringify(off));
        location.reload();
      });
    },
  });

  solstice.commands.register({
    id: "profiles.delete",
    title: "Profile switcher: delete profile",
    run: () =>
      pick("Delete profile", Object.keys(profiles()), async (name) => {
        if (!(await solstice.ui.confirm("Delete profile?", `The profile "${name}" will be deleted. This can't be undone.`, "Delete"))) return;
        guard(() => {
          const all = profiles();
          delete all[name];
          store.set("all", all);
          solstice.ui.toast(`Deleted profile "${name}"`);
        })();
      }),
  });
})();
