# Installing rplan and checking a download

[All of the guide](README.md)

## Download

The complete [web version](https://rplan.daniui.dev/app/) is free and needs no installing.

Ready-made installers for Windows, macOS and Linux will be sold for a single payment. They aren't on sale yet; until then, [build the desktop app yourself](../../README.md#build-it), which is free, also for work. The rest of this page is for people who already have a copy.

The app window uses what the system has: WebView2 on Windows (it comes with Windows; without it rplan says so and opens in a browser), WebKit on macOS, and an app window of Chrome, Chromium or Edge on Linux.

**Windows may warn you.** The Windows files aren't signed, because a certificate costs money every year. SmartScreen therefore says it doesn't know the publisher, and Smart App Control, if it is on, may refuse to run them. The warning only means the file is unknown, not that it was checked and found good or bad. Check that your download is the original file (below), and then decide. If you'd rather not run an unsigned program, or Windows doesn't let you, [build it yourself](../../README.md#build-it). Leave your computer's protections on.

**Checking a download.** Next to each file there is another one ending in `.sha256` with its fingerprint. Both must show the same letters and numbers:

```
Get-FileHash rplan-windows-x64-setup.exe      # Windows, in PowerShell (capital letters don't matter)
shasum -a 256 -c rplan-*-macos.dmg.sha256     # macOS
sha256sum -c rplan-linux-x64.deb.sha256       # Linux
```

This proves the file arrived whole and is the one that was published. It doesn't prove who made it: that is what a signature is for.

## Install a copy you have

`rplan.exe` from the zip, or a program you built, can put itself where programs go:

```
rplan install       # your programs menu, and .plan files open with a double-click
rplan uninstall     # takes away exactly that
```

It is only for your user and needs no administrator rights. The start screen offers it too, until you say no. If another program already opens `.plan` files, it keeps doing so and rplan is added to "Open with". Uninstalling never touches your projects; your settings stay in `%LOCALAPPDATA%\rplan` (Linux: `~/.local/share/rplan`), a folder you can delete.

On Linux it uses `~/.local/bin` and `~/.local/share`. On a Mac there is nothing to run: the app already does all this.

## On a Mac

The app is signed only by its builder (it isn't notarized by Apple), so macOS stops a downloaded copy the first time. Right-click rplan and choose **Open**, or go to **System Settings ▸ Privacy & Security ▸ Open Anyway**. A copy you built yourself opens directly.

From the Dock or Launchpad it reopens your last project; the first time, you get the start screen. For the command line, `sudo ln -sf /Applications/rplan.app/Contents/MacOS/rplan /usr/local/bin/rplan`.
