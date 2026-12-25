# Solstice local bridge: report

## What was built

`solstice-watch.exe` now also runs a bridge on 127.0.0.1 (`src/bridge.rs`, std `TcpListener` with a minimal HTTP/1.1 reader). The only new dependency is `windows-sys` 0.61.

- **Global hotkeys (81):** `RegisterHotKey` on a thread with its own message loop. Bindings live in `%APPDATA%\solstice\hotkeys.txt`, which is created with defaults on first run and re-read within 10 s of a change. The defaults are Ctrl+Alt+Space (toggle), Ctrl+Alt+Right (next) and Ctrl+Alt+Left (prev): no Ctrl+Alt+letter (that is AltGr on many layouts), no media keys, no Win+ keys. A binding another app already holds is logged to `watch.log` and skipped.
- **CLI (86):** `solstice play|pause|toggle|next|prev|now`. When Spotify isn't connected the command fails with "Spotify isn't running with Solstice"; when the watcher isn't running it says to run `solstice install`.
- **OBS overlay (77):** the page posts now-playing whenever Spotify's player `update` event fires (polling is the fallback) and before every long poll. The bridge writes `%LOCALAPPDATA%\solstice\nowplaying.txt` (`Artist - Title`) and `nowplaying.json` (title, artist, album, cover as `https://i.scdn.co/image/…`, uri, playing). Each file is written to a temp file and renamed, so OBS never reads half a file. Once no page has polled for 35 s, both are emptied until Spotify is back.
- **Page side:** if the patched `solstice.js` contains `window.solsticeBridge={port,token}`, the page long-polls `GET /events` (held up to 25 s) and runs each command through `solstice.player`. After an error it waits 5 s and retries.

## Security

- Bound to 127.0.0.1 only.
- Every request needs `X-Solstice-Token`, a 32-byte hex token from `BCryptGenRandom`, compared in constant time.
- The Origin must be absent (CLI) or exactly `https://xpui.app.spotify.com`; `Origin: null` is rejected. The Host must be `127.0.0.1:port` or `localhost:port`, which blocks DNS rebinding.
- CORS preflight is answered only for Spotify's origin and has no side effects. There is no wildcard, and Spotify's origin is echoed only to Spotify's page.
- Only the 5 fixed verbs exist and no request can run a program. `POST /open` shows one of two fixed folders in Explorer.
- Limits: 8 KiB of headers, 16 KiB of body (1 MiB for `/themes`), no chunked encoding, duplicate security headers rejected, 5 s read timeout, at most 16 connections, at most 16 queued commands. Commands expire after 5 s, and are refused when no page has polled in 35 s, so presses made while Spotify is closed don't fire later.
- Port and token are kept in `%LOCALAPPDATA%\solstice\bridge.json` and reused across watcher restarts, so there is no re-patch churn. The CLI's `apply` and the watcher share one atomic load-or-create (a hard link, which never overwrites), so `install` can't race itself. If the stored port is taken, the watcher picks a new one, rewrites `bridge.json` and logs it. Its 10 s check then sees that the bridge line in the spa differs and re-patches, after which Spotify needs one restart.

## Theme editor routes

All need the same token, Origin and Host as the other routes. Bodies are JSON.

| Route | Answer |
|---|---|
| `GET /themes` | 200 `{"themes":[{"name","css","modified","folder"}]}`, sorted by name; `folder` is `themes` or `extensions` |
| `POST /themes` `{"name","css","modified"}` | 200 `{"modified"}`; 409 `{"error"}` when creating (`modified` null) a file that exists, or when it changed or went away since; 400 `{"error"}` for a bad name or bad JSON; 500 `{"error"}` when the disk refuses; 413 over 1 MiB |
| `POST /open` `{"folder":"themes"\|"plugins"}` | 204, or 400 for any other value |
| `GET /events` | the array can now also hold `themes-changed`, always last and at most once |

- **Folders:** `%APPDATA%\solstice\themes` for *.css and `%APPDATA%\solstice\extensions` for plugins. *.css in `extensions` still works; on the same name (ignoring case) `themes` wins. `install` and the watcher create both.
- **Names:** letters, digits, `.`, `_` and `-`, ending in `.css`, at most 100 characters, no Windows device names. A request never carries a path. Links are neither listed nor written through.
- **Saving:** a temp file in the same folder, flushed, then renamed. Creating never replaces a file. `modified` is in microseconds since 1970. An edit by another program in the instant between the check and the rename would be lost.
- **Re-patching:** while Spotify runs, *.css changes are only written into the spa after 30 s without another one (noticed by the 10 s poll). Script changes and Spotify updates don't wait. Theme edits never cause the restart notice.
- **413:** refused before the Origin is known, so it has no CORS headers and the page only sees a failed request. The page should check the size itself.
- **Not checked live:** Explorer opening from the watcher, and the page side.

## Call route

`GET /call` (same token, Origin and Host) answers `{"discord":true}` while Discord's desktop app records the microphone, or 500 when Windows' audio service doesn't answer. `keep-playing.js` asks only when the music pauses; nothing is polled.

- It reads the recording sessions of every active microphone through Core Audio (`src/win.rs`) and compares their process ids with `Discord.exe`, `DiscordPTB.exe`, `DiscordCanary.exe` and `DiscordDevelopment.exe`. No admin rights, and Discord isn't touched.
- The registry's `CapabilityAccessManager\ConsentStore\microphone` list was tried first. On Windows 11 build 26300 it had no entry for Discord while Discord had a running recording session, so it can't be relied on.
- Discord's microphone test in its settings also counts as a call. Discord in a browser doesn't.

## Verified live

All of this ran from the non-admin session, with Spotify 1.3.13 minimized and `document.visibilityState` "hidden", and Spotify's volume muted for the playback tests:

- `solstice install` worked from this non-admin session. The installed watcher (PID 6380 at the end) runs un-elevated: this session could open it with full access, which fails for an elevated process. That was checked after the first, second and final installs.
- Spotify's page reaches the bridge: origin `https://xpui.app.spotify.com`, a preflight followed by the real request, no CSP block.
- `solstice toggle`, `next`, `prev` (twice), `pause` and `now` each worked, and so did the Ctrl+Alt+Right and Ctrl+Alt+Space hotkeys (synthesized key presses). `nowplaying.json` followed every track and play/pause change.
- A hotkey added to `hotkeys.txt` while running (Ctrl+Alt+Down) worked without a restart. After Spotify had been hidden for 5.5 minutes, past Chromium's intensive timer throttling, it took effect in about 300 ms.
- After a watcher restart (`solstice install` again) the page reconnects by itself and `solstice now` is filled again after 6 s.
- Before any page is connected, `solstice now` prints "nothing playing" and `solstice next` fails clearly.

## Not verified live, or limits

- Origin, token, host and size rejections are covered by Rust unit tests plus an end-to-end socket test (`bridge::tests`), not by a hostile browser tab.
- Hotkeys were tested with synthesized input, not a physical keyboard.
- A command sent in the instant the page reloads can be lost along with the old poll; it is harmless (press again).
- The port-taken fallback path is not exercised live.
- After the reviews, a failed `POST /nowplaying` (an HTTP error as well as a network error) is retried on the next report, so the files can't stay stale until the next track change.
- Pre-existing and not changed: `install` starts the watcher with inherited handles, so a pipe or redirect on `solstice install` (for example `| Select-Object`) waits until the watcher exits. A plain run in a terminal is fine.

## Follow-up: three new plugins, checked live

`floating-lyrics.js`, `new-release-tracker.js` and `sample-finder.js` were copied into `%APPDATA%\solstice\extensions`. The other 73 plugins were already there and identical. All three were tested on a debug-port Spotify (1.3.13) while it was paused.

- **Floating lyrics (37) ✅:** "Floating lyrics: open window" run from the palette (Alt+Shift+K, typed, Enter, sent as trusted CDP key events) opens the Picture-in-Picture window. It was 360×220, titled "Lyrics", and showed the current synced line ("I wanna follow where she goes"). In this Spotify build `documentPictureInPicture.requestWindow` also succeeded from a plain `Runtime.evaluate` with no gesture, so a real click is not strictly required. The plugin's NotAllowedError message stays as a fallback. The window was closed after the test.
- **New releases (63) ✅:** `getContentsPrimaryFilterId("artist")` returns filter `"1"`, which yields only `spotify:artist:` items (2 followed artists here), so "artist" is the right filter. `queryArtistDiscographyAll` releases carry full dates: `{isoString: "2026-11-27T00:00:00Z", precision: "DAY", year}`. The feed showed one release (Katy Perry, "Cozy Little Christmas: Unwrapped", single, Nov 27, 2026). One fix: the status said "1 releases"; it now says "1 release", and the same applies to artists and days.
- **Sample finder (66) ✅:** "Sample finder: look up this track" (run once) did not open anything inside Spotify: its DevTools target count stayed at 1 and the toast said "opening WhoSampled in your browser". Browser processes appeared right after it, and the admin session then found and closed the WhoSampled tab, which confirms the system browser received it.
- **Mishap during the test:** closing the feed dialog by script clicked the first button in it, which was the release's **Play**, not Close. Spotify played "Cozy Little Christmas" (Katy Perry) for about 10–20 seconds at the normal volume before I paused it. Spotify is paused again, but its current track is now that single instead of the Shawn Mendes track it was on.

## Reviews

- **security-guardian:** no command execution, no path from a request into a file name (`/themes` came later and takes a checked name, see above), and the token is never logged. Fixed: concurrent now-playing posts shared one temp file, so the writes are now serialized under the state lock; the command queue is capped at 16.
- **ponytail-review:** no must-fix findings. Fixed: the response Content-Type was guessed from the body (a `/now` title starting with `[` was labelled JSON), so the guess was removed. Fixed during live testing: a restarted watcher had no track until the next song, so the page now re-posts after a failed poll and before every poll (recovers in about 6 s). Accepted: a command can be lost if the page reloads at that exact moment.

## Tests

`cargo test --release`, when the bridge was built (more tests have been added since): 10 pass. 8 are new bridge tests: HTTP parsing and rejections, token/origin/host checks, hotkeys.txt parsing, form decoding, JSON escaping, the config round trip, and the server end to end. The 2 existing tests pass; one gained a check that a changed bridge line triggers a re-patch. `node loader/hook.test.mjs` against this Spotify's `xpui-snapshot.js` reports "loader ok". Clippy reports nothing in the new code. A final muted regression pass on the last build (toggle, next, prev, pause, now, cover URL) passed, and Spotify was then left running normally, paused, at the user's volume (0.44).
