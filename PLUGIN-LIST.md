# The 100-plugin list: what's built

✅ built (file in `plugins/`) · 🟡 built with a limit · 🔧 in progress · ❌ not built, and why

## Playback & queue
1. ✅ Smart Shuffle Fix: `smart-shuffle.js`
2. ✅ Queue Saver: `queue-saver.js`
3. ✅ Queue Deduplicator: `queue-dedup.js`
4. ✅ Crossfade per Playlist: `playback-rules.js`
5. 🟡 Skip Intros/Outros: `skip-intros.js` (your own timestamps; silence detection needs the audio, which plugins never get)
6. ✅ Auto-Skip Filter: `auto-skip-filter.js`
7. ✅ Sleep Timer+: `sleep-timer-plus.js`
8. ✅ Loop Section: `loop-section.js`
9. 🟡 Playback Speed / Pitch: `playback-speed.js` (Spotify allows speed on podcasts and audiobooks only; no pitch control)
10. ✅ Gapless Enforcer: `playback-rules.js`
11. ✅ Queue Shuffle-in-Place: `queue-shuffle-in-place.js`
12. ❌ Play Next by Mood: needs energy/valence, which Spotify no longer provides
13. ✅ Resume Position: `resume-position.js`
14. ✅ Volume Normalizer per Track: `volume-per-track.js`
15. ✅ Instant Replay Hotkey: `instant-replay.js` (from the palette; the global hotkeys of item 81 cover only play, pause, next and previous)

## Library & playlists
16. 🟡 Playlist Sorter: `playlist-sorter.js` (release date, date added, title, artist, duration; BPM, key and energy aren't provided)
17. ✅ Playlist Merger: `playlist-merger.js`
18. 🟡 Playlist Splitter: `playlist-splitter.js` (by decade or artist; genre and mood aren't provided per track)
19. ✅ Duplicate Finder: `duplicate-finder.js`
20. ✅ Dead Track Detector: `dead-track-detector.js`
21. 🟡 Playlist Folders+: `folders-plus.js` (rule-based moves; Spotify doesn't store folder colors or icons)
22. ✅ Playlist Backup/Export: `playlist-backup.js`
23. ✅ Playlist Version History: `playlist-history.js`
24. ✅ Liked Songs Filter: `liked-filter.js`
25. ✅ Auto-Archive: `auto-archive.js`
26. ✅ Smart Playlists: `smart-playlists.js`
27. ✅ Bulk Actions: `bulk-actions.js`
28. ✅ Playlist Cover Generator: `cover-generator.js`
29. ✅ Tag System: `tag-system.js`
30. ✅ Random Album Picker: `random-album.js`

## Lyrics
31. ✅ Synced Lyrics Everywhere: `lyrics.js` (LRCLIB)
32. ❌ Lyrics Translation: needs a translation service and key
33. 🟡 Romanization: `romanize.js` (Japanese kana and Korean; Chinese needs a dictionary)
34. 🟡 Karaoke Mode: `karaoke.js` (line by line; LRCLIB has no word timing)
35. ✅ Lyrics Search: `lyrics-search.js`
36. ✅ Lyrics Editor/Sync Tool: `lyrics-sync-tool.js`
37. ✅ Floating Lyrics Window: `floating-lyrics.js` (Picture-in-Picture window, the way Spotify's own mini player works; opens from the palette, needs the Lyrics plugin)

## Visuals & UI
38. ✅ Theme Engine: built in: Custom CSS and theme files on the Solstice page
39. ✅ Dynamic Accent Color: `dynamic-accent.js`
40. ✅ Fullscreen Now Playing: `fullscreen-now-playing.js`
41. ❌ Visualizer: needs the audio
42. ✅ Canvas Toggle: `canvas-toggle.js`
43. ✅ Compact Mode: `compact-mode.js`
44. ✅ Mini Player: Spotify has one built in (Picture-in-Picture); nothing to add
45. ✅ Custom Fonts: `custom-fonts.js`
46. ✅ Hide UI Elements: `hide-ui.js`
47. ✅ Sidebar Customizer: `sidebar-customizer.js`
48. ✅ Animated Backgrounds: `animated-background.js`
49. ✅ Album Art Zoom: `album-art-zoom.js`
50. ✅ Seasonal Themes: `seasonal-themes.js`

## Stats & insights
51. ✅ Listening Stats Dashboard: `stats-dashboard.js` (genres aren't provided)
52. ✅ Year-Round Wrapped: `wrapped.js`
53. ✅ Play Count Display: `play-counts.js`
54. ❌ Track Audio Info: BPM, key, energy and danceability aren't provided anymore
55. ✅ Listening Heatmap: `heatmap.js`
56. ❌ Genre Map: Spotify's client doesn't expose artist genres
57. ✅ Discovery Score: `discovery-score.js`
58. ✅ Artist Deep Stats: `artist-deep-stats.js`
59. ✅ Streak Tracker: `streaks.js`
60. ✅ Local Scrobbler: `history.js`

## Discovery
61. ✅ Similar Songs Button: `similar-songs.js`
62. ✅ Hidden Gems: `hidden-gems.js`
63. ✅ New Release Tracker: `new-release-tracker.js`
64. ✅ Label Explorer: `label-explorer.js`
65. ✅ Credits Browser: `credits-browser.js`
66. ✅ Sample Finder: `sample-finder.js` (opens WhoSampled search in your default browser)
67. ✅ Decade/Era Radio: `decade-radio.js`
68. ✅ Never Played Filter: `never-played.js`
69. ✅ Daily Random Album: `random-album.js`
70. ✅ Artist Connections Graph: `artist-graph.js`

## Social & integrations
71. ❌ Discord Rich Presence+: talks to the Discord app; left out on purpose
72. ❌ Last.fm Scrobbler: needs a Last.fm API key
73. ❌ Listen Along: needs a server both listeners connect to
74. ✅ Share Card Generator: `share-card.js`
75. ❌ Friend Activity+: not found in what the client exposes
76. ✅ Song Link Converter: `song-link.js`
77. ✅ OBS/Stream Overlay: local bridge in `solstice-watch.exe` (`nowplaying.txt` and `nowplaying.json` in `%LOCALAPPDATA%\solstice`)
78. ✅ Webhooks: `webhooks.js`
79. 🟡 Home Assistant Integration: `home-assistant.js` (https address; plain http only for localhost)
80. ❌ Twitch Song Requests: needs a Twitch app and key

## Productivity & control
81. ✅ Global Hotkeys: local bridge in `solstice-watch.exe` (`%APPDATA%\solstice\hotkeys.txt`)
82. ✅ Command Palette: built into Solstice (Alt+Shift+K)
83. ✅ Vim Keybinds: `vim-keys.js`
84. ✅ Focus Mode: `focus-mode.js`
85. ✅ Alarm Clock: `alarm-clock.js`
86. ✅ CLI/API Bridge: `solstice play|pause|toggle|next|prev|now`
87. ❌ Media Key Fixes: Windows already routes media keys to Spotify; nothing to fix on this machine
88. ❌ Tray Controls: Spotify has its own tray icon; would need a separate tray app

## Audio
89. 🟡 Parametric EQ: `eq-presets.js` (Spotify's 6-band EQ with presets per device; no custom bands)
90. 🟡 Per-Device Profiles: `eq-presets.js` (EQ per device; volume isn't per device)
91. ❌ Loudness Meter: needs the audio
92. 🟡 Mono/Balance Control: `mono-audio.js` (mono only; balance needs the audio)
93. ✅ Bass Boost/Spatial Presets: `eq-presets.js`

## Developer & meta
94. ❌ Plugin Marketplace: needs a hosted catalogue
95. ❌ Settings Sync: needs a server or cloud storage
96. ✅ DevTools Toggle: `devtools.js`
97. ✅ Plugin Crash Guard: `0-crash-guard.js`
98. ✅ Update Checker: `update-checker.js`
99. ✅ Snippet Runner: `snippet-runner.js`
100. ✅ Profile Switcher: `profile-switcher.js`

## Added later
101. ✅ Keep Playing in Calls: `keep-playing.js` (undoes Discord's pause; needs the background watcher)
102. ✅ Ad Blocker: `adblock.js`
