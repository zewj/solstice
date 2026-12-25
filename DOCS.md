# Solstice reference

Everything in detail: commands, files, every plugin, and how to write your own. New here? Start with the [README](README.md).

## Commands

```
solstice install     patch Spotify and keep it patched after Spotify updates (starts at logon)
solstice uninstall   stop that and put Spotify back to original
solstice status      is Spotify patched?
```

Put themes (`*.css`) in `%APPDATA%\solstice\themes` and plugins (`*.js`) in `%APPDATA%\solstice\extensions`; the Solstice page has a button that opens each folder. Themes apply as soon as you save the file, whichever editor you use. New or changed plugins need a full restart of Spotify (tray → Quit, then reopen), about 10 seconds after saving: Spotify reads its UI files once at launch, so a reload isn't enough. File names may only use letters, digits, `.`, `_` and `-`.

## Custom CSS and themes

On the Solstice page, **Themes** has:

- **Custom CSS**: write CSS that applies as you type and saves by itself. It comes after every theme, so it wins. The switch turns it off and keeps the text.
- **Theme files**: switch each on or off, open one to edit it, or make one with **New theme**. Edits apply as you type and are written to the file. If the file was also changed elsewhere, you choose which version to keep.

The editor has line numbers, suggestions (Ctrl+Space; type `--` for Spotify's variables), find (Ctrl+F) and undo. Press Esc, then Tab to leave it with the keyboard.

If your CSS makes Spotify unusable: Alt+Shift+K, then "Custom CSS: turn off". Custom CSS rules skip the Solstice page itself, and CSS that hides the page is switched off.

Files and folders go through Solstice's background watcher. Without it, installed themes and Custom CSS still work, and theme files are read only.

CSS from the earlier `theme-editor.js` plugin moves into Custom CSS the first time; you can delete that file.

## Inside Spotify

| | |
|---|---|
| **Alt+Shift+K** | command palette: type to find any Solstice or plugin action, Enter runs it |
| **Alt+Shift+O**, or the puzzle button next to Home | the Solstice page, between Spotify's top bar and the playback bar. **Plugins**: search, an on/off switch each, and for the selected one its description, actions and settings. **Themes**: Custom CSS and your theme files, with an editor. **Shortcuts & about**: hotkeys, version, status |
| **Alt+Shift+F5** | reload Spotify's window: applies plugins switched on or off (themes don't need it) |

`solstice apply` / `restore` patch or unpatch once. After `install`, the background watcher re-applies within 10 seconds of a `restore`, so use `uninstall` to really undo.

Logs: `%LOCALAPPDATA%\solstice\watch.log`.

## Outside Spotify (after `install`)

The watcher also runs a small bridge on `127.0.0.1` that the patched Spotify connects to. It works while Spotify is minimized or in the background.

**Global hotkeys:** edit `%APPDATA%\solstice\hotkeys.txt`, which is created on first run. Saved changes apply within 10 seconds.

| Default | Action |
|---|---|
| **Ctrl+Alt+Space** | play / pause |
| **Ctrl+Alt+Right** | next track |
| **Ctrl+Alt+Left** | previous track |

Lines look like `ctrl+shift+f9 = next`. The actions are `play`, `pause`, `toggle`, `next` and `prev`. The modifiers are `ctrl`, `alt`, `shift` and `win`, and each line needs at least one. The keys are `a`–`z`, `0`–`9`, `f1`–`f24`, the arrows, `space`, `home`, `end`, `pageup`, `pagedown`, `insert` and `delete`. Ctrl+Alt+letter is best avoided because it is AltGr on many keyboard layouts. A key another app already holds is skipped and noted in `watch.log`. While the watcher runs, a global hotkey belongs to Solstice in every app. Some editors use Ctrl+Alt+Left/Right for navigation, so remap these defaults if that bites. The media keys keep working as before.

**Terminal:** `solstice play|pause|toggle|next|prev`. `solstice now` prints the current track as `Artist - Title`, or "nothing playing".

**OBS / stream overlay:** Spotify's current track is kept in `%LOCALAPPDATA%\solstice\nowplaying.txt` (`Artist - Title`, for a Text source with "Read from file") and `nowplaying.json` (`title`, `artist`, `album`, `cover` image URL, `uri`, `playing`). Both are emptied within a minute of Spotify closing.

Security: the bridge listens on 127.0.0.1 only. Every command and track update must carry the token from `%LOCALAPPDATA%\solstice\bridge.json`, and requests from any web origin except Spotify's own page are refused. The bridge only queues those five player actions and runs nothing. The port and token stay the same across restarts. If the port is taken, the bridge moves to a new one with a new token and Spotify needs one restart to pick it up.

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
| `adblock.js` | Ad blocker: switches off Spotify's ad slots (audio, video, banners) and hides the boxes they leave. To turn it off, use its switch, then quit and reopen Spotify. |
| `alarm-clock.js` | Alarm clock: wakes you with a playlist at a set time every day, volume rising over 60 seconds. |
| `album-art-zoom.js` | Album art zoom: the current cover at full resolution in a dialog. |
| `animated-background.js` | Animated background: blurred, slowly drifting album art behind the main view. |
| `artist-deep-stats.js` | Artist stats: your history with the artist playing now, from the local play history (history.js). |
| `artist-graph.js` | Artist graph: a web of artists related to the one playing (two hops), drawn as a map with a list version. |
| `auto-archive.js` | Auto archive: list liked songs you liked more than N months ago and haven't played since (play dates come from history.js, kept on this PC), then move the ticked ones to an "Archive" playlist. |
| `auto-skip-filter.js` | Auto-Skip Filter: skips tracks whose title or artist contains a keyword, explicit tracks, or tracks shorter/longer than set bounds. |
| `bulk-actions.js` | Bulk actions: tick tracks on playlist and album pages, then like, queue, add or remove them all at once. |
| `canvas-toggle.js` | Canvas toggle: hide Spotify's looping Canvas video, or show the blurred album art in its place. |
| `compact-mode.js` | Compact mode: denser layout with shorter track rows, tighter sidebar and smaller paddings. |
| `cover-generator.js` | Cover generator: make a 640 px cover for one of your playlists from a grid of its album art or a gradient of their colors. |
| `credits-browser.js` | Credits browser: the playing track's credits grouped by role; click a person to open their artist page, or to search for their other work when Spotify has no page for them. |
| `custom-fonts.js` | Custom fonts: use any font installed on this PC for Spotify's interface. |
| `dead-track-detector.js` | Dead track detector: find tracks in a playlist that Spotify can no longer play, and swap in a playable copy of the same song. |
| `decade-radio.js` | Decade radio: queues tracks from a year range, optionally narrowed to a genre (Spotify search "year:" and "genre:"). |
| `devtools.js` | DevTools: explains how to open Chromium DevTools for Spotify and copies the start command. |
| `discovery-score.js` | Discovery: how much of your listening in a range was new to you, from the local play history (history.js). |
| `duplicate-finder.js` | Duplicate finder: the same song twice in a playlist or Liked Songs (same track, or same title and artist once "Remastered", "Live", "Radio Edit"... are stripped). |
| `dynamic-accent.js` | Dynamic accent: Spotify's accent color follows the current album art, lightened until text passes 4.5:1. |
| `eq-presets.js` | EQ presets: presets for Spotify's own 6-band equalizer, remembered per audio output device. |
| `floating-lyrics.js` | Floating lyrics: an always-on-top window with the current lyric line big and the next one dimmed (uses lyrics.js). |
| `focus-mode.js` | Focus mode: Pomodoro that plays one playlist while you work and another on breaks. |
| `folders-plus.js` | Folders plus: makes a playlist folder and moves playlists into it by rule (name contains..., or made by me). |
| `fullscreen-now-playing.js` | Fullscreen now playing: large cover, title, artist and progress, filling the screen Spotify is on. |
| `heatmap.js` | Heatmap: when you listen, by hour of day and day of week, from the local play history (history.js). |
| `hidden-gems.js` | Hidden gems: low-playcount album tracks from artists you already listen to (Liked Songs and History). |
| `hide-ui.js` | Hide UI: hide parts of Spotify you don't use (podcasts, audiobooks, individual Home shelves). |
| `history.js` | History: a private play log kept only on this PC; the other stats plugins read it. |
| `home-assistant.js` | Home Assistant: fires a Home Assistant webhook trigger when a track starts or playback pauses. |
| `instant-replay.js` | Instant Replay: jump back in the current track. |
| `karaoke.js` | Karaoke: fullscreen synced lyrics, the current line large with the next one below it. |
| `keep-playing.js` | Keep playing: starts the music again when Discord pauses it during a call or screen share. |
| `label-explorer.js` | Label explorer: finds more albums from the playing album's record label, each with Play and Open buttons. |
| `liked-filter.js` | Liked filter: filter Liked Songs by artist, release years, explicit or date added, then play, queue or save the result. |
| `loop-section.js` | Loop Section: A-B repeat inside the current track; changing track clears it. |
| `lyrics-search.js` | Lyrics search: find a song from a line of its lyrics, then play or queue it. |
| `lyrics-sync-tool.js` | Lyrics sync tool: time your own lyrics line by line while the song plays, save them for Lyrics and Karaoke, export .lrc. |
| `lyrics.js` | Lyrics: synced lyrics from LRCLIB for the current track, the current line highlighted and kept in view. |
| `mono-audio.js` | Mono Audio: switch Spotify's own mono downmix on or off. |
| `never-played.js` | Never played: removes tracks you've played before (per the History plugin) from Up next. |
| `new-release-tracker.js` | New releases: albums, singles and EPs from the artists you follow, released in the last N days, newest first. |
| `play-counts.js` | Play counts: how often you've played what's on now, from the local play history (history.js). |
| `playback-rules.js` | Playback rules: per playlist or album, a crossfade length or forced gapless (crossfade and Automix off); your own settings come back elsewhere. |
| `playback-speed.js` | Playback Speed: play at 0.5x to 2x. |
| `playlist-backup.js` | Playlist backup: export a playlist (or Liked Songs) to a JSON, CSV or plain-text file. |
| `playlist-history.js` | Playlist history: snapshot a playlist's tracks (on demand, and again each time Spotify starts) and see what was added or removed since the previous snapshot. |
| `playlist-merger.js` | Playlist merger: combine two or more playlists into a new one. |
| `playlist-sorter.js` | Playlist sorter: sort one of your playlists by release date, date added, title, artist or duration. |
| `playlist-splitter.js` | Playlist splitter: split a playlist into new playlists by decade of release or by main artist; you see the counts first. |
| `profile-switcher.js` | Profile switcher: named sets of which Solstice files are on. |
| `queue-dedup.js` | Queue Dedup: removes repeat copies of a track (same uri) from what's coming up, queued and "next from" alike. |
| `queue-saver.js` | Queue Saver: save what's playing plus everything coming up under a name, and queue it again later. |
| `queue-shuffle-in-place.js` | Queue Shuffle in Place: shuffles the tracks you queued yourself; the playlist/album after them is left alone. |
| `random-album.js` | Random album: play a random saved album, preferring ones you haven't played (from history.js and from what this plugin sees play). |
| `resume-position.js` | Resume Position: remembers where you were in tracks and episodes over 10 minutes (set on its page) and offers to jump back there when one starts again. |
| `romanize.js` | Romanize: romaji for Japanese kana and Revised Romanization for Korean under each lyric line. |
| `sample-finder.js` | Sample finder: looks up the playing track on WhoSampled (its samples, covers and remixes) in your browser. |
| `seasonal-themes.js` | Seasonal themes: Spotify's accent color changes with the season and a few holidays. |
| `share-card.js` | Share card: draws a 1080x1080 image of the current track (cover, title, artist, colors from the cover). |
| `sidebar-customizer.js` | Sidebar customizer: hide and reorder Your Library's filter chips, and hide top-bar buttons. |
| `similar-songs.js` | Similar songs: a radio from the current track, built from related artists' top tracks (and the artist's own). |
| `skip-intros.js` | Skip Intros: mark where a track's intro ends and its outro starts; it then starts past the intro and skips at the outro. |
| `sleep-timer-plus.js` | Sleep Timer+: pause after N minutes (fading the volume out over the last minute, or as set on its page), after N songs, or when the current album ends; volume goes back to where it was. |
| `smart-playlists.js` | Smart playlists: rules over your Liked Songs (artist is/contains, liked after, duration, explicit) that rebuild into a real playlist on demand. |
| `smart-shuffle.js` | Smart Shuffle: true random shuffle of the tracks you queued, never the same artist twice in a row, with anything played in the last 50 tracks moved to the end. |
| `snippet-runner.js` | Snippet runner: keep small JS and CSS snippets; run JS on demand or at startup, switch CSS on and off. |
| `song-link.js` | Song link: copies a link to the current track that opens in any streaming service (song.link), or its Spotify link. |
| `stats-dashboard.js` | Stats dashboard: top tracks, artists and albums from the local play history (history.js). |
| `streaks.js` | Streaks: days in a row you've listened, overall and per artist, from the local play history (history.js). |
| `tag-system.js` | Tag system: your own tags on tracks (#gym, #study), kept on this PC. |
| `update-checker.js` | Update checker: tells you when Spotify updated itself and whether Solstice still reaches its services. |
| `vim-keys.js` | Vim keys: j/k move through track rows, Enter plays, g g / G jump to first / last, / focuses search. |
| `volume-per-track.js` | Volume per Track: remember "a bit louder/quieter" for specific tracks; applied whenever they play and undone after. |
| `webhooks.js` | Webhooks: POSTs a JSON event to your URLs when a track starts, pauses or resumes. |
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
| `next()`, `previous()`, `seek(ms)` | `seek` goes to a position from the start of the track |
| `queue(...uris)` | add tracks to the queue |
| `onChange(fn)` | `fn(state)` within half a second of subscribing, then when the track or play/pause changes; returns an unsubscribe function |
| `api` | Spotify's raw PlayerAPI: also `setShuffle`, `setRepeat`, `setSpeed`, `setSleepTimer`, `getQueue`, `insertIntoQueue`, `removeFromQueue`, `reorderQueue`, `clearQueue`, `skipTo`, `seekBy`… |

### Plugin building blocks

| | |
|---|---|
| `solstice.commands.register({ id, title, run, keywords? })` | add an action to the command palette and to the plugin's page; registering an `id` again replaces it. Also `commands.unregister(id)`, `commands.list()` and `commands.run(id)` |
| `solstice.storage(name)` | `get(key, fallback)`, `set(key, value)`, `remove(key)`: JSON values in Spotify's localStorage as `solstice.<name>.<key>`. `set` throws when the storage is full |
| `solstice.ui.toast(text, ms = 3500)` | short message at the bottom of the window |
| `solstice.ui.dialog({ title, body, buttons?, width? })` | modal dialog; `body` is a node or plain text, each button is `{ label, primary?, onClick?(close) }`. Returns `{ el, close }` |
| `solstice.ui.button(label, primary, onClick)` | a styled `<button>` |
| `solstice.ui.confirm(title, text, confirmLabel)` | promise: `true` if confirmed, `false` if cancelled or closed |
| `solstice.ui.palette()` | open the command palette |
| `solstice.settings(file?)` | open the Solstice page at "Shortcuts & about", or with a file name (`"webhooks.js"`) at that plugin, or the plugin list if it isn't installed; returns `{ el, close }` (`el` fires `close`) |
| `solstice.settings.register({ … })` | add settings to the plugin's page, see below; returns `{ refresh }` |
| `solstice.plugins()` | open the Solstice page at the plugins; does nothing while a Solstice dialog is open |
| `solstice.version` | Solstice's version |

Play history is kept on this PC in Spotify's IndexedDB with no limit. If IndexedDB is unavailable, the latest 5,000 plays are kept. A plugin that reads plays should copy `loadPlays()` from `plugins/history.js`; `solstice.history.plays` in localStorage holds only plays waiting to be moved.

### Settings on the plugin's page

```js
solstice.settings?.register?.({
  fields: [
    { type: "toggle", label: "Fade in", get: () => store.get("fade", true), set: (on) => store.set("fade", on) },
    { type: "number", label: "Snooze", min: 1, max: 60, unit: "minutes", get: () => store.get("snooze", 9), set: (n) => store.set("snooze", n) },
    { type: "button", label: "Connection", button: "Send test", run: async () => { await send(); return "Sent."; } },
  ],
  hideCommands: ["my-plugin.toggle-fade"],
});
```

| | |
|---|---|
| `fields` | every field has `type`, `label`, `help?`, `get()` and `set(value)`; both may be async. When `set` throws or rejects, its message is shown at the field, which goes back to `get()`. Text and numbers save on Enter or on leaving the field, the others at once |
| `toggle`, `time` (`"HH:MM"`), `textarea`, `secret` (masked) | the last two take `placeholder?` |
| `text` | `placeholder?`, `suggestions?`: a list, or a function returning one |
| `select` | `options`: strings or `{ value, label }`, or a function returning them (may be async) |
| `number`, `range` | `min?`, `max?`, `step?`, `unit?`. Values outside the limits are never passed to `set` |
| `button` | `button` is its text, `run()` may return a text to show beside it. No `get` or `set` |
| `render(container)` | for what fields can't express; can be combined with `fields`. May return a cleanup function, called when the user leaves the plugin's page |
| `title?` | heading of the section; registering the same title again replaces it |
| `hideCommands?` | ids of commands that only flip one of these settings: no button on the page, still in the palette |
| `file?` | the plugin's file name. Only needed when `register` isn't called from the plugin's own file |

All fields are read again after one of the plugin's actions runs, or when it calls `refresh()`. `refresh()` doesn't call `render` again: a section with `render` redraws its own part.

### Spotify's services (raw)

| | Methods (Spotify 1.3.13) |
|---|---|
| `solstice.playback` | `getVolume`, `setVolume`, `raiseVolume`, `lowerVolume`, `getPlaybackInfo`… |
| `solstice.library` | `getContents`, `getTracks`, `add`, `remove`, `contains`, `pin`, `unpin`… |
| `solstice.playlists` | `getPlaylist`, `getContents`, `getMetadata`, `add`, `remove`, `move`, `updateDetails`, `uploadImage`… |
| `solstice.service(name)` | any other registry service by its name; throws if there is none |
| `solstice.platform` | Spotify's platform object (`getSettingsAPI`, `getEqualizerAPI`, `getHistory`, …) |
| `solstice.findSource(regex)` | ids of modules whose code matches; reads text, runs nothing |
| `solstice.graphql(name, vars)` | run one of Spotify's own GraphQL operations (116 listed in 1.3.13: `queryArtistOverview`, `queryArtistRelated`, `searchTracks`, `queryTrackCreditsGroupedModal`…); returns a promise of `{ data, errors }`. Names: `Object.keys(window.solsticeGql)`, minus a few that only Spotify's built-in snapshot has (such as `getAlbum`): those work too, and are listed once used |
| `solstice.require` | rspack's `require`, to load a module by id |

## How it works

`solstice.exe` rewrites `%APPDATA%\Spotify\Apps\xpui.spa` (a zip of Spotify's UI), adding one script tag to `index.html` plus `solstice.js` and your files. The loader then injects each file you haven't switched off on the Solstice page (stored in Spotify's localStorage as `solstice.disabled`). The original is kept as `xpui.spa.solstice-bak`.

Inside Spotify, the loader gets rspack's `require` by pushing a fake chunk onto `rspackChunk`, finds the platform object in the React tree, and resolves services from `platform.getRegistry()` with the `Symbol("PlayerAPI")`-style tokens it finds by searching module source. Nothing depends on minified names or module ids.

The patcher also lists every GraphQL operation in `xpui.spa` with its query hash (`window.solsticeGql`); the loader finds the ones in Spotify's built-in snapshot by module source. So `solstice.graphql()` can call any of them the way Spotify does, with your own login, without a Web API key.

`solstice-watch.exe` also answers the page on 127.0.0.1. One of its routes, `GET /call`, says whether Discord is using the microphone; `keep-playing.js` asks it when the music pauses.

After a Spotify update breaks something, copy `tools/probe.js` into the extensions folder, restart Spotify, and it shows a report of the modules, services and player state it finds.

## Build

Needs [Node.js](https://nodejs.org), [Rust](https://rustup.rs) and the Visual Studio Build Tools with "Desktop development with C++". After building, run `target\release\solstice.exe install`.

```
npm install
npm run build                                  # loader/ -> dist/solstice.js and dist/solstice-editor.js
$env:CARGO_HOME = "$env:USERPROFILE\.cargo"   # only if the default CARGO_HOME isn't writable
cargo test --release
cargo build --release                          # target\release\solstice.exe + solstice-watch.exe
node loader/hook.test.mjs <xpui-snapshot.js from xpui.spa> dist/solstice.js
npm test                                       # loader and plugin tests; no Spotify needed
python tools/catalogue.py                      # after changing a plugin's first comment: updates the table above
```

Releases: push a tag like `v0.8.1`. GitHub builds it, tests `install.ps1` on a clean Windows (`tools/test-install.ps1`) and publishes only if that passes. See `.github/workflows/release.yml`.
