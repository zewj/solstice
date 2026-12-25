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
| Themes: Custom CSS first in the list, then the files, one editor on the right | the same list and detail as Plugins, so nothing new to learn |
| The editor saves by itself; the state is one word beside it | no Save button to forget; "Not saved" always comes with the reason or a choice |
| A conflict shows two buttons above the text, no default | either choice loses someone's edit, so the user makes it |
| Code colors are Spotify's own blue, red and orange mixed with the text color | they follow the theme and stay readable on light and dark |
| Unreadable theme colors: the page uses its own | it is where broken CSS gets fixed |
| Reload bar at the bottom | the list doesn't move under the pointer when it appears |
| Radius: 8 px panel (Spotify's own), 4 px fields and rows, round for buttons and switches | shape says what is a container, what is typed in, what is pressed |
| Motion: only the switch knob, off with reduced motion | nothing else changes place |

Dark by default, because Spotify's desktop app is; with a light theme the parts the browser draws turn light too. Text is at least 4.5:1 and control edges 3:1 with Spotify's colors and with the amber theme.
