// node plugins/queue-dedup.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

let queue, removed, cmd, fail;
const toasts = [];
vm.runInNewContext(readFileSync(new URL("./queue-dedup.js", import.meta.url), "utf8"), {
  console: { warn() {} },
  solstice: {
    ready: Promise.resolve(),
    commands: { register: (c) => (cmd = c) },
    ui: { toast: (t) => toasts.push(t) },
    player: {
      api: {
        getQueue: async () => queue,
        removeFromQueue: async (x) => {
          if (fail) throw new Error("offline");
          removed = x.map((i) => i.uid).join();
        },
      },
    },
  },
});
await new Promise((r) => setImmediate(r));
const i = (uri, uid) => ({ uri, uid });
const run = async (q) => ((queue = q), (removed = ""), await cmd.run(), removed);

assert.equal(await run({ queued: [i("a", "q1"), i("b", "q2"), i("a", "q3")], nextUp: [i("b", "n1"), i("c", "n2")] }), "q3,n1");
// The same row listed again (context on repeat) is the kept copy itself.
assert.equal(await run({ queued: [], nextUp: [i("a", "n1"), i("b", "n2"), i("a", "n1")] }), "");
assert.match(toasts.at(-1), /no duplicates/);
assert.equal(await run({ queued: [i("a"), i("a")] }), "");
assert.match(toasts.at(-1), /no uid/);
fail = true;
await run({ queued: [i("a", "1"), i("a", "2")] });
assert.match(toasts.at(-1), /couldn't remove/);
console.log("queue-dedup ok");
