# Notepad++ for Mac

A Notepad++-style text and code editor for macOS (Apple Silicon), with Claude built in.

## Folder layout

| Folder | What's in it |
| --- | --- |
| `design/` | Feature inventory (every Notepad++ feature mapped to the Mac design), app design, Claude connect design, screenshots, icon |
| `app/` | Source code (Electron + CodeMirror 6, TypeScript) |
| `app/src/main/` | Main process: window, macOS menu bar, files and encodings, Find in Files, Run, Claude backend |
| `app/src/renderer/` | Editor UI: tabs, split view, Find/Replace, panels, dialogs, macros, Claude panel |
| `app/src/shared/` | Menu/command table and search engine shared by both sides |
| `tests/` | Automated smoke tests |

## Install

Requires a Mac with Apple Silicon (M1 or later).

1. Download [**Notepad++.Mac-1.0.0-arm64.dmg**](https://github.com/eadeli/Notepad-plus-plus-for-Mac/releases/download/v1.0.0/Notepad++.Mac-1.0.0-arm64.dmg) from the [latest release](https://github.com/eadeli/Notepad-plus-plus-for-Mac/releases/latest) (a `.zip` is there too).
2. Open the DMG and drag **Notepad++ Mac** to Applications.
3. The app isn't notarized by Apple, so macOS blocks the first launch. Use any one of these:
   - Right-click (or Control-click) the app in Applications and choose **Open**, then **Open** again.
   - Or try to open it once, then go to **System Settings > Privacy & Security** and click **Open Anyway**.
   - Or run this in Terminal:
     ```sh
     xattr -dr com.apple.quarantine "/Applications/Notepad++ Mac.app"
     ```

After the first launch it opens normally.

## Build from source

Requires Node.js 20+.

```sh
cd app
npm install
npm start        # run in development
npm run dist     # build release/*.dmg and *.zip
```

Tip: Dropbox will try to sync `node_modules` (hundreds of MB). Either build in a copy outside Dropbox, or mark `app/node_modules` as ignored with
`xattr -w com.dropbox.ignored 1 app/node_modules`.

## Claude connect

Open the Claude panel with **Cmd+K**. Sign in once with either:

1. `ant auth login` in Terminal (Anthropic CLI, browser sign-in), or
2. an API key from console.anthropic.com pasted into **Settings > Claude Settings…** (stored encrypted with the macOS Keychain).

Usage is billed to that Anthropic Console account. Default model: Claude Opus 5.5 (Sonnet 5.5, Haiku 5.5 and Fable 5.2 are selectable).
Turn on **Edit** in the panel to let Claude read and edit open documents; edits are unsaved and undoable with Cmd+Z.
