// node plugins/mono-audio-settings.test.mjs: the mono switch on the Solstice page reads and writes Spotify's own setting.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

async function load(monoAudio, withSettings = true) {
  const commands = {}, toasts = [];
  let section, refreshed = 0;
  const solstice = {
    ready: Promise.resolve(),
    platform: { getSettingsAPI: () => ({ playback: { monoAudio } }) },
    commands: { register: (c) => (commands[c.id] = c) },
    ui: { toast: (t) => toasts.push(t) },
    ...(withSettings && { settings: { register: (s) => ((section = s), { refresh: () => refreshed++ }) } }),
  };
  vm.runInNewContext(readFileSync(new URL("./mono-audio.js", import.meta.url), "utf8"), { console: { warn() {} }, solstice });
  await new Promise((r) => setImmediate(r));
  return { section, field: section?.fields[0], toggle: commands["mono-audio.toggle"], toasts, refreshed: () => refreshed };
}
const fake = (value) => ({ value, getValue: async function () { return this.value; }, setValue: async function (v) { this.value = v; } });

{
  const mono = fake(true);
  const p = await load(mono);
  assert.equal(p.section.file, "mono-audio.js");
  assert.deepEqual([...p.section.hideCommands], [p.toggle.id]);
  assert.equal(await p.field.get(), true, "Spotify's current value is read");
  await p.field.set(false);
  assert.deepEqual([mono.value, await p.field.get()], [false, false]);
  await p.toggle.run();
  assert.deepEqual([mono.value, await p.field.get(), p.refreshed()], [true, true, 1]);
  assert.match(p.toasts.at(-1), /on \(both ears/);
}

for (const gone of [undefined, fake(undefined), fake("on")]) {
  const p = await load(gone);
  const before = gone?.value;
  await assert.rejects(p.field.get(), /can't be reached/, "unavailable, not off");
  await assert.rejects(p.field.set(true), /can't be reached/);
  assert.equal(gone?.value, before, "nothing written");
  await p.toggle.run();
  assert.match(p.toasts.at(-1), /can't reach the mono setting/);
}

{
  const mono = { ...fake(false), setValue: async () => { throw new Error("no"); } };
  const p = await load(mono);
  await assert.rejects(p.field.set(true), /no/);
  assert.equal(await p.field.get(), false);
}

{
  const mono = fake(false);
  const p = await load(mono, false);
  await p.toggle.run();
  assert.equal(mono.value, true, "works without the settings API");
}
