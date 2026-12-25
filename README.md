# Solstice

Solstice adds plugins, themes and your own CSS to the Spotify app on Windows. If you know Vencord for Discord, it's the same idea for Spotify.

- Change how Spotify looks, and watch it change while you type
- Turn on the plugins you want: lyrics, listening stats, sleep timer, smart playlists and more
- Keep your music playing when Discord pauses it during a call
- Free, and you don't need an API key

> **Good to know:** this is an unofficial fan project, not made by Spotify. Changing the app is against Spotify's terms, so use it at your own risk. You can [remove it](#remove-solstice) at any time.

## What you need

- Windows 10 or 11
- The Spotify app from [spotify.com/download](https://www.spotify.com/download/windows/). The Microsoft Store version **doesn't work**. If you have that one, uninstall it and get the one from the website. Open Spotify and log in once before you start.

## Install

### Step 1: Open PowerShell

Press the **Windows key**, type `powershell`, and press **Enter**. A window opens where you can type.

### Step 2: Paste this and press Enter

```
irm https://github.com/zewj/solstice/releases/latest/download/install.ps1 | iex
```

To paste, press **Ctrl+V** or right-click in the window. It downloads Solstice, adds all the plugins and puts it into Spotify. Wait until it says **Done!**

### Step 3: Restart Spotify completely

Closing the window isn't enough, because Spotify keeps running in the background.

1. Look at the bottom right of your screen, next to the clock. Click the small **^** arrow if you don't see the Spotify icon.
2. Right-click the **Spotify icon** and click **Quit**.
3. Open Spotify again.

**It worked if** there's a puzzle piece button next to Home at the top. Click it, or press **Alt+Shift+O**, to open Solstice.

## Use it

### Turn plugins on and off

1. Click the **puzzle piece** and open **Plugins**.
2. Flip the switch next to a plugin.
3. Press **Alt+Shift+F5** to reload Spotify.

Click a plugin's name to see what it does, its buttons and its settings. Some plugins that change how Spotify looks start switched off in their own settings.

A few to try first:

| Plugin | What it does |
|---|---|
| Ad blocker | blocks audio, video and banner ads, and hides the empty boxes they leave |
| Keep playing | starts the music again when Discord pauses it during a call or screen share |
| Karaoke | big fullscreen lyrics that follow the song |
| Wrapped | a recap of what you played, any time of the year |
| Smart playlists | builds playlists from your Liked Songs using rules you choose |
| Alarm clock | wakes you up with a playlist (Spotify has to be open) |

[See all the plugins](DOCS.md#plugins-in-plugins)

### Do something with a plugin

Press **Alt+Shift+K**, type what you want (for example `alarm`), and press **Enter**.

### Write your own CSS

1. Click the **puzzle piece** and open **Themes**.
2. Click **Custom CSS** and type. Spotify changes while you type, and it saves by itself.

Did your CSS break Spotify? Press **Alt+Shift+K**, type `custom css`, and choose **Custom CSS: turn off**.

### Add a theme

1. Click the **puzzle piece** and open **Themes**.
2. Click **Open themes folder**.
3. Put a `.css` file in that folder. The name can only have letters, numbers, dots, `-` and `_`, so no spaces.

It shows up in Spotify by itself. To make one from scratch, click **New theme** instead.

### Add someone else's plugin

1. Click the **puzzle piece**, open **Plugins**, and click **Open plugins folder**.
2. Put the `.js` file in that folder and wait about 10 seconds.
3. Quit Spotify from the icon next to the clock and open it again.

Only add plugins you trust. A plugin can do anything in your Spotify that you can.

## Something's wrong

**There's no puzzle piece in Spotify.**
Quit Spotify from the icon next to the clock (Step 3), not with the X. If it's still missing, paste this into PowerShell to check:

```
& "$env:LOCALAPPDATA\solstice\bin\solstice.exe" status
```

**It says it can't find Spotify.**
You probably have the Microsoft Store version. Uninstall it, get Spotify from [spotify.com/download](https://www.spotify.com/download/windows/), open it once, and do Step 2 again.

**It says `irm` is not recognized.**
You opened Command Prompt instead of PowerShell. Go back to Step 1.

**My antivirus complains.**
Solstice changes Spotify's files and isn't signed by a known company, so an antivirus may be suspicious of it. All the code is on this page, and GitHub builds the download from it. If you're not comfortable with that, don't install it.

**Solstice disappeared after a Spotify update.**
Normally it comes back by itself: quit Spotify and open it again. If it doesn't, open **Windows Settings > Apps > Startup**, make sure **Solstice** is on, and restart your PC.

**A plugin broke Spotify.**
Switch it off on the Solstice page and press **Alt+Shift+F5**. If you can't open that page, press **Windows key + R**, paste `%APPDATA%\solstice\extensions`, press Enter, and delete that plugin's file. Wait 10 seconds, then quit and reopen Spotify.

**Still stuck?**
[Open an issue](https://github.com/zewj/solstice/issues). Say what you did, what happened, and paste any error you got.

## Update Solstice

Do the install again: paste the same line into PowerShell, then restart Spotify. Your settings, themes and own plugins stay. If you edited one of the included plugins, your version is saved in `%APPDATA%\solstice\old-plugins`.

## Remove Solstice

Quit Spotify first (Step 3), then paste this into PowerShell:

```
& "$env:LOCALAPPDATA\solstice\bin\solstice.exe" uninstall
```

Open Spotify again and it's back to normal. Your themes and plugins stay in `%APPDATA%\solstice`, and you can delete that folder if you don't want them.

## Make your own plugins

The [reference](DOCS.md) covers writing plugins, every command, global hotkeys, showing the current song in OBS, and how Solstice works, and building it yourself.

## License

[MIT](LICENSE)
