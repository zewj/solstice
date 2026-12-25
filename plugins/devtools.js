// DevTools: explains how to open Chromium DevTools for Spotify and copies the start command.
//   Palette: "DevTools: how to open"
(async () => {
  await solstice.ready;
  const NAME = "DevTools";
  const PORT = 9222;
  // The installer version lives in %APPDATA%; the Microsoft Store version has no Spotify.exe you can pass flags to.
  const COMMAND = `"%APPDATA%\\Spotify\\Spotify.exe" --remote-debugging-port=${PORT}`;

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = Object.assign(document.createElement("textarea"), { value: text });
      ta.style.cssText = "position:fixed;opacity:0";
      const focused = document.activeElement;
      (document.querySelector("dialog[open]") ?? document.body).append(ta); // the open dialog makes the page inert: nothing outside it can be selected
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      focused?.focus();
      return ok;
    }
  }

  function show() {
    const body = document.createElement("div");
    const steps = document.createElement("ol");
    steps.style.cssText = "margin:0;padding-left:20px;display:grid;gap:8px;line-height:1.45";
    const code = Object.assign(document.createElement("code"), { textContent: COMMAND });
    code.style.cssText = "display:block;margin-top:6px;padding:8px;border-radius:6px;background:var(--background-base,#121212);font-size:13px;word-break:break-all;user-select:all";
    const li = (...parts) => {
      const el = document.createElement("li");
      el.append(...parts);
      steps.append(el);
    };
    li("Quit Spotify completely: tray icon, then Quit (closing the window isn't enough).");
    li("Press Win+R, paste this and press Enter:", code);
    li(`In Chrome or Edge, open chrome://inspect (edge://inspect), choose Configure… and add localhost:${PORT}.`);
    li('Spotify\'s page appears under Remote Target. Click "inspect".');
    const note = document.createElement("p");
    note.style.cssText = "color:var(--text-subdued,#b3b3b3);font-size:13px;margin:16px 0 0";
    note.textContent =
      "While Spotify runs this way, any program on this computer can control it through that port. " +
      "Start Spotify normally again when you're done. The Microsoft Store version of Spotify can't be started with this option.";
    body.append(steps, note);

    solstice.ui.dialog({
      title: "Open DevTools for Spotify",
      body,
      width: "min(560px,90vw)",
      buttons: [
        { label: "Close" },
        {
          label: "Copy command",
          primary: true,
          onClick: async (close) => {
            if (await copy(COMMAND)) return close(), solstice.ui.toast(`${NAME}: command copied`);
            solstice.ui.toast(`${NAME}: couldn't copy, select the command above instead`); // dialog stays open for that
          },
        },
      ],
    });
  }

  solstice.commands.register({ id: "devtools.howto", title: "DevTools: how to open", keywords: "inspect debug console developer chrome", run: show });
})();
