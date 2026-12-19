# Notepad++ for Mac: feature inventory and app design

Dec 19, 2026 · @Ehsan

## Summary

Notepad++ for Mac (working name **Notepad++ Mac**) is a native-feeling macOS text and code editor that reproduces the Notepad++ feature set, plus a built-in Claude panel. It ships as an Apple Silicon `.app` built with Electron and the CodeMirror 6 editing engine, written in TypeScript.

- **Why Electron + CodeMirror rather than Swift:** Notepad++ is built on the Scintilla engine. CodeMirror 6 gives the same core powers (syntax highlighting for dozens of languages, code folding, multi-cursor, column/rectangular selection, regex search, bracket matching) out of the box, so v1 can cover far more of the Notepad++ menu than a from-scratch AppKit editor.
- **Mac adaptation:** Ctrl becomes Cmd, menus live in the macOS menu bar, Explorer/cmd become Finder/Terminal, and Windows-only items (Recycle Bin attribute, Win32 plugins, system tray) are replaced with Mac equivalents or left out.
- **Claude connect:** a docked AI panel that can see the current file or selection and write changes back into the editor (details in the Claude connect section).

## Feature inventory

Every Notepad++ feature area, taken from the [Notepad++ user manual](https://npp-user-manual.org/docs/user-interface), with how the Mac app implements it. Status “v1” means the feature is built into version 1.0; limits are listed under Gaps and next steps.

| Area | Notepad++ feature | Mac design | Status |
| --- | --- | --- | --- |
| File | New, Open, Open Recent, Reload from Disk, Save, Save As, Save a Copy As, Save All | File menu, Cmd+N/O/S, Shift+Cmd+S, Option+Cmd+S | v1 |
| File | Rename, Close, Close All, Close All But This / Left / Right / Unchanged / But Pinned | File menu + tab right-click menu | v1 |
| File | Move to Recycle Bin | Move to Trash | v1 |
| File | Open Containing Folder in Explorer / cmd / as Workspace | Reveal in Finder, Open in Terminal, Open as Workspace | v1 |
| File | Load Session, Save Session, restore last session, periodic backup of unsaved docs | JSON session files; unsaved tabs restored on relaunch | v1 |
| File | Print, Print Now | Cmd+P to macOS print dialog | v1 |
| File | File change detection (reload when changed outside) | File watcher with reload prompt | v1 |
| Edit | Undo, Redo, Cut, Copy, Paste, Delete, Select All, Begin/End Select | Standard Mac shortcuts | v1 |
| Edit | Copy to Clipboard: full path, filename, directory | Edit and tab menus | v1 |
| Edit | Indent / Unindent | Tab, Shift+Tab, Cmd+\] / Cmd+\[ | v1 |
| Edit | Convert Case: UPPER, lower, Proper, Sentence, iNVERT, rAnDoM | Edit > Convert Case | v1 |
| Edit | Line operations: duplicate, split, join, move up/down, remove duplicates, remove empty, insert blank above/below, reverse, randomize | Edit > Line Operations | v1 |
| Edit | Sort lines: lexicographic, case-insensitive, integer, decimal, ascending/descending | Edit > Line Operations | v1 |
| Edit | Comment / Uncomment: toggle line, block comment, stream comment | Cmd+/ and Edit menu | v1 |
| Edit | Auto-completion: word, function, parameter hints | Completion popup from document words and language keywords | v1 |
| Edit | EOL conversion: Windows CR LF, Unix LF, Old Mac CR | Edit menu + status bar | v1 |
| Edit | Blank operations: trim trailing/leading/both, EOL to space, tab to space, space to tab | Edit > Blank Operations | v1 |
| Edit | Column mode (Alt+drag) and Column Editor (insert text or number sequence) | Option+drag rectangular selection; Column Editor dialog | v1 |
| Edit | Multi-editing (Ctrl+click carets) | Cmd+click adds carets | v1 |
| Edit | Clipboard History panel, Character Panel (ASCII table) | Side panels | v1 |
| Edit | Insert date/time, Set Read-Only | Edit menu | v1 |
| Search | Find, Replace, Find Next/Previous, Select and Find Next, Incremental search | Find/Replace dialog, Cmd+F, Cmd+G, Shift+Cmd+G | v1 |
| Search | Search modes: Normal, Extended (\\n \\t), Regular expression; match case, whole word, wrap, in selection | Options in the Find dialog | v1 |
| Search | Find All in current / all open documents, Count, Replace All in all open documents | Results in the Search Results panel | v1 |
| Search | Find in Files (folder, filters, subfolders, hidden) and Replace in Files | Find in Files tab of the dialog | v1 |
| Search | Mark: 5 highlight styles, Mark All, Clear, Jump to next/previous mark, bookmark line | Search > Mark menu | v1 |
| Search | Bookmarks: toggle, next, previous, clear, cut/copy/remove bookmarked lines, remove unmarked, inverse | Gutter markers, Cmd+F2 / F2 | v1 |
| Search | Go To line/offset, Go to Matching Brace, Select All Between Braces | Cmd+L, Cmd+B | v1 |
| Search | Find characters in range (non-ASCII, ASCII, custom) | Search menu, results in panel | v1 |
| Search | Smart highlighting (other occurrences of selected word) | Always on, toggle in Preferences | v1 |
| View | Always on Top, Full Screen, Distraction Free mode | View menu, macOS full screen | v1 |
| View | Show Symbol: spaces/tabs, EOL, all characters, indent guides, wrap symbol | View > Show Symbol | v1 |
| View | Zoom in / out / restore | Cmd+= / Cmd+- / Cmd+0 | v1 |
| View | Word wrap, line numbers, current line highlight, edge column | View menu + Preferences | v1 |
| View | Split view: move/clone to other view, focus other view, sync vertical/horizontal scrolling | Two editor panes side by side | v1 |
| View | Fold all, unfold all, fold/unfold current, fold level 1-8, hide lines | View menu + gutter fold markers | v1 |
| View | Summary (characters, words, lines, bytes) | View > Summary dialog | v1 |
| View | Document Map | Minimap beside the editor | v1 |
| View | Document List, Function List, Folder as Workspace | Side panels | v1 |
| View | Monitoring (tail -f) | Auto-reload and scroll to end | v1 |
| View | Text direction RTL/LTR | View menu | v1 |
| View | Project panels 1-3 | Covered by Folder as Workspace | Later |
| Encoding | ANSI, UTF-8, UTF-8 BOM, UTF-16 BE/LE BOM, convert between them, character sets (Windows-125x, ISO-8859, Shift-JIS, GBK, Big5, KOI8-R...) | Encoding menu + status bar; iconv-lite | v1 |
| Language | Syntax highlighting for 80+ languages, auto-detected by extension | Language menu + status bar; CodeMirror language data | v1 |
| Language | User Defined Language (keywords, comments, operators, folding) | UDL editor dialog, saved as JSON | v1 (keywords, comments, numbers, strings) |
| Settings | Preferences (General, Editing, New Document, Tab settings, Auto-completion, Backup, Search...) | Settings > Preferences window | v1 |
| Settings | Style Configurator (themes, fonts, colors) | Themes: Default, Dark (Obsidian-style), Monokai-style, Solarized Light/Dark; font and size | v1 |
| Settings | Shortcut Mapper | Shortcut list with search; custom remap | v1 (view and remap) |
| Settings | Import plugins/themes, Edit Popup ContextMenu | Not applicable on Mac | Not applicable |
| Tools | MD5, SHA-1, SHA-256, SHA-512: generate, from files, from selection to clipboard | Tools menu + Hash dialog | v1 |
| Macro | Start/Stop Recording, Playback, Run Multiple Times, Save Recorded Macro, saved macro list | Macro menu, Ctrl+Shift+R / Ctrl+Shift+P | v1 |
| Run | Run external command with variables, saved commands, launch in browser | Run dialog, output in a panel; Open in Safari/Chrome/default browser | v1 |
| Plugins | Plugins Admin, third-party Win32 DLL plugins | Win32 plugins cannot run on Mac; the most-used plugins are built in instead | Not applicable |
| Plugins | Popular plugins built in: Compare, JSON Viewer/format, XML Tools pretty-print, MIME tools (Base64, URL encode) | Plugins menu | v1 |
| Window | Window list, Sort tabs by name/path/type/size/modified | Window menu + Windows dialog | v1 |
| Window | Multi-instance, Move/Open in New Instance | Single instance; macOS windows | Later |
| Tab bar | Close button, double-click to close, middle-click close, double-click empty space for new, drag to reorder, pin, tab colors 1-5, read-only and unsaved icons, Ctrl+Tab switcher | Tab bar per pane | v1 |
| Status bar | Language, length and lines, Ln/Col/Pos/Sel, EOL format, encoding, INS/OVR | Bottom status bar, every field clickable | v1 |
| ? (Help) | Command line arguments, About, Debug info, online manual links | Help menu; `open -a` and Finder Open With | v1 |
| System tray | Minimize to tray | Dock icon behavior instead | Not applicable |
| New | Claude connect | Claude panel: chat, quick actions, edits applied to the editor | v1 |

## App design

The window keeps the Notepad++ layout so Windows users feel at home, while menus and shortcuts follow Mac conventions.

**Window layout, top to bottom**

1. macOS menu bar: File, Edit, Search, View, Encoding, Language, Settings, Tools, Macro, Run, Plugins, Window, Claude, Help.
2. Toolbar: the Notepad++ button set (New, Open, Save, Save All, Close, Print, Cut/Copy/Paste, Undo/Redo, Find/Replace, Zoom, Sync scrolling, Wrap, Show All Characters, Indent Guide, Document Map, Function List, Folder as Workspace, Monitoring, Macro record/stop/play, Claude).
3. Main area: left side panel (Folder as Workspace, Document List, Function List, Clipboard History, Character Panel), one or two editor panes each with its own tab bar, Document Map on the right of each pane, Claude panel docked at the far right.
4. Bottom panel (toggles): Search Results, Run output.
5. Status bar: Language · length/lines · Ln/Col/Pos/Sel · EOL · Encoding · INS/OVR.

**Shortcut mapping:** Notepad++ shortcuts keep their letter and swap Ctrl for Cmd. Examples:

| Action | Notepad++ (Windows) | Mac |
| --- | --- | --- |
| Find / Replace | Ctrl+F / Ctrl+H | Cmd+F / Option+Cmd+F |
| Find in Files | Ctrl+Shift+F | Shift+Cmd+F |
| Find next / previous | F3 / Shift+F3 | Cmd+G / Shift+Cmd+G (F3 also works) |
| Go to line | Ctrl+G | Cmd+L |
| Duplicate line | Ctrl+D | Cmd+D |
| Delete line | Ctrl+L | Shift+Cmd+K |
| Move line up / down | Ctrl+Shift+Up/Down | Option+Up/Down |
| Toggle comment | Ctrl+Q | Cmd+/ |
| Toggle bookmark / next | Ctrl+F2 / F2 | Cmd+F2 / F2 |
| Upper / lower case | Ctrl+Shift+U / Ctrl+U | Shift+Cmd+U / Cmd+U |
| Column mode select | Alt+drag | Option+drag |
| Add caret | Ctrl+click | Cmd+click |
| Macro record / play | Ctrl+Shift+R / Ctrl+Shift+P | Ctrl+Shift+R / Ctrl+Shift+P |
| Switch tabs | Ctrl+Tab | Ctrl+Tab |
| Zoom | Ctrl+wheel, Ctrl+Num+/- | Cmd+= / Cmd+- / Cmd+0 |
| Ask Claude | (none) | Cmd+K opens the Claude panel |

**Look and feel:** the default theme matches Notepad++’s light default (white background, Courier-style font replaced by SF Mono / Menlo). A dark theme modeled on the classic Obsidian scheme, plus Monokai-style and Solarized themes, are in the Style Configurator.

## Claude connect

Claude lives in a docked panel on the right (Cmd+K, or the Claude menu) and works directly on the open documents.

- **Chat with context:** each message can carry the current selection, the whole current file, or all open files. Replies stream in with formatted code.
- **Quick actions** on the selection or file: Explain, Fix bugs, Refactor, Add comments, Write tests, Translate to another language, Summarize, plus a custom prompt.
- **Apply results:** every code block in a reply has Replace selection, Insert at cursor, Open in new tab, and Compare with current file (opens the built-in Compare view).
- **Edit mode:** when switched on, Claude can use editor tools: list open documents, read a document, replace text in a document, and create a new tab. Changes land in the editor as normal unsaved edits, so Cmd+Z undoes them and nothing is written to disk until you save.
- **Model and effort:** Claude Opus 5.5 by default, with Sonnet 5.5 and Haiku 5.5 selectable, and an effort setting (low to max). If a request is declined, the API retries it on a fallback model automatically.
- **Sign-in:** paste an Anthropic API key in Settings > Claude (stored encrypted with the macOS Keychain through Electron safeStorage), or leave it blank to use an `ant auth login` profile or the `ANTHROPIC_API_KEY` variable. Usage is billed to that Anthropic Console account.
- **Privacy:** nothing is sent until you press Send or run an action, and the panel shows exactly which files go with each message.

## Architecture and build

The app is an Electron 45 shell with three bundles built by esbuild from TypeScript. All source lives in `Notepad-pp/app/src`.

| Part | Files | Responsibility |
| --- | --- | --- |
| Menu definition | `shared/commands.ts` | One table of every menu item, shortcut and command id; drives the macOS menu bar and the Shortcut Mapper |
| Main process | `main/main.ts`, `main/files.ts` | Window, menu bar, file I/O with encoding detection (iconv-lite, chardet), file watching, Find in Files, hashing, Run commands, print, settings and session storage |
| Claude backend | `main/claude.ts` | Anthropic SDK streaming, editor-tool loop, refusal fallback, encrypted API key |
| Editor core | `renderer/app.ts`, `renderer/extensions.ts` | Documents, two panes with tabs, CodeMirror 6 setup, marks, bookmarks, EOL symbols, overwrite mode, sessions, every Edit/View/Encoding command |
| Search | `renderer/find.ts`, `shared/search.ts` | Find/Replace/Find in Files/Mark dialog, incremental search, Normal/Extended/Regex modes |
| Panels and dialogs | `renderer/panels.ts`, `renderer/dialogs.ts`, `renderer/toolbar.ts` | Side panels, Search Results, Run output, Markdown preview, Preferences, UDL, Shortcut Mapper, Column Editor, Compare, hash tools |
| Macros | `renderer/macro.ts` | Records keystrokes, typed text and commands; playback, run N times or to end of file |
| Claude panel | `renderer/claudePanel.ts` | Chat UI, quick actions, apply buttons, editor tools Claude can call |

**Build on the Mac:**

```
cd "Notepad-pp/app"
npm install
npm start          # run in development
npm run dist       # builds release/Notepad++ Mac-1.0.0-arm64.dmg and .zip
```

**Tested:** every one of the 231 menu commands ran in an automated headless pass with no errors.

## Gaps and next steps

Version 1.0 covers the Notepad++ menus end to end; these parts are simplified or left for later.

- **Simplified:** User Defined Language covers keywords (4 groups), comments, strings, numbers and operators, but not UDL folding keywords or delimiter styles. Auto-completion offers words and language keywords, without function parameter hints. Print outputs plain monospaced text with line numbers, without syntax colors. Files with mixed line endings are normalized to the most common ending.
- **Not built:** Project panels 1-3 (use Folder as Workspace), multi-instance windows, the wrap symbol, Paste Special binary copy, and Plugins Admin (Windows DLL plugins can’t load on macOS).
- **Distribution:** the app is not signed with an Apple Developer ID, so the first launch needs right-click > Open. Signing and notarizing needs a paid Apple Developer account.
- **Possible next steps:** expose the editor as an MCP server, so external AI clients can drive the editor from outside the app; add inline Claude suggestions as you type; signed and notarized builds with auto-update.
