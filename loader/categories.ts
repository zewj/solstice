// Which group each shipped plugin sits in on the Solstice page. categories.test.mjs fails when a file in plugins/ is missing here.
// The groups follow PLUGIN-LIST.md. Files not listed (the user's own) go under "Your files".
export const YOUR_FILES = "Your files";

export const CATEGORIES: [group: string, files: string[]][] = [
  ["Playback & queue", [
    "smart-shuffle", "queue-saver", "queue-dedup", "playback-rules", "skip-intros", "auto-skip-filter", "sleep-timer-plus",
    "loop-section", "playback-speed", "queue-shuffle-in-place", "resume-position", "volume-per-track", "instant-replay", "skip-list", "keep-playing", "adblock",
  ]],
  ["Library & playlists", [
    "playlist-sorter", "playlist-merger", "playlist-splitter", "duplicate-finder", "dead-track-detector", "folders-plus",
    "playlist-backup", "playlist-history", "liked-filter", "auto-archive", "smart-playlists", "bulk-actions", "cover-generator",
    "tag-system", "random-album",
  ]],
  ["Lyrics", ["lyrics", "romanize", "karaoke", "lyrics-search", "lyrics-sync-tool", "floating-lyrics"]],
  ["Visuals & UI", [
    "dynamic-accent", "fullscreen-now-playing", "canvas-toggle", "compact-mode", "custom-fonts", "hide-ui",
    "sidebar-customizer", "animated-background", "album-art-zoom", "seasonal-themes",
  ]],
  ["Stats & insights", [
    "stats-dashboard", "wrapped", "play-counts", "heatmap", "discovery-score", "artist-deep-stats", "streaks", "history", "stats",
  ]],
  ["Discovery", [
    "similar-songs", "hidden-gems", "new-release-tracker", "label-explorer", "credits-browser", "sample-finder", "decade-radio",
    "never-played", "artist-graph",
  ]],
  ["Social & integrations", ["share-card", "song-link", "webhooks", "home-assistant"]],
  ["Productivity & control", ["vim-keys", "focus-mode", "alarm-clock"]],
  ["Audio", ["eq-presets", "mono-audio"]],
  ["Developer & meta", ["devtools", "0-crash-guard", "update-checker", "snippet-runner", "profile-switcher"]],
];

const byFile = new Map(CATEGORIES.flatMap(([group, files]) => files.map((f) => [`${f}.js`, group] as const)));

export const categoryOf = (file: string): string => byFile.get(file) ?? YOUR_FILES;

/** Their actions draw on Spotify's own page (tick boxes on track rows), so the Solstice page has to get out of the way. */
export const WORKS_ON_SPOTIFY_PAGE = new Set(["bulk-actions.js"]);
