# Solstice

Mods for the official Spotify desktop app on Windows. No API key, no separate client: Solstice patches the app you already have, so Spotify opens modified however you start it.

Doesn't do ad-blocking or premium unlocking.

## Use

```
solstice install     patch Spotify and keep it patched after Spotify updates (starts at logon)
solstice uninstall   stop that and put Spotify back to original
solstice status      is Spotify patched?
```

Put themes (`*.css`) and extensions (`*.js`) in `%APPDATA%\solstice\extensions`. Solstice picks up changes within about 10 seconds; restart Spotify (tray → Quit, then reopen) to see them. File names may only use letters, digits, `.`, `_` and `-`.

## Inside Spotify

| | |
|---|---|
| **Alt+Shift+S** (or click the startup banner) | Solstice settings: switch each theme or extension on or off |
| **Alt+Shift+R** | reload Spotify's window to pick up changes |

`solstice apply` / `restore` patch or unpatch once. After `install`, the background watcher re-applies within 10 seconds of a `restore`, so use `uninstall` to really undo.

Logs: `%LOCALAPPDATA%\solstice\watch.log`.

## Examples (in `examples/`)

- `solstice-theme.css`: warm near-black with amber in place of Spotify green.
- `skip-list.js`: Alt+Shift+B blocks the current track and it's skipped every time it comes up; Alt+Shift+B on it again, or Alt+Shift+U right after a skip, unblocks it. The list is kept in Spotify's localStorage.

- `stats.js`: counts what you play (kept only on this PC); Alt+Shift+T shows top tracks and artists.

Copy any of them into the extensions folder to use it.

## Writing an extension

```js
(async () => {
  await solstice.ready;

  solstice.player.onChange((state) => {
    console.log("now playing", state.item?.name, "paused:", state.isPaused);
  });
})();
```

### `solstice.player`

| | |
|---|---|
| `state()` | Spotify's player state: `item` (`name`, `uri`, `artists`, `album`, `images`, `duration`…), `isPaused`, `shuffle`, `repeat`, `positionAsOfTimestamp`, `nextItems`, `previousItems`… |
| `play(uri)`, `pause()`, `resume()` | |
| `next()`, `previous()`, `seek(ms)` | |
| `queue(...uris)` | add tracks to the queue |
| `onChange(fn)` | `fn(state)` when the track or play/pause changes; returns an unsubscribe function |
| `api` | Spotify's raw PlayerAPI: also `setShuffle`, `setRepeat`, `setSpeed`, `setSleepTimer`, `getQueue`, `insertIntoQueue`, `removeFromQueue`, `reorderQueue`, `clearQueue`, `skipTo`, `seekBy`… |

### Spotify's services (raw)

| | Methods (Spotify 1.3.13) |
|---|---|
| `solstice.playback` | `getVolume`, `setVolume`, `raiseVolume`, `lowerVolume`, `getPlaybackInfo`… |
| `solstice.library` | `getContents`, `getTracks`, `add`, `remove`, `contains`, `pin`, `unpin`… |
| `solstice.playlists` | `getPlaylist`, `getContents`, `getMetadata`, `add`, `remove`, `move`, `updateDetails`, `uploadImage`… |
| `solstice.service(name)` | any other registry service by its name |
| `solstice.platform` | Spotify's platform object (`getSettingsAPI`, `getEqualizerAPI`, `getHistory`, …) |
| `solstice.findSource(regex)` | ids of modules whose code matches; reads text, runs nothing |
| `solstice.settings()` | open the settings dialog |

## How it works

`solstice.exe` rewrites `%APPDATA%\Spotify\Apps\xpui.spa` (a zip of Spotify's UI), adding one script tag to `index.html` plus `solstice.js` and your files. The loader then injects each file you haven't switched off in settings (stored in Spotify's localStorage as `solstice.disabled`). The original is kept as `xpui.spa.solstice-bak`.

Inside Spotify, the loader gets rspack's `require` by pushing a fake chunk onto `rspackChunk`, finds the platform object in the React tree, and resolves services from `platform.getRegistry()` with the `Symbol("PlayerAPI")`-style tokens it finds by searching module source. Nothing depends on minified names or module ids.

After a Spotify update breaks something, copy `tools/probe.js` into the extensions folder, restart Spotify, and it shows a report of what changed.

## Build

```
npm install
npm run build                                  # loader/solstice.ts -> dist/solstice.js
$env:CARGO_HOME = "$env:USERPROFILE\.cargo"   # only if the default CARGO_HOME isn't writable
cargo test --release
cargo build --release                          # target\release\solstice.exe + solstice-watch.exe
node loader/hook.test.mjs <xpui-snapshot.js from xpui.spa> dist/solstice.js
```
