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
      const off = JSON.parse(localStorage.getItem("solstice.disabled") || "[]");
      return Array.isArray(off) ? off : [];
    } catch {
      return [];
    }
  };

  // Never throw out of a callback: report instead.
  const guard = (fn) => async (...args) => {
    try {
      return await fn(...args);
    } catch (e) {
      solstice.ui.toast(`Profile switcher: ${e?.message ?? e}`);
    }
  };

  const views = new Set(); // redraws the list wherever it is on the page
  const write = (all) => {
    store.set("all", all);
    views.forEach((draw) => draw());
  };
  const choices = () => ({ everything: [], ...profiles() });

  /** False when the user chose not to replace a profile. */
  async function saveProfile(name) {
    if (
      Object.hasOwn(profiles(), name) &&
      !(await solstice.ui.confirm("Replace profile?", `A profile named "${name}" already exists. Replace it?`, "Replace"))
    )
      return false;
    const all = profiles();
    all[name] = currentOff().filter((f) => f !== SELF);
    write(all);
    solstice.ui.toast(`Saved profile "${name}" (${all[name].length} files off)`);
    return true;
  }

  function switchTo(name) {
    const known = new Set(window.solsticeFiles || []);
    const off = choices()[name].filter((f) => known.has(f) && f !== SELF);
    if (currentOff().includes(SELF)) off.push(SELF); // switched off on the Solstice page, waiting for a reload: profiles don't cover it
    localStorage.setItem("solstice.disabled", JSON.stringify(off));
    // Registering again makes an open Solstice page read the list again, so no switch shows the old set until the reload.
    solstice.commands.register(switchCommand);
    location.reload();
  }

  async function removeProfile(name) {
    if (!(await solstice.ui.confirm("Delete profile?", `The profile "${name}" will be deleted. This can't be undone.`, "Delete"))) return;
    const all = profiles();
    delete all[name];
    write(all);
    solstice.ui.toast(`Deleted profile "${name}"`);
  }

  function pick(title, names, onPick) {
    if (!names.length) return solstice.ui.toast("No saved profiles yet. Save one first.");
    const { el } = solstice.ui.dialog({
      title,
      body: "Pick a profile.",
      buttons: [{ label: "Cancel" }, ...names.map((name) => ({ label: name, onClick: guard((close) => (close(), onPick(name))) }))],
    });
    el.lastChild.style.flexWrap = "wrap"; // the button row: many profiles must not overflow
  }

  let ids = 0;
  function nameField() {
    const id = `solstice-profile-name-${++ids}`; // the dialog can open over the page
    const label = Object.assign(document.createElement("label"), { htmlFor: id, textContent: "Profile name" });
    label.style.cssText = "display:block;margin-bottom:6px";
    const input = Object.assign(document.createElement("input"), { id, type: "text", placeholder: "minimal" });
    input.style.cssText =
      "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid var(--essential-subdued,#7c7c7c);" +
      "background:var(--background-base,#121212);color:inherit;font:14px system-ui,sans-serif";
    return { label, input };
  }

  solstice.commands.register({
    id: "profiles.save",
    title: "Profile switcher: save current set as profile",
    run: () => {
      const wrap = document.createElement("div");
      const { label, input } = nameField();
      wrap.append(label, input);
      const save = (close) => {
        const name = input.value.trim();
        if (!name) return input.focus();
        close();
        return saveProfile(name);
      };
      const { close } = solstice.ui.dialog({ title: "Save profile", body: wrap, buttons: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: guard(save) }] });
      input.onkeydown = guard((e) => e.key === "Enter" && save(close));
      input.focus();
    },
  });

  const switchCommand = {
    id: "profiles.switch",
    title: "Profile switcher: switch profile",
    keywords: "everything minimal",
    run: () => pick("Switch profile", Object.keys(choices()), switchTo),
  };
  solstice.commands.register(switchCommand);

  solstice.commands.register({
    id: "profiles.delete",
    title: "Profile switcher: delete profile",
    run: () => pick("Delete profile", Object.keys(profiles()), removeProfile),
  });

  function button(text, label, onclick) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "sol-btn", textContent: text, onclick });
    if (label) b.setAttribute("aria-label", label);
    b.style.cssText =
      "min-height:44px;padding:8px 18px;border-radius:999px;border:1px solid var(--essential-subdued,#7c7c7c);" +
      "background:transparent;color:inherit;font:inherit;font-size:14px;font-weight:700;cursor:pointer";
    return b;
  }

  solstice.settings?.register?.({
    file: SELF,
    hideCommands: ["profiles.save", "profiles.switch", "profiles.delete"],
    render(container) {
      const list = document.createElement("div");
      const { label, input } = nameField();
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      status.style.cssText = "min-height:1.4em;margin:8px 0 0";
      const attempt = async (fn) => {
        status.textContent = "";
        try {
          await fn();
        } catch (e) {
          status.textContent = String(e?.message ?? e);
        }
      };

      const draw = () => {
        const saved = profiles();
        const buttons = () => [...list.querySelectorAll("button")];
        const at = buttons().indexOf(document.activeElement);
        list.replaceChildren(
          ...Object.entries(choices()).map(([name, off]) => {
            const row = document.createElement("div");
            row.style.cssText =
              "display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--decorative-subdued,#292929)";
            const text = document.createElement("div");
            text.style.cssText = "flex:1 1 160px;min-width:0;overflow-wrap:anywhere";
            const count = Object.assign(document.createElement("div"), {
              textContent: off.length ? `${off.length} ${off.length === 1 ? "file" : "files"} off` : "Nothing off",
            });
            count.style.cssText = "font-size:13px;color:var(--text-subdued,#b3b3b3)";
            text.append(Object.assign(document.createElement("div"), { textContent: name }), count);
            row.append(text, button("Switch and reload", `Switch and reload: ${name}`, () => attempt(() => switchTo(name))));
            if (Object.hasOwn(saved, name)) row.append(button("Delete", `Delete ${name}`, () => attempt(() => removeProfile(name))));
            return row;
          }),
        );
        // The focused button was replaced: stay at the same place in the list.
        if (at >= 0) buttons()[Math.min(at, buttons().length - 1)].focus();
      };

      const save = () =>
        attempt(async () => {
          const name = input.value.trim();
          if (!name) {
            input.focus();
            throw new Error("Enter a profile name.");
          }
          if (await saveProfile(name)) input.value = "";
        });
      input.onkeydown = (e) => {
        if (e.key === "Enter" && !e.isComposing) save();
      };
      const form = document.createElement("div");
      form.style.cssText = "display:flex;flex-wrap:wrap;gap:8px";
      input.style.flex = "1 1 200px";
      input.style.width = "auto";
      input.style.minWidth = "0";
      form.append(input, button("Save current set", "", save));
      label.style.marginTop = "16px";
      container.append(list, label, form, status);
      draw();
      views.add(draw);
      return () => views.delete(draw);
    },
  });
})();
