import { marked } from "marked";
import DOMPurify from "dompurify";
import { app } from "./app";
import { npp, h, $, basename, escapeHtml } from "./api";
import { functionList } from "./languages";

// ---------- Side panel (left) ----------
type SideKind = "workspace" | "doclist" | "functions" | "clipboard" | "charpanel";
const SIDE_TITLES: Record<SideKind, string> = {
  workspace: "Folder as Workspace", doclist: "Document List", functions: "Function List", clipboard: "Clipboard History", charpanel: "ASCII Codes Insertion Panel",
};

let sideKind: SideKind | "" = "";

export function showSide(kind: SideKind | "") {
  if (sideKind === kind) kind = "";
  sideKind = kind;
  const side = $("#sidebar");
  side.classList.toggle("hidden", !kind);
  $("#side-splitter").classList.toggle("hidden", !kind);
  if (["workspace", "doclist", "functions"].includes(kind) || kind === "") app.setSettings({ sidebar: kind });
  if (kind) {
    $("#side-title").textContent = SIDE_TITLES[kind];
    renderSide();
  }
  app.syncMenuState();
}

function renderSide() {
  const body = $("#side-body");
  switch (sideKind) {
    case "workspace": renderWorkspace(body); break;
    case "doclist": renderDocList(body); break;
    case "functions": renderFunctions(body); break;
    case "clipboard": renderClipboard(body); break;
    case "charpanel": renderCharPanel(body); break;
  }
}

// Folder as Workspace
const expanded = new Set<string>();
async function renderWorkspace(body: HTMLElement) {
  const roots = app.settings.workspaceRoots;
  const tools = h("div", { class: "side-tools" },
    h("button", { title: "Add folder", onclick: async () => { const f = await npp.openDialog({ folder: true }); if (f[0]) addWorkspace(f[0]); } }, "+ Folder"),
    h("button", { title: "Refresh", onclick: () => renderSide() }, "⟳"),
    h("button", { title: "Collapse all", onclick: () => { expanded.clear(); renderSide(); } }, "⊟"),
  );
  const tree = h("div", { class: "tree" });
  body.replaceChildren(tools, tree);
  if (!roots.length) { tree.append(h("div", { class: "empty" }, "No folder yet. Use File > Open Folder as Workspace, or + Folder.")); return; }
  for (const r of roots) {
    expanded.add(r);
    tree.append(await renderNode(r, basename(r) || r, true, 0, true));
  }
}

async function renderNode(p: string, name: string, dir: boolean, depth: number, root = false): Promise<HTMLElement> {
  const row = h("div", { class: `tree-row${dir ? " dir" : ""}`, style: { paddingLeft: depth * 14 + 6 + "px" }, title: p },
    h("span", { class: "twisty" }, dir ? (expanded.has(p) ? "▾" : "▸") : ""),
    h("span", { class: "tree-icon" }, dir ? "📁" : "📄"),
    h("span", {}, name),
  );
  const wrap = h("div", {}, row);
  row.addEventListener("click", async () => {
    if (dir) { if (expanded.has(p)) expanded.delete(p); else expanded.add(p); renderSide(); }
  });
  row.addEventListener("dblclick", () => { if (!dir) app.openPath(p); });
  row.addEventListener("contextmenu", async (e) => {
    e.preventDefault();
    const items: any[] = dir
      ? [{ id: "reveal", label: "Reveal in Finder" }, { id: "term", label: "Open in Terminal" }, { id: "fif", label: "Find in Files…" }, ...(root ? [{ type: "separator" }, { id: "remove", label: "Remove from Workspace" }] : [])]
      : [{ id: "open", label: "Open" }, { id: "reveal", label: "Reveal in Finder" }, { id: "copy", label: "Copy Path" }];
    const c = await npp.popup(items);
    if (c === "open") app.openPath(p);
    if (c === "reveal") npp.reveal(p);
    if (c === "term") npp.terminal(p);
    if (c === "copy") npp.clipboardWrite(p);
    if (c === "fif") app.find.open("fif", { dir: p });
    if (c === "remove") { app.setSettings({ workspaceRoots: app.settings.workspaceRoots.filter((x) => x !== p) }); renderSide(); }
  });
  if (dir && expanded.has(p)) {
    try {
      const entries = await npp.listDir(p, false);
      for (const e of entries.slice(0, 2000)) wrap.append(await renderNode(e.path, e.name, e.dir, depth + 1));
    } catch { /* unreadable */ }
  }
  return wrap;
}

export function addWorkspace(dir: string) {
  const roots = [...new Set([...app.settings.workspaceRoots, dir])];
  app.setSettings({ workspaceRoots: roots });
  sideKind = "";
  showSide("workspace");
}

// Document List
function renderDocList(body: HTMLElement) {
  const table = h("table", { class: "doclist" }, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Ext."), h("th", {}, "View")));
  app.panes.forEach((p) => p.docs.forEach((id) => {
    const d = app.docs.get(id)!;
    const name = app.displayName(d);
    const ext = name.includes(".") ? name.split(".").pop() : "";
    const tr = h("tr", { class: p.active === id && p.idx === app.activePane ? "active" : "", title: d.path || d.title },
      h("td", {}, (app.isDirty(d) ? "● " : "") + name.replace(/\.[^.]+$/, "")), h("td", {}, ext || ""), h("td", {}, String(p.idx + 1)));
    tr.addEventListener("click", () => app.activate(id, p.idx));
    table.append(tr);
  }));
  body.replaceChildren(table);
}

// Function List
function renderFunctions(body: HTMLElement) {
  const d = app.current();
  if (!d) { body.replaceChildren(); return; }
  const fns = functionList(d.lang, app.docText(d).toString());
  const filter = h("input", { class: "side-filter", placeholder: "Search", type: "search" }) as HTMLInputElement;
  const list = h("div", { class: "fn-list" });
  const draw = () => {
    const q = filter.value.toLowerCase();
    list.replaceChildren(...fns.filter((f) => !q || f.name.toLowerCase().includes(q)).map((f) => {
      const row = h("div", { class: "fn-row", title: `Line ${f.line}` }, h("span", { class: "fn-icon" }, "ƒ"), f.name);
      row.addEventListener("click", () => app.gotoLine(f.line));
      return row;
    }));
    if (!fns.length) list.append(h("div", { class: "empty" }, `No functions found for ${d.lang}.`));
  };
  filter.addEventListener("input", draw);
  draw();
  body.replaceChildren(h("div", { class: "side-tools" }, filter, h("button", { title: "Reload", onclick: () => renderSide() }, "⟳")), list);
}

// Clipboard History
const clipHistory: string[] = [];
export function pushClip(t: string) {
  if (!t || clipHistory[0] === t) return;
  const i = clipHistory.indexOf(t);
  if (i >= 0) clipHistory.splice(i, 1);
  clipHistory.unshift(t);
  clipHistory.length = Math.min(clipHistory.length, 30);
  if (sideKind === "clipboard") renderSide();
}
function renderClipboard(body: HTMLElement) {
  body.replaceChildren(
    h("div", { class: "hint" }, "Double-click an entry to paste it."),
    ...clipHistory.map((t) => {
      const row = h("div", { class: "clip-row", title: t.slice(0, 1000) }, t.replace(/\s+/g, " ").slice(0, 80));
      row.addEventListener("dblclick", () => { const v = app.view(); v.dispatch(v.state.replaceSelection(t)); v.focus(); });
      return row;
    }),
  );
}

// Character Panel
function renderCharPanel(body: HTMLElement) {
  const table = h("table", { class: "charpanel" }, h("tr", {}, h("th", {}, "Value"), h("th", {}, "Hex"), h("th", {}, "Character"), h("th", {}, "HTML")));
  const names: Record<number, string> = { 0: "NULL", 9: "TAB", 10: "LF", 13: "CR", 27: "ESC", 32: "Space", 127: "DEL" };
  for (let i = 0; i < 256; i++) {
    const ch = i < 32 || i === 127 ? names[i] || `^${String.fromCharCode(i + 64)}` : String.fromCharCode(i);
    const tr = h("tr", {}, h("td", {}, String(i)), h("td", {}, i.toString(16).toUpperCase().padStart(2, "0")), h("td", {}, ch), h("td", {}, i > 32 ? `&#${i};` : ""));
    tr.addEventListener("dblclick", () => { const v = app.view(); v.dispatch(v.state.replaceSelection(String.fromCharCode(i))); v.focus(); });
    table.append(tr);
  }
  body.replaceChildren(h("div", { class: "hint" }, "Double-click a row to insert the character."), table);
}

// ---------- Bottom panel: Search results & Run output ----------
let bottomKind: "" | "results" | "run" = "";
export function showBottom(kind: "" | "results" | "run", toggle = false) {
  if (toggle && bottomKind === kind) kind = "";
  bottomKind = kind;
  $("#bottom").classList.toggle("hidden", !kind);
  $("#bottom-splitter").classList.toggle("hidden", !kind);
  $("#results").classList.toggle("hidden", kind !== "results");
  $("#runout").classList.toggle("hidden", kind !== "run");
  $("#bottom-title").textContent = kind === "results" ? "Search results" : kind === "run" ? "Run output" : "";
}

export interface ResultHit { docId?: string; path?: string; line: number; col: number; length: number; text: string; from?: number; to?: number; }
export interface ResultGroup { title: string; files: { name: string; hits: ResultHit[] }[]; }
const resultGroups: ResultGroup[] = [];
let flatHits: { hit: ResultHit; el: HTMLElement }[] = [];
let resultCursor = -1;

export function addResults(g: ResultGroup) {
  if ((app as any).purgeResults) resultGroups.length = 0;
  resultGroups.unshift(g);
  resultGroups.length = Math.min(resultGroups.length, 20);
  renderResults();
  showBottom("results");
}

function renderResults() {
  const root = $("#results");
  flatHits = [];
  root.replaceChildren(...resultGroups.map((g, gi) => {
    const total = g.files.reduce((a, f) => a + f.hits.length, 0);
    const box = h("div", { class: "res-group" });
    const head = h("div", { class: "res-head" }, `${g.title} (${total} hits in ${g.files.length} file${g.files.length === 1 ? "" : "s"})`);
    head.addEventListener("click", () => box.classList.toggle("collapsed"));
    box.append(head);
    for (const f of g.files) {
      const fb = h("div", { class: "res-file" });
      const fh = h("div", { class: "res-file-head" }, `${f.name} (${f.hits.length} hits)`);
      fh.addEventListener("click", () => fb.classList.toggle("collapsed"));
      fb.append(fh);
      for (const hit of f.hits) {
        const pre = escapeHtml(hit.text.slice(0, hit.col));
        const mid = escapeHtml(hit.text.slice(hit.col, hit.col + hit.length));
        const post = escapeHtml(hit.text.slice(hit.col + hit.length));
        const row = h("div", { class: "res-hit" });
        row.innerHTML = `<span class="ln">Line ${hit.line}:</span> ${pre}<mark>${mid}</mark>${post}`;
        const idx = flatHits.length;
        flatHits.push({ hit, el: row });
        row.addEventListener("dblclick", () => { resultCursor = idx; gotoHit(hit); });
        row.addEventListener("click", () => { flatHits.forEach((x) => x.el.classList.remove("sel")); row.classList.add("sel"); resultCursor = idx; });
        fb.append(row);
      }
      box.append(fb);
    }
    if (gi > 0) box.classList.add("collapsed");
    return box;
  }));
}

async function gotoHit(hit: ResultHit) {
  let d = hit.docId ? app.docs.get(hit.docId) : null;
  if (d) {
    const pi = app.panes.findIndex((p) => p.docs.includes(d!.id));
    app.activate(d.id, pi);
  } else if (hit.path) {
    d = await app.openPath(hit.path);
  }
  if (!d) return;
  const v = app.view();
  const line = v.state.doc.line(Math.min(hit.line, v.state.doc.lines));
  const from = Math.min(line.from + hit.col, line.to);
  app.selectRange(from, Math.min(from + hit.length, line.to));
  v.focus();
}

export function stepResult(dir: 1 | -1) {
  if (!flatHits.length) return;
  resultCursor = (resultCursor + dir + flatHits.length) % flatHits.length;
  flatHits.forEach((x) => x.el.classList.remove("sel"));
  flatHits[resultCursor].el.classList.add("sel");
  flatHits[resultCursor].el.scrollIntoView({ block: "nearest" });
  gotoHit(flatHits[resultCursor].hit);
}

export function clearResults() { resultGroups.length = 0; renderResults(); }

// Run output
let runningId: number | null = null;
export function runOutput(text: string, clear = false) {
  const el = $("#runout-text");
  if (clear) el.textContent = "";
  el.textContent += text;
  el.scrollTop = el.scrollHeight;
  showBottom("run");
}

export async function runCommand(cmd: string, cwd?: string) {
  runOutput(`$ ${cmd}\n`, true);
  runningId = await npp.run(cmd, cwd);
}

// ---------- Markdown preview (right) ----------
let mdOn = false;
let mdTimer: any;
export function toggleMarkdown() {
  mdOn = !mdOn;
  $("#preview").classList.toggle("hidden", !mdOn);
  npp.menuState({ "plugin.markdownPreview": mdOn });
  renderMarkdown();
}
function renderMarkdown() {
  if (!mdOn) return;
  const d = app.current();
  const src = d ? app.docText(d).toString() : "";
  const html = DOMPurify.sanitize(marked.parse(src, { async: false }) as string);
  $("#preview-body").innerHTML = html;
}

export function initPanels() {
  $("#side-close").addEventListener("click", () => showSide(""));
  $("#bottom-close").addEventListener("click", () => showBottom(""));
  $("#results-clear").addEventListener("click", () => clearResults());
  $("#run-kill").addEventListener("click", () => { if (runningId) npp.runKill(runningId); });
  $("#preview-close").addEventListener("click", () => toggleMarkdown());
  npp.on("run-output", (_id: number, t: string) => runOutput(t));
  npp.on("run-exit", (_id: number, code: number) => { runOutput(`\n[process exited with code ${code}]\n`); runningId = null; });

  let fnTimer: any;
  app.onActiveChanged.push(() => {
    if (sideKind === "functions" || sideKind === "doclist") renderSide();
    renderMarkdown();
  });
  app.onDocsChanged.push(() => {
    if (sideKind === "doclist") renderSide();
    if (sideKind === "functions") { clearTimeout(fnTimer); fnTimer = setTimeout(renderSide, 600); }
    clearTimeout(mdTimer);
    mdTimer = setTimeout(renderMarkdown, 300);
  });
  document.addEventListener("copy", () => setTimeout(async () => pushClip(await npp.clipboardRead()), 50));
  document.addEventListener("cut", () => setTimeout(async () => pushClip(await npp.clipboardRead()), 50));

  app.openWorkspace = (dir) => addWorkspace(dir);
  app.register("view.workspace", () => showSide("workspace"));
  app.register("view.docList", () => showSide("doclist"));
  app.register("view.functionList", () => showSide("functions"));
  app.register("edit.clipboardHistory", () => showSide("clipboard"));
  app.register("edit.characterPanel", () => showSide("charpanel"));
  app.register("search.results", () => showBottom("results", true));
  app.register("search.nextResult", () => stepResult(1));
  app.register("search.prevResult", () => stepResult(-1));
  app.register("run.panel", () => showBottom("run", true));
  app.register("plugin.markdownPreview", () => toggleMarkdown());

  if (app.settings.sidebar) showSide(app.settings.sidebar as SideKind);
  setupSplitters();
}

function setupSplitters() {
  const drag = (splitter: HTMLElement, onMove: (dx: number, dy: number, start: any) => void, getStart: () => any) => {
    splitter.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY, start = getStart();
      const move = (ev: MouseEvent) => onMove(ev.clientX - sx, ev.clientY - sy, start);
      const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); document.body.classList.remove("resizing"); };
      document.body.classList.add("resizing");
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
    });
  };
  drag($("#side-splitter"), (dx, _dy, w) => { $("#sidebar").style.width = Math.max(150, w + dx) + "px"; }, () => $("#sidebar").offsetWidth);
  drag($("#bottom-splitter"), (_dx, dy, hgt) => { $("#bottom").style.height = Math.max(80, hgt - dy) + "px"; }, () => $("#bottom").offsetHeight);
  drag($("#claude-splitter"), (dx, _dy, w) => { $("#claude").style.width = Math.max(280, w - dx) + "px"; }, () => $("#claude").offsetWidth);
  drag($("#pane-splitter"), (dx, _dy, w) => { app.panes[0].el.style.flex = `0 0 ${Math.max(150, w + dx)}px`; }, () => app.panes[0].el.offsetWidth);
}
