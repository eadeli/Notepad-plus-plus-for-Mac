import { contextBridge, ipcRenderer, webUtils } from "electron";

const api = {
  ready: () => ipcRenderer.invoke("ready"),
  closeConfirmed: () => ipcRenderer.send("close-confirmed"),
  on: (channel: string, fn: (...args: any[]) => void) => {
    const allowed = ["command", "open-paths", "before-close", "file-changed", "fif-progress", "run-output", "run-exit", "claude:event", "claude:tool", "window-focus"];
    if (!allowed.includes(channel)) throw new Error("channel not allowed: " + channel);
    ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  },
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke("settings:set", patch),
  saveSession: (data: unknown, file?: string) => ipcRenderer.invoke("session:save", data, file),
  loadSession: (file?: string) => ipcRenderer.invoke("session:load", file),
  menuState: (state: Record<string, boolean>) => ipcRenderer.send("menu:state", state),
  menuDynamic: (kind: string, items: unknown[]) => ipcRenderer.send("menu:dynamic", kind, items),
  popup: (items: unknown[]) => ipcRenderer.invoke("popup", items),
  message: (opts: unknown) => ipcRenderer.invoke("dialog:message", opts),
  openDialog: (opts: unknown) => ipcRenderer.invoke("dialog:open", opts),
  saveDialog: (opts: unknown) => ipcRenderer.invoke("dialog:save", opts),
  readFile: (p: string, enc?: string) => ipcRenderer.invoke("file:read", p, enc),
  writeFile: (p: string, text: string, enc: string) => ipcRenderer.invoke("file:write", p, text, enc),
  stat: (p: string) => ipcRenderer.invoke("file:stat", p),
  rename: (a: string, b: string) => ipcRenderer.invoke("file:rename", a, b),
  trash: (p: string) => ipcRenderer.invoke("file:trash", p),
  reveal: (p: string) => ipcRenderer.invoke("file:reveal", p),
  openDefault: (p: string) => ipcRenderer.invoke("file:openDefault", p),
  terminal: (dir: string) => ipcRenderer.invoke("file:terminal", dir),
  listDir: (dir: string, hidden: boolean) => ipcRenderer.invoke("folder:list", dir, hidden),
  openUrl: (url: string) => ipcRenderer.invoke("open:url", url),
  openWithApp: (app: string, target: string) => ipcRenderer.invoke("open:withApp", app, target),
  openUserDir: () => ipcRenderer.invoke("open:userDir"),
  watch: (p: string) => ipcRenderer.send("watch", p),
  unwatch: (p: string) => ipcRenderer.send("unwatch", p),
  findInFiles: (o: unknown) => ipcRenderer.invoke("fif", o),
  hash: (algo: string, text: string) => ipcRenderer.invoke("hash", algo, text),
  hashFiles: (algo: string, files: string[]) => ipcRenderer.invoke("hash:files", algo, files),
  clipboardRead: () => ipcRenderer.invoke("clipboard:read"),
  clipboardWrite: (t: string) => ipcRenderer.invoke("clipboard:write", t),
  print: (html: string) => ipcRenderer.invoke("print", html),
  windowToggle: (what: string, value?: unknown) => ipcRenderer.invoke("window:toggle", what, value),
  windowEdited: (edited: boolean, file: string) => ipcRenderer.send("window:edited", edited, file),
  run: (cmd: string, cwd?: string) => ipcRenderer.invoke("run", cmd, cwd),
  runKill: (id: number) => ipcRenderer.send("run:kill", id),
  pathForFile: (f: File) => webUtils.getPathForFile(f),
  claude: {
    hasKey: () => ipcRenderer.invoke("claude:hasKey"),
    setKey: (k: string) => ipcRenderer.invoke("claude:setKey", k),
    send: (content: string, cfg: unknown) => ipcRenderer.send("claude:send", content, cfg),
    abort: () => ipcRenderer.send("claude:abort"),
    reset: () => ipcRenderer.send("claude:reset"),
    toolResult: (id: number, r: unknown) => ipcRenderer.send("claude:toolResult", id, r),
  },
};

contextBridge.exposeInMainWorld("npp", api);
export type NppApi = typeof api;
