import { app, BrowserWindow, Menu, MenuItemConstructorOptions, ipcMain, dialog, shell, clipboard, safeStorage, nativeTheme } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { spawn, ChildProcess } from "node:child_process";
import { MENU, MenuNode, CHARSETS } from "../shared/commands";
import { readFile, writeFile, listDir, findInFiles, FifOptions } from "./files";
import { ClaudeSession } from "./claude";

let win: BrowserWindow | null = null;
const pendingOpen: string[] = [];
let rendererReady = false;
let quitting = false;

// ---------- settings ----------
if (process.env.NPP_SELFTEST) app.setPath("userData", process.env.NPP_USERDIR || "/tmp/npp-selftest");
const userDir = app.getPath("userData");
const settingsFile = path.join(userDir, "settings.json");
const sessionFile = path.join(userDir, "session.json");
const keyFile = path.join(userDir, "claude-key.bin");

function loadJson(file: string, fallback: any) {
  try { return JSON.parse(fs.readFileSync(file, "utf-8")); } catch { return fallback; }
}
let settings: Record<string, any> = loadJson(settingsFile, {});
function saveSettings() {
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
}

function getApiKey(): string | undefined {
  try {
    if (!fs.existsSync(keyFile)) return undefined;
    const buf = fs.readFileSync(keyFile);
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString("utf-8");
  } catch { return undefined; }
}
function setApiKey(key: string) {
  fs.mkdirSync(userDir, { recursive: true });
  if (!key) { try { fs.unlinkSync(keyFile); } catch {} return; }
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(key) : Buffer.from(key, "utf-8");
  fs.writeFileSync(keyFile, data, { mode: 0o600 });
}

// ---------- menu ----------
const dynamic: Record<string, { id: string; label: string; checked?: boolean }[]> = {
  languages: [], recent: [], macros: [], runCommands: [], windows: [],
};
const menuState: Record<string, boolean> = {};

function send(channel: string, ...args: any[]) {
  win?.webContents.send(channel, ...args);
}

function buildNode(n: MenuNode): MenuItemConstructorOptions {
  if (n.type === "separator") return { type: "separator" };
  const overrides = settings.shortcuts || {};
  if (n.dynamic) {
    let sub: MenuItemConstructorOptions[];
    if (n.dynamic === "charsets") {
      sub = CHARSETS.map((g) => ({ label: g.group, submenu: g.items.map((c) => ({ label: c, click: () => send("command", `enc.set.${c}`) })) }));
    } else if (n.dynamic === "languages") {
      // Group languages A–Z like Notepad++
      const items = dynamic.languages;
      const groups = new Map<string, { id: string; label: string; checked?: boolean }[]>();
      for (const it of items) {
        if (it.id === "lang.Normal Text" || it.id.startsWith("lang.udl:")) continue;
        const k = it.label[0].toUpperCase();
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k)!.push(it);
      }
      const normal = items.find((i) => i.id === "lang.Normal Text");
      const udls = items.filter((i) => i.id.startsWith("lang.udl:"));
      sub = [
        ...(normal ? [{ label: normal.label, type: "radio" as const, checked: !!normal.checked, click: () => send("command", normal.id) }] : []),
        { type: "separator" as const },
        ...[...groups.entries()].map(([k, list]) => ({
          label: k,
          submenu: list.map((it) => ({ label: it.label, type: "radio" as const, checked: !!it.checked, click: () => send("command", it.id) })),
        })),
        { type: "separator" as const },
        { label: "User Defined Language", submenu: [
          { label: "Define your language…", click: () => send("command", "settings.udl") },
          ...(udls.length ? [{ type: "separator" as const }] : []),
          ...udls.map((it) => ({ label: it.label, type: "radio" as const, checked: !!it.checked, click: () => send("command", it.id) })),
        ] },
      ];
    } else {
      const items = dynamic[n.dynamic] || [];
      sub = items.length
        ? items.map((it) => ({ label: it.label, type: it.checked !== undefined ? "checkbox" as const : "normal" as const, checked: it.checked, click: () => send("command", it.id) }))
        : [{ label: "(empty)", enabled: false }];
      if (n.dynamic === "recent" && items.length) sub.push({ type: "separator" }, { label: "Empty Recent Files List", click: () => send("command", "file.clearRecent") });
    }
    return { label: n.label, submenu: sub };
  }
  if (n.submenu) return { label: n.label, role: n.role as any, submenu: n.submenu.map(buildNode) };
  if (n.role) return { role: n.role as any, label: n.label };
  const accel = n.id && overrides[n.id] !== undefined ? overrides[n.id] || undefined : n.accel;
  return {
    id: n.id,
    label: n.label,
    accelerator: accel,
    type: n.type === "checkbox" ? "checkbox" : n.type === "radio" ? "radio" : "normal",
    checked: n.id ? !!menuState[n.id] : false,
    click: () => send("command", n.id),
  };
}

let menuTimer: NodeJS.Timeout | null = null;
function rebuildMenu() {
  if (menuTimer) clearTimeout(menuTimer);
  menuTimer = setTimeout(() => {
    const template: MenuItemConstructorOptions[] = [
      {
        label: app.name,
        submenu: [
          { label: "About Notepad++ Mac", click: () => send("command", "help.about") },
          { type: "separator" },
          { label: "Preferences…", accelerator: "CmdOrCtrl+,", click: () => send("command", "settings.preferences") },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" }, { role: "hideOthers" }, { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      ...MENU.map(buildNode),
    ];
    // The Settings menu's Preferences duplicates the app menu's; drop its accelerator there.
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }, 30);
}

// ---------- window ----------
function createWindow() {
  const bounds = settings.windowBounds || { width: 1280, height: 820 };
  win = new BrowserWindow({
    ...bounds,
    minWidth: 600,
    minHeight: 400,
    title: "Notepad++ Mac",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e1e1e" : "#ffffff",
    titleBarStyle: "default",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, "index.html"));
  win.on("close", (e) => {
    if (!win) return;
    settings.windowBounds = win.getBounds();
    saveSettings();
    if (!quitting && rendererReady) {
      e.preventDefault();
      send("before-close");
    }
  });
  win.on("closed", () => { win = null; rendererReady = false; });
  if (process.env.NPP_SELFTEST) selfTest(win);
  win.on("focus", () => send("window-focus"));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("file://")) { e.preventDefault(); shell.openExternal(url); } });
}

app.on("open-file", (e, p) => {
  e.preventDefault();
  if (rendererReady) send("open-paths", [p]);
  else pendingOpen.push(p);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on("second-instance", (_e, argv) => {
  const files = argv.slice(1).filter((a) => !a.startsWith("-") && fs.existsSync(a));
  if (files.length) send("open-paths", files.map((f) => path.resolve(f)));
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(() => {
  app.setName("Notepad++ Mac");
  const argFiles = process.argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith("-") && a !== "." && fs.existsSync(a) && fs.statSync(a).isFile());
  pendingOpen.push(...argFiles.map((f) => path.resolve(f)));
  rebuildMenu();
  createWindow();
});

app.on("before-quit", () => { /* handled through window close flow */ });
app.on("window-all-closed", () => app.quit());
app.on("activate", () => { if (!win) createWindow(); });

// ---------- IPC ----------
ipcMain.handle("ready", () => {
  rendererReady = true;
  const files = pendingOpen.splice(0);
  return { files, platform: process.platform, version: app.getVersion(), userDir, dark: nativeTheme.shouldUseDarkColors };
});
ipcMain.on("close-confirmed", () => { quitting = true; win?.close(); app.quit(); });

ipcMain.handle("settings:get", () => settings);
ipcMain.handle("settings:set", (_e, patch: Record<string, any>) => {
  settings = { ...settings, ...patch };
  saveSettings();
  if (patch.shortcuts) rebuildMenu();
  return settings;
});
ipcMain.handle("session:save", (_e, data: any, file?: string) => {
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(file || sessionFile, JSON.stringify(data));
  return true;
});
ipcMain.handle("session:load", (_e, file?: string) => loadJson(file || sessionFile, null));

ipcMain.on("menu:state", (_e, state: Record<string, boolean>) => {
  Object.assign(menuState, state);
  const m = Menu.getApplicationMenu();
  if (!m) return;
  for (const [id, v] of Object.entries(state)) {
    const item = m.getMenuItemById(id);
    if (item) item.checked = v;
  }
});
ipcMain.on("menu:dynamic", (_e, kind: string, items: any[]) => {
  dynamic[kind] = items;
  rebuildMenu();
});

ipcMain.handle("popup", (_e, items: any[]) => new Promise((resolve) => {
  let chosen: string | null = null;
  const build = (list: any[]): MenuItemConstructorOptions[] => list.map((it) =>
    it.type === "separator" ? { type: "separator" } :
    it.submenu ? { label: it.label, submenu: build(it.submenu) } :
    { label: it.label, type: it.checked !== undefined ? "checkbox" : "normal", checked: it.checked, enabled: it.enabled !== false, click: () => { chosen = it.id; } });
  const menu = Menu.buildFromTemplate(build(items));
  menu.popup({ window: win!, callback: () => setTimeout(() => resolve(chosen), 0) });
}));

ipcMain.handle("dialog:message", async (_e, opts: Electron.MessageBoxOptions) => {
  const r = await dialog.showMessageBox(win!, opts);
  return r.response;
});
ipcMain.handle("dialog:open", async (_e, opts: { folder?: boolean; multi?: boolean; defaultPath?: string; title?: string; filters?: Electron.FileFilter[] }) => {
  const props: any[] = [opts.folder ? "openDirectory" : "openFile"];
  if (opts.multi) props.push("multiSelections");
  if (opts.folder) props.push("createDirectory");
  props.push("showHiddenFiles");
  const r = await dialog.showOpenDialog(win!, { properties: props, defaultPath: opts.defaultPath, title: opts.title, filters: opts.filters });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle("dialog:save", async (_e, opts: { defaultPath?: string; title?: string }) => {
  const r = await dialog.showSaveDialog(win!, { defaultPath: opts.defaultPath, title: opts.title, showsTagField: false });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle("file:read", (_e, p: string, enc?: string) => readFile(p, enc));
ipcMain.handle("file:write", (_e, p: string, text: string, enc: string) => writeFile(p, text, enc));
ipcMain.handle("file:stat", async (_e, p: string) => {
  try { const s = await fs.promises.stat(p); return { exists: true, mtime: s.mtimeMs, size: s.size, dir: s.isDirectory(), ctime: s.birthtimeMs }; } catch { return { exists: false }; }
});
ipcMain.handle("file:rename", async (_e, from: string, to: string) => { await fs.promises.rename(from, to); return true; });
ipcMain.handle("file:trash", async (_e, p: string) => { await shell.trashItem(p); return true; });
ipcMain.handle("file:reveal", (_e, p: string) => shell.showItemInFolder(p));
ipcMain.handle("file:openDefault", (_e, p: string) => shell.openPath(p));
ipcMain.handle("file:terminal", (_e, dir: string) => { spawn("open", ["-a", "Terminal", dir], { detached: true }); return true; });
ipcMain.handle("folder:list", (_e, dir: string, hidden: boolean) => listDir(dir, hidden));
ipcMain.handle("open:url", (_e, url: string) => shell.openExternal(url));
ipcMain.handle("open:withApp", (_e, appName: string, target: string) => {
  const p = spawn("open", ["-a", appName, target], { detached: true });
  return new Promise((res) => p.on("close", (code) => res(code === 0)));
});
ipcMain.handle("open:userDir", () => shell.openPath(userDir));

const watchers = new Map<string, fs.FSWatcher>();
ipcMain.on("watch", (_e, p: string) => {
  if (watchers.has(p)) return;
  try {
    let t: NodeJS.Timeout | null = null;
    const w = fs.watch(p, () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => send("file-changed", p), 250);
    });
    w.on("error", () => { watchers.delete(p); });
    watchers.set(p, w);
  } catch { /* file may be gone */ }
});
ipcMain.on("unwatch", (_e, p: string) => { watchers.get(p)?.close(); watchers.delete(p); });

ipcMain.handle("fif", async (_e, o: FifOptions) => findInFiles(o, (n) => send("fif-progress", n)));

ipcMain.handle("hash", (_e, algo: string, text: string) => crypto.createHash(algo.replace("-", "").toLowerCase()).update(text, "utf-8").digest("hex"));
ipcMain.handle("hash:files", async (_e, algo: string, files: string[]) => {
  const out: { path: string; hash: string }[] = [];
  for (const f of files) {
    const buf = await fs.promises.readFile(f);
    out.push({ path: f, hash: crypto.createHash(algo.replace("-", "").toLowerCase()).update(buf).digest("hex") });
  }
  return out;
});

ipcMain.handle("clipboard:read", () => clipboard.readText());
ipcMain.handle("clipboard:write", (_e, t: string) => { clipboard.writeText(t); return true; });

ipcMain.handle("print", async (_e, html: string) => {
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await pw.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  return new Promise((res) => pw.webContents.print({}, (ok) => { pw.close(); res(ok); }));
});

ipcMain.handle("window:toggle", (_e, what: string, value?: boolean) => {
  if (!win) return;
  if (what === "alwaysOnTop") win.setAlwaysOnTop(!!value);
  if (what === "fullscreen") win.setFullScreen(value === undefined ? !win.isFullScreen() : value);
  if (what === "title") win.setTitle(String(value));
  return win.isFullScreen();
});
ipcMain.on("window:edited", (_e, edited: boolean, file: string) => {
  if (!win) return;
  win.setDocumentEdited(edited);
  win.setRepresentedFilename(file || "");
});

// Run: execute a shell command and stream its output.
const runs = new Map<number, ChildProcess>();
let runId = 0;
ipcMain.handle("run", (_e, command: string, cwd?: string) => {
  const id = ++runId;
  const shellPath = process.env.SHELL || "/bin/zsh";
  const child = spawn(shellPath, ["-lc", command], { cwd: cwd && fs.existsSync(cwd) ? cwd : app.getPath("home"), env: process.env });
  runs.set(id, child);
  child.stdout.on("data", (d) => send("run-output", id, d.toString()));
  child.stderr.on("data", (d) => send("run-output", id, d.toString()));
  child.on("close", (code) => { runs.delete(id); send("run-exit", id, code); });
  child.on("error", (err) => send("run-output", id, String(err)));
  return id;
});
ipcMain.on("run:kill", (_e, id: number) => runs.get(id)?.kill());

// ---------- Claude ----------
const claude = new ClaudeSession();
let toolSeq = 0;
const toolWaiters = new Map<number, (r: { content: string; isError?: boolean }) => void>();

ipcMain.handle("claude:hasKey", () => !!getApiKey());
ipcMain.handle("claude:setKey", (_e, key: string) => { setApiKey(key.trim()); return true; });
ipcMain.on("claude:reset", () => claude.reset());
ipcMain.on("claude:abort", () => claude.abort());
ipcMain.on("claude:toolResult", (_e, id: number, result: { content: string; isError?: boolean }) => {
  toolWaiters.get(id)?.(result);
  toolWaiters.delete(id);
});
ipcMain.on("claude:send", (_e, content: string, cfg: { model: string; effort: any; editMode: boolean }) => {
  claude.send(
    content,
    { ...cfg, apiKey: getApiKey() },
    (name, input) => new Promise((resolve) => {
      const id = ++toolSeq;
      toolWaiters.set(id, resolve);
      send("claude:tool", id, name, input);
    }),
    (ev) => send("claude:event", ev),
  );
});

// Automated smoke test hook (used during development only): runs a script in
// the renderer, prints its result and renderer console output, saves a screenshot.
function selfTest(w: BrowserWindow) {
  w.webContents.on("console-message", (...args: any[]) => {
    const d = args[0]?.message !== undefined ? args[0] : { message: args[2], level: args[1] };
    console.log("[renderer]", d.level, d.message);
  });
  w.webContents.once("did-finish-load", () => {
    setTimeout(async () => {
      try {
        const script = fs.readFileSync(process.env.NPP_SELFTEST!, "utf-8");
        let r = await w.webContents.executeJavaScript(script);
        // A test can ask for a real mouse click: return { __click: {x, y}, __then: "<script>" }.
        while (r && r.__click) {
          const { x, y } = r.__click;
          w.webContents.sendInputEvent({ type: "mouseMove", x, y });
          w.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
          await new Promise((res) => setTimeout(res, 80));
          w.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
          await new Promise((res) => setTimeout(res, 400));
          r = await w.webContents.executeJavaScript(r.__then);
        }
        console.log("SELFTEST_RESULT", JSON.stringify(r, null, 1));
      } catch (e) { console.log("SELFTEST_ERROR", e); }
      const img = await w.webContents.capturePage();
      fs.writeFileSync(process.env.NPP_SHOT || "/tmp/npp-shot.png", img.toPNG());
      quitting = true;
      app.exit(0);
    }, 2500);
  });
}
