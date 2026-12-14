# Solstice

Mods for the official Spotify desktop app on Windows. No API key, no separate client: Solstice patches the app you already have, so Spotify opens modified however you start it.

Doesn't do ad-blocking or premium unlocking.

## Use

```
solstice install     patch Spotify and keep it patched after Spotify updates (starts at logon)
solstice uninstall   stop that and put Spotify back to original
solstice status      is Spotify patched?
```

Put themes (`*.css`) and extensions (`*.js`) in `%APPDATA%\solstice\extensions`. Solstice picks up changes within about 10 seconds; restart Spotify fully (tray → Quit, then reopen) to see them. A reload isn't enough: Spotify reads its UI files once at launch. File names may only use letters, digits, `.`, `_` and `-`.

## Inside Spotify

| | |
|---|---|
| **Alt+Shift+O** (or click the startup banner) | Solstice settings: switch each theme or extension on or off |
| **Alt+Shift+F5** | reload Spotify's window: applies on/off changes made in settings |

`solstice apply` / `restore` patch or unpatch once. After `install`, the background watcher re-applies within 10 seconds of a `restore`, so use `uninstall` to really undo.

Logs: `%LOCALAPPDATA%\solstice\watch.log`.

## Examples (in `examples/`)

- `solstice-theme.css`: warm near-black with amber in place of Spotify green.
- `skip-list.js`: Alt+Shift+X blocks the current track and it's skipped every time it comes up; Alt+Shift+X on it again, or Alt+Shift+Z right after a skip, unblocks it. The list is kept in Spotify's localStorage.
- `stats.js`: counts what you play (kept only on this PC); Alt+Shift+T shows top tracks and artists.

Copy any of them into the extensions folder to use it.

## Plugins (in `plugins/`)

Copy any into the extensions folder. Every action is in the command palette (**Alt+Shift+K**). Plugins that change how Spotify looks start switched off.

| File | What it does |
|---|---|
| `0-crash-guard.js` | Crash guard: notices Solstice files that keep throwing right after start and offers to switch them off. |
| `alarm-clock.js` | Alarm clock: wakes you with a playlist at a set time every day, volume rising over 60 seconds. |
| `album-art-zoom.js` | Album art zoom: the current cover at full resolution in a dialog. |
| `animated-background.js` | Animated background: blurred, slowly drifting album art behind the main view. |
| `artist-deep-stats.js` | Artist stats: your history with the artist playing now, from the local play history (history.js). |
| `auto-archive.js` | Auto archive: list liked songs you liked more than N months ago and haven't played since (play dates |
| `auto-skip-filter.js` | Auto-Skip Filter: skips tracks whose title or artist contains a keyword, explicit tracks, or tracks |
| `canvas-toggle.js` | Canvas toggle: hide Spotify's looping Canvas video, or show the blurred album art in its place. |
| `compact-mode.js` | Compact mode: denser layout with shorter track rows, tighter sidebar and smaller paddings. |
| `custom-fonts.js` | Custom fonts: use any font installed on this PC for Spotify's interface. |
| `discovery-score.js` | Discovery: how much of your listening in a range was new to you, from the local play history (history.js). |
| `duplicate-finder.js` | Duplicate finder: the same song twice in a playlist or Liked Songs (same track, or same title and |
| `dynamic-accent.js` | Dynamic accent: Spotify's accent color follows the current album art, lightened until text passes 4.5:1. |
| `eq-presets.js` | EQ presets on Spotify's own 6-band equalizer, remembered per audio output device. |
| `focus-mode.js` | Focus mode: Pomodoro that plays one playlist while you work and another on breaks. |
| `fullscreen-now-playing.js` | Fullscreen now playing: large cover, title, artist and progress, filling the screen Spotify is on. |
| `heatmap.js` | Heatmap: when you listen, by hour of day and day of week, from the local play history (history.js). |
| `hide-ui.js` | Hide UI: hide parts of Spotify you don't use (podcasts, audiobooks, individual Home shelves). |
| `history.js` | History: a private play log kept only on this PC; the other stats plugins read it. |
| `instant-replay.js` | Instant Replay: jump back in the current track. |
| `loop-section.js` | Loop Section: A-B repeat inside the current track; changing track clears it. |
| `play-counts.js` | Play counts: how often you've played what's on now, from the local play history (history.js). |
| `playback-speed.js` | Playback Speed: play at 0.5x to 2x. |
| `playlist-backup.js` | Playlist backup: export a playlist (or Liked Songs) to a JSON, CSV or plain-text file. |
| `playlist-history.js` | Playlist history: snapshot a playlist's tracks (on demand, and again each time Spotify starts) and |
| `playlist-merger.js` | Playlist merger: combine two or more playlists into a new one. |
| `playlist-sorter.js` | Playlist sorter: sort one of your playlists by release date, date added, title, artist or duration. |
| `profile-switcher.js` | Profile switcher: named sets of which Solstice files are on. |
| `queue-dedup.js` | Queue Dedup: removes repeat copies of a track (same uri) from what's coming up, queued and "next from" alike. |
| `queue-saver.js` | Queue Saver: save what's playing plus everything coming up under a name, and queue it again later. |
| `queue-shuffle-in-place.js` | Queue Shuffle in Place: shuffles the tracks you queued yourself; the playlist/album after them is left alone. |
| `random-album.js` | Random album: play a random saved album, preferring ones you haven't played (from history.js and from |
| `resume-position.js` | Resume Position: remembers where you were in tracks and episodes over 10 minutes and offers to jump back |
| `seasonal-themes.js` | Seasonal themes: Spotify's accent color changes with the season and a few holidays. |
| `sleep-timer-plus.js` | Sleep Timer+: pause after N minutes (fading the volume out over the last minute), after N songs, or when |
| `smart-playlists.js` | Smart playlists: rules over your Liked Songs (artist is/contains, liked after, duration, explicit) that |
| `smart-shuffle.js` | Smart Shuffle: true random shuffle of the tracks you queued, never the same artist twice in a row, |
| `snippet-runner.js` | Snippet runner: keep small JS and CSS snippets; run JS on demand or at startup, switch CSS on and off. |
| `stats-dashboard.js` | Stats: top tracks, artists and albums from the local play history (history.js). |
| `streaks.js` | Streaks: days in a row you've listened, overall and per artist, from the local play history (history.js). |
| `tag-system.js` | Tag system: your own tags on tracks (#gym, #study), kept on this PC. |
| `theme-editor.js` | Theme editor: write CSS that applies to Spotify as you type; saved between restarts. |
| `update-checker.js` | Update checker: tells you when Spotify updated itself and whether Solstice still reaches its services. |
| `vim-keys.js` | Vim keys: j/k move through track rows, Enter plays, g g / G jump to first / last, / focuses search. |
| `volume-per-track.js` | Volume per Track: remember "a bit louder/quieter" for specific tracks; applied whenever they play and undone |
| `wrapped.js` | Wrapped: a full-screen recap of any range from the local play history (history.js). |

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
