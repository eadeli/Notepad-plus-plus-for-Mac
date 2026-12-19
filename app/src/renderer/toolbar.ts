import { app } from "./app";
import { npp, h, $ } from "./api";
import { overwrite } from "./extensions";

// Minimal 16x16 stroke icons drawn for this app.
const I: Record<string, string> = {
  new: '<path d="M4 1.5h5l3 3v10H4z"/><path d="M9 1.5v3h3"/><path d="M8 8v5M5.5 10.5h5"/>',
  open: '<path d="M1.5 4.5v9h11l2-6h-11l-2 6"/><path d="M1.5 4.5h4l1-1.5h5v3"/>',
  save: '<rect x="2" y="2" width="12" height="12" rx="1"/><rect x="4.5" y="2" width="6" height="4"/><rect x="4" y="9" width="8" height="5"/>',
  saveAll: '<rect x="1" y="4" width="10" height="10" rx="1"/><rect x="3" y="4" width="5" height="3"/><path d="M4 1.5h10.5V12"/>',
  close: '<path d="M4 1.5h5l3 3v10H4z"/><path d="M6 8l4 4M10 8l-4 4"/>',
  closeAll: '<path d="M2 2l5 5M7 2L2 7M9 9l5 5M14 9l-5 5"/>',
  print: '<rect x="4" y="1.5" width="8" height="4"/><rect x="1.5" y="5.5" width="13" height="6" rx="1"/><rect x="4" y="9.5" width="8" height="5"/>',
  cut: '<circle cx="4.5" cy="12" r="2"/><circle cx="11.5" cy="12" r="2"/><path d="M5.8 10.5L11 2M10.2 10.5L5 2"/>',
  copy: '<rect x="5" y="5" width="9" height="9" rx="1"/><path d="M11 5V2H2v9h3"/>',
  paste: '<rect x="2.5" y="2.5" width="11" height="12" rx="1"/><rect x="5.5" y="1" width="5" height="3" rx="1"/>',
  undo: '<path d="M5 3L2 6l3 3"/><path d="M2 6h7a4 4 0 010 8H6"/>',
  redo: '<path d="M11 3l3 3-3 3"/><path d="M14 6H7a4 4 0 000 8h3"/>',
  find: '<circle cx="6.5" cy="6.5" r="4.5"/><path d="M10 10l4.5 4.5"/>',
  replace: '<circle cx="5.5" cy="5.5" r="3.5"/><path d="M8 8l2.5 2.5"/><path d="M10 13h5M13 11l2 2-2 2"/>',
  zoomIn: '<circle cx="6.5" cy="6.5" r="4.5"/><path d="M10 10l4.5 4.5M4.5 6.5h4M6.5 4.5v4"/>',
  zoomOut: '<circle cx="6.5" cy="6.5" r="4.5"/><path d="M10 10l4.5 4.5M4.5 6.5h4"/>',
  syncV: '<rect x="1.5" y="2" width="5" height="12"/><rect x="9.5" y="2" width="5" height="12"/><path d="M4 5v6M12 5v6M3 9.5l1 1.5 1-1.5M11 9.5l1 1.5 1-1.5"/>',
  syncH: '<rect x="2" y="1.5" width="12" height="5"/><rect x="2" y="9.5" width="12" height="5"/><path d="M5 4h6M5 12h6M9.5 3l1.5 1-1.5 1M9.5 11l1.5 1-1.5 1"/>',
  wrap: '<path d="M2 3h12M2 7h10a2.5 2.5 0 010 5H8"/><path d="M9.5 10.5L8 12l1.5 1.5M2 12h3"/>',
  allChars: '<text x="3.5" y="13" font-size="13" font-family="Georgia,serif" fill="currentColor" stroke="none">¶</text>',
  indentGuide: '<path d="M3 2v12M7 5v9M11 8v6" stroke-dasharray="1.5 1.5"/>',
  docMap: '<rect x="2" y="1.5" width="12" height="13" rx="1"/><path d="M4 4h5M4 6h7M4 8h4M4 10h6M4 12h3"/><rect x="10" y="7" width="3" height="4" fill="currentColor" stroke="none" opacity=".35"/>',
  docList: '<path d="M5 3h9M5 8h9M5 13h9"/><circle cx="2.2" cy="3" r=".8"/><circle cx="2.2" cy="8" r=".8"/><circle cx="2.2" cy="13" r=".8"/>',
  funcList: '<text x="3.5" y="13" font-size="13" font-style="italic" font-family="Georgia,serif" fill="currentColor" stroke="none">ƒ</text><path d="M11 4h4M11 8h4M11 12h4"/>',
  workspace: '<path d="M1.5 3.5h4l1 1.5h8v9h-13z"/><path d="M4 8h3M4 11h6"/>',
  monitor: '<path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z"/><circle cx="8" cy="8" r="2"/>',
  record: '<circle cx="8" cy="8" r="5" fill="#d93025" stroke="#d93025"/>',
  stop: '<rect x="3.5" y="3.5" width="9" height="9" fill="currentColor"/>',
  play: '<path d="M4.5 2.5l9 5.5-9 5.5z" fill="currentColor"/>',
  playMulti: '<path d="M1.5 3l6 5-6 5zM8.5 3l6 5-6 5z" fill="currentColor"/>',
  saveMacro: '<rect x="2" y="2" width="12" height="12" rx="1"/><path d="M6 5l5 3-5 3z" fill="currentColor"/>',
  claude: '<path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" stroke="#d97757" stroke-width="2"/>',
  split: '<rect x="1.5" y="2" width="13" height="12" rx="1"/><path d="M8 2v12"/>',
};

const BUTTONS: (string | [string, string, string])[] = [
  ["file.new", "new", "New (Cmd+N)"], ["file.open", "open", "Open (Cmd+O)"], ["file.save", "save", "Save (Cmd+S)"], ["file.saveAll", "saveAll", "Save All"],
  ["file.close", "close", "Close (Cmd+W)"], ["file.closeAll", "closeAll", "Close All"], ["file.print", "print", "Print (Cmd+P)"], "|",
  ["edit.cut", "cut", "Cut (Cmd+X)"], ["edit.copy", "copy", "Copy (Cmd+C)"], ["edit.paste", "paste", "Paste (Cmd+V)"], "|",
  ["edit.undo", "undo", "Undo (Cmd+Z)"], ["edit.redo", "redo", "Redo (Shift+Cmd+Z)"], "|",
  ["search.find", "find", "Find (Cmd+F)"], ["search.replace", "replace", "Replace (Option+Cmd+F)"], "|",
  ["view.zoomIn", "zoomIn", "Zoom In (Cmd+=)"], ["view.zoomOut", "zoomOut", "Zoom Out (Cmd+-)"], "|",
  ["view.syncV", "syncV", "Synchronize Vertical Scrolling"], ["view.syncH", "syncH", "Synchronize Horizontal Scrolling"], "|",
  ["view.wordWrap", "wrap", "Word Wrap"], ["view.showAll", "allChars", "Show All Characters"], ["view.indentGuide", "indentGuide", "Show Indent Guide"], "|",
  ["settings.udl", "split", "Define your language"], ["view.docMap", "docMap", "Document Map"], ["view.docList", "docList", "Document List"], ["view.functionList", "funcList", "Function List"],
  ["view.workspace", "workspace", "Folder as Workspace"], ["view.monitoring", "monitor", "Monitoring (tail -f)"], "|",
  ["macro.record", "record", "Start Recording"], ["macro.stop", "stop", "Stop Recording"], ["macro.play", "play", "Playback"], ["macro.runMultiple", "playMulti", "Run a Macro Multiple Times"], ["macro.save", "saveMacro", "Save Current Recorded Macro"], "|",
  ["claude.toggle", "claude", "Claude (Cmd+K)"],
];

const TOGGLE_STATE: Record<string, () => boolean> = {
  "view.syncV": () => app.settings.syncV, "view.syncH": () => app.settings.syncH, "view.wordWrap": () => app.settings.wordWrap,
  "view.showAll": () => app.settings.showSpaces && app.settings.showEol, "view.indentGuide": () => app.settings.indentGuide,
  "view.docMap": () => app.settings.docMap, "view.docList": () => app.settings.sidebar === "doclist", "view.functionList": () => app.settings.sidebar === "functions",
  "view.workspace": () => app.settings.sidebar === "workspace", "view.monitoring": () => !!app.current()?.monitoring, "claude.toggle": () => app.settings.claudeOpen,
};

export function initToolbar() {
  const bar = $("#toolbar");
  for (const b of BUTTONS) {
    if (b === "|") { bar.append(h("span", { class: "tb-sep" })); continue; }
    const [id, icon, title] = b as [string, string, string];
    const btn = h("button", { class: "tb", title, "data-cmd": id });
    btn.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${I[icon]}</svg>`;
    btn.addEventListener("mousedown", (e) => e.preventDefault()); // keep editor focus
    btn.addEventListener("click", () => {
      if (id === "edit.cut" || id === "edit.copy" || id === "edit.paste") { app.view().focus(); document.execCommand(id.slice(5)); return; }
      app.run(id);
    });
    bar.append(btn);
  }
  const refresh = () => bar.querySelectorAll<HTMLElement>("[data-cmd]").forEach((b) => b.classList.toggle("on", !!TOGGLE_STATE[b.dataset.cmd!]?.()));
  const origSync = app.syncMenuState.bind(app);
  app.syncMenuState = () => { origSync(); refresh(); };
  refresh();

  // Status bar interactions
  const pop = async (items: any[]) => { const c = await npp.popup(items); if (c) app.run(c as string); };
  $("#sb-lang").addEventListener("click", () => app.run("lang-menu"));
  $("#sb-lang").addEventListener("contextmenu", (e) => { e.preventDefault(); app.run("lang-menu"); });
  $("#sb-length").addEventListener("dblclick", () => app.run("view.summary"));
  $("#sb-pos").addEventListener("dblclick", () => app.run("search.goto"));
  $("#sb-eol").addEventListener("click", () => { const d = app.current(); pop([{ id: "eol.crlf", label: "Windows (CR LF)", checked: d?.eol === "crlf" }, { id: "eol.lf", label: "Unix (LF)", checked: d?.eol === "lf" }, { id: "eol.cr", label: "Macintosh (CR)", checked: d?.eol === "cr" }]); });
  $("#sb-enc").addEventListener("click", () => {
    const d = app.current();
    const encs = [["windows-1252", "ANSI"], ["utf-8", "UTF-8"], ["utf-8-bom", "UTF-8-BOM"], ["utf-16be", "UTF-16 BE BOM"], ["utf-16le", "UTF-16 LE BOM"]];
    pop([
      ...encs.map(([id, l]) => ({ id: `enc.set.${id}`, label: `Encode in ${l}`, checked: d?.encoding === id })),
      { type: "separator" },
      ...encs.map(([id, l]) => ({ id: `enc.convert.${id}`, label: `Convert to ${l}` })),
    ]);
  });
  $("#sb-ovr").addEventListener("click", () => { overwrite.on = !overwrite.on; app.updateStatus(); });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Insert") { overwrite.on = !overwrite.on; app.updateStatus(); }
  });
  app.register("lang-menu", async () => {
    const { allLanguageNames } = await import("./languages");
    const cur = app.current()?.lang;
    const names = allLanguageNames(app.settings.udls);
    const groups = new Map<string, any[]>();
    for (const n of names.slice(1)) {
      const label = n.replace(/^udl:/, "");
      const k = n.startsWith("udl:") ? "User Defined" : label[0].toUpperCase();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push({ id: "lang." + n, label, checked: n === cur });
    }
    pop([{ id: "lang.Normal Text", label: "Normal Text", checked: cur === "Normal Text" }, { type: "separator" }, ...[...groups.entries()].map(([k, items]) => ({ label: k, submenu: items }))]);
  });
}
