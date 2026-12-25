# Solstice page: design

A tool page inside Spotify: find a plugin, understand it, switch it, run it, set it up.

Reading this as: a settings and control page for one person who mods their own Spotify, in Spotify's own visual language. Dial: ENERGY 1 / RHYTHM 2 / MOTION 1.

| Decision | Reason |
|---|---|
| Spotify's font and CSS variables, with fallbacks | the user's themes (amber on warm near-black in `examples/solstice-theme.css`) apply here too |
| Accent (`--essential-bright-accent`) only for "on" and for Reload | it answers "what is running?" at a glance; tabs, selection and actions stay neutral |
| The name as plain text, no logo | nobody asked for a mark |
| The line under each group is lit for the share that is on, like the lit part of a day | the one motif; it carries a number, and the same number is written next to it |
| List left, plugin right; one column with Back below 720 px | about 80 plugins need scanning, one needs reading |
| Rows, not cards; one hairline between columns | names get compared down a column; boxes would add edges, not information |
| Covers only the space between Spotify's bars, not modal | playback stays usable while settings change |
| Reload bar at the bottom | the list doesn't move under the pointer when it appears |
| Radius: 8 px panel (Spotify's own), 4 px fields and rows, round for buttons and switches | shape says what is a container, what is typed in, what is pressed |
| Motion: only the switch knob, off with reduced motion | nothing else changes place |

Dark only, because Spotify's desktop app is. Text is at least 4.5:1 and control edges 3:1 with Spotify's colors and with the amber theme.
