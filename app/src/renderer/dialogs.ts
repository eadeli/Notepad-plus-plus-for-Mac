import { EditorView } from "@codemirror/view";
import { EditorState, EditorSelection } from "@codemirror/state";
import { MergeView } from "@codemirror/merge";
import { app, DEFAULTS, Settings, Doc } from "./app";
import { npp, h, $, basename } from "./api";
import { THEMES, editorTheme } from "./themes";
import { flattenCommands, MENU } from "../shared/commands";
import { numberSequence } from "./textops";
import { UDL, allLanguageNames, NORMAL_TEXT } from "./languages";
import { runCommand } from "./panels";

// ---------- Generic modal form ----------
export interface Field {
  name: string;
  label: string;
  type?: "text" | "number" | "checkbox" | "select" | "textarea" | "password" | "radio";
  value?: any;
  options?: [string, string][];
  hint?: string;
}

export function modal(title: string, body: HTMLElement, buttons: { label: string; primary?: boolean; onClick: () => boolean | void | Promise<boolean | void> }[], wide = false): () => void {
  const overlay = h("div", { class: "modal-overlay" });
  const close = () => overlay.remove();
  const box = h("div", { class: `modal${wide ? " wide" : ""}`, role: "dialog" },
    h("div", { class: "modal-title" }, title, h("button", { class: "modal-x", onclick: close }, "×")),
    h("div", { class: "modal-body" }, body),
    h("div", { class: "modal-buttons" }, ...buttons.map((b) => h("button", { class: b.primary ? "primary" : "", onclick: async () => { if ((await b.onClick()) !== false) close(); } }, b.label))),
  );
  overlay.append(box);
  overlay.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); app.view().focus(); }
    if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA" && !(e.target as HTMLElement).closest(".no-enter")) {
      const p = buttons.find((b) => b.primary);
      if (p) { e.preventDefault(); Promise.resolve(p.onClick()).then((r) => { if (r !== false) close(); }); }
    }
  });
  document.body.append(overlay);
  setTimeout(() => (box.querySelector("input, select, textarea") as HTMLElement | null)?.focus(), 0);
  return close;
}

export function formFields(fields: Field[]): { el: HTMLElement; values: () => Record<string, any> } {
  const inputs: Record<string, HTMLElement> = {};
  const el = h("div", { class: "form" }, ...fields.map((f) => {
    let input: HTMLElement;
    if (f.type === "checkbox") {
      input = h("input", { type: "checkbox", checked: !!f.value });
      inputs[f.name] = input;
      return h("label", { class: "form-row chk" }, input, f.label, f.hint ? h("span", { class: "hint" }, f.hint) : null);
    }
    if (f.type === "select") input = h("select", {}, ...(f.options || []).map(([v, l]) => h("option", { value: v, selected: String(f.value) === v }, l)));
    else if (f.type === "textarea") input = h("textarea", { rows: "4", spellcheck: "false" }, f.value ?? "");
    else input = h("input", { type: f.type || "text", value: f.value ?? "", spellcheck: "false" });
    inputs[f.name] = input;
    return h("label", { class: "form-row" }, h("span", { class: "form-label" }, f.label), input, f.hint ? h("span", { class: "hint" }, f.hint) : null);
  }));
  const values = () => Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, (el as HTMLInputElement).type === "checkbox" ? (el as HTMLInputElement).checked : (el as HTMLInputElement).value]));
  return { el, values };
}

export function prompt(title: string, fields: Field[], okLabel = "OK"): Promise<Record<string, any> | null> {
  return new Promise((resolve) => {
    const f = formFields(fields);
    let done = false;
    const close = modal(title, f.el, [
      { label: "Cancel", onClick: () => { done = true; resolve(null); } },
      { label: okLabel, primary: true, onClick: () => { done = true; resolve(f.values()); } },
    ]);
    const obs = new MutationObserver(() => { if (!document.body.contains(f.el)) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe(document.body, { childList: true });
    void close;
  });
}

// ---------- Go To ----------
async function gotoDialog() {
  const v = app.view();
  const st = v.state;
  const line = st.doc.lineAt(st.selection.main.head);
  const r = await prompt("Go To…", [
    { name: "mode", label: "Go to", type: "select", options: [["line", "Line"], ["offset", "Offset"]], value: "line" },
    { name: "value", label: `You are here: ${line.number}  (max ${st.doc.lines})`, value: "" },
  ], "Go");
  if (!r || !r.value) return;
  const n = parseInt(r.value, 10);
  if (isNaN(n)) return;
  if (r.mode === "line") app.gotoLine(n);
  else { const pos = Math.max(0, Math.min(n, st.doc.length)); v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) }); v.focus(); }
}

// ---------- Column Editor ----------
async function columnEditor() {
  const r = await prompt("Column / Multi-Selection Editor", [
    { name: "mode", label: "Insert", type: "select", options: [["text", "Text to Insert"], ["number", "Number to Insert"]], value: "text" },
    { name: "text", label: "Text to insert" },
    { name: "initial", label: "Initial number", value: "1", type: "number" },
    { name: "step", label: "Increase by", value: "1", type: "number" },
    { name: "repeat", label: "Repeat", value: "1", type: "number" },
    { name: "leading", label: "Leading", type: "select", options: [["none", "None"], ["zeros", "Zeros"], ["spaces", "Spaces"]], value: "none" },
    { name: "base", label: "Format", type: "select", options: [["10", "Dec"], ["16", "Hex"], ["8", "Oct"], ["2", "Bin"]], value: "10" },
  ]);
  if (!r) return;
  const v = app.view();
  const st = v.state;
  let positions: number[];
  const ranges = st.selection.ranges;
  if (ranges.length > 1) positions = ranges.map((x) => x.from);
  else {
    // From the caret's column, down every line to the end of the selection (or document).
    const m = st.selection.main;
    const startLine = st.doc.lineAt(m.from);
    const endLine = m.empty ? st.doc.line(st.doc.lines) : st.doc.lineAt(m.to);
    const col = m.from - startLine.from;
    positions = [];
    for (let i = startLine.number; i <= endLine.number; i++) {
      const l = st.doc.line(i);
      positions.push(Math.min(l.from + col, l.to));
    }
  }
  const values = r.mode === "text" ? positions.map(() => r.text) : numberSequence(positions.length, Number(r.initial), Number(r.step), Number(r.repeat), r.leading, Number(r.base));
  v.dispatch({ changes: positions.map((p, i) => ({ from: p, insert: values[i] })) });
  v.focus();
}

// ---------- Preferences (includes Style Configurator and Claude) ----------
function preferences(startTab = "general") {
  const s = app.settings;
  const tabs: Record<string, Field[]> = {
    general: [
      { name: "toolbar", label: "Show toolbar", type: "checkbox", value: s.toolbar },
      { name: "statusbar", label: "Show status bar", type: "checkbox", value: s.statusbar },
      { name: "tabCloseButton", label: "Show close button on each tab", type: "checkbox", value: s.tabCloseButton },
      { name: "doubleClickCloseTab", label: "Double-click to close document", type: "checkbox", value: s.doubleClickCloseTab },
    ],
    editing: [
      { name: "tabSize", label: "Tab size", type: "number", value: s.tabSize },
      { name: "useSpaces", label: "Replace tabs by spaces", type: "checkbox", value: s.useSpaces },
      { name: "lineNumbers", label: "Display line numbers", type: "checkbox", value: s.lineNumbers },
      { name: "highlightLine", label: "Highlight current line", type: "checkbox", value: s.highlightLine },
      { name: "foldMargin", label: "Show fold margin", type: "checkbox", value: s.foldMargin },
      { name: "wordWrap", label: "Word wrap", type: "checkbox", value: s.wordWrap },
      { name: "edgeColumn", label: "Vertical edge at column (0 = off)", type: "number", value: s.edgeColumn },
      { name: "scrollPastEnd", label: "Enable scrolling beyond last line", type: "checkbox", value: s.scrollPastEnd },
      { name: "smartHighlight", label: "Smart highlighting (other occurrences of the selected word)", type: "checkbox", value: s.smartHighlight },
    ],
    newdoc: [
      { name: "newDocEol", label: "Format (line ending)", type: "select", value: s.newDocEol, options: [["lf", "Unix (LF)"], ["crlf", "Windows (CR LF)"], ["cr", "Macintosh (CR)"]] },
      { name: "newDocEncoding", label: "Encoding", type: "select", value: s.newDocEncoding, options: [["utf-8", "UTF-8"], ["utf-8-bom", "UTF-8 with BOM"], ["windows-1252", "ANSI (Windows-1252)"], ["utf-16le", "UTF-16 LE BOM"], ["utf-16be", "UTF-16 BE BOM"]] },
      { name: "newDocLang", label: "Default language", type: "select", value: s.newDocLang, options: allLanguageNames(s.udls).map((n) => [n, n.replace(/^udl:/, "")]) },
    ],
    autocomplete: [
      { name: "autoComplete", label: "Enable auto-completion on each input", type: "checkbox", value: s.autoComplete },
      { name: "autoCloseBrackets", label: "Auto-insert matching ( [ { \" '", type: "checkbox", value: s.autoCloseBrackets },
    ],
    backup: [
      { name: "restoreSession", label: "Remember current session and unsaved changes for next launch (session snapshot)", type: "checkbox", value: s.restoreSession },
      { name: "backupInterval", label: "Backup every (seconds)", type: "number", value: s.backupInterval },
      { name: "autoReload", label: "Update silently when a file changes on disk (if no unsaved changes)", type: "checkbox", value: s.autoReload },
      { name: "recentMax", label: "Max. entries in recent files list", type: "number", value: s.recentMax },
    ],
    style: [
      { name: "theme", label: "Theme", type: "select", value: String(s.theme), options: THEMES.map((t, i) => [String(i), t.name]) },
      { name: "fontFamily", label: "Font", value: s.fontFamily, hint: "CSS font list, e.g. Menlo, \"JetBrains Mono\", monospace" },
      { name: "fontSize", label: "Font size", type: "number", value: s.fontSize },
      { name: "indentGuide", label: "Show indent guides", type: "checkbox", value: s.indentGuide },
    ],
  };
  const names: Record<string, string> = { general: "General", editing: "Editing", newdoc: "New Document", autocomplete: "Auto-Completion", backup: "Backup & Session", style: "Style Configurator", claude: "Claude" };
  const forms: Record<string, ReturnType<typeof formFields>> = {};
  for (const [k, f] of Object.entries(tabs)) forms[k] = formFields(f);

  // Claude tab
  const keyInput = h("input", { type: "password", placeholder: "sk-ant-…  (leave empty to keep the current key)", spellcheck: "false" }) as HTMLInputElement;
  const keyStatus = h("div", { class: "hint" }, "Checking…");
  npp.claude.hasKey().then((has: boolean) => { keyStatus.textContent = has ? "An API key is saved (encrypted with your macOS Keychain)." : "No key saved. Without one, the app uses an `ant auth login` profile or ANTHROPIC_API_KEY if present."; });
  const claudeBody = h("div", { class: "form" },
    h("p", {}, "Claude connect uses the Anthropic API. Get a key at console.anthropic.com > API Keys, or sign in once in Terminal with ", h("code", {}, "ant auth login"), "."),
    h("label", { class: "form-row" }, h("span", { class: "form-label" }, "API key"), keyInput),
    keyStatus,
    h("div", { class: "form-row" }, h("button", { onclick: async () => { await npp.claude.setKey(""); keyStatus.textContent = "Key removed."; } }, "Remove saved key")),
    h("p", { class: "hint" }, "Choose the model, effort and edit mode at the top of the Claude panel (Cmd+K)."),
  );

  const nav = h("div", { class: "pref-nav" });
  const pages = h("div", { class: "pref-pages" });
  const show = (k: string) => {
    nav.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.k === k));
    pages.replaceChildren(k === "claude" ? claudeBody : forms[k].el);
  };
  for (const k of Object.keys(names)) nav.append(h("button", { "data-k": k, onclick: () => show(k) }, names[k]));
  show(startTab);

  modal("Preferences", h("div", { class: "prefs" }, nav, pages), [
    { label: "Cancel", onClick: () => {} },
    {
      label: "Save", primary: true, onClick: async () => {
        const patch: any = {};
        for (const f of Object.values(forms)) Object.assign(patch, f.values());
        for (const k of ["tabSize", "edgeColumn", "fontSize", "backupInterval", "recentMax", "theme"]) patch[k] = Number(patch[k]);
        if (keyInput.value.trim()) await npp.claude.setKey(keyInput.value.trim());
        await app.setSettings(patch);
        app.refreshAllEditors();
        app.applyChromeVisibility();
        app.syncMenuState();
      },
    },
  ], true);
}

// ---------- Shortcut Mapper ----------
function shortcutMapper() {
  const cmds = flattenCommands(MENU);
  const overrides = { ...app.settings.shortcuts };
  const filter = h("input", { type: "search", placeholder: "Filter", class: "no-enter" }) as HTMLInputElement;
  const table = h("table", { class: "shortcuts" });
  const fmt = (a?: string) => (a || "").replace(/CmdOrCtrl/g, "⌘").replace(/Alt/g, "⌥").replace(/Shift/g, "⇧").replace(/Ctrl/g, "⌃").replace(/\+/g, "");
  const draw = () => {
    const q = filter.value.toLowerCase();
    table.replaceChildren(h("tr", {}, h("th", {}, "Name"), h("th", {}, "Shortcut"), h("th", {}, "Menu")),
      ...cmds.filter((c) => !q || c.label.toLowerCase().includes(q) || c.path.toLowerCase().includes(q)).map((c) => {
        const acc = overrides[c.id] !== undefined ? overrides[c.id] : c.accel;
        const tr = h("tr", { title: "Double-click to change" }, h("td", {}, c.label), h("td", { class: overrides[c.id] !== undefined ? "changed" : "" }, fmt(acc)), h("td", { class: "muted" }, c.path));
        tr.addEventListener("dblclick", async () => {
          const r = await captureShortcut(c.label, acc);
          if (r === null) return;
          overrides[c.id] = r;
          draw();
        });
        return tr;
      }));
  };
  filter.addEventListener("input", draw);
  draw();
  modal("Shortcut Mapper", h("div", {}, h("div", { class: "hint" }, "Double-click a command to assign a new shortcut. Changes apply to the menu bar."), filter, h("div", { class: "scroll" }, table)), [
    { label: "Reset All", onClick: async () => { await app.setSettings({ shortcuts: {} }); } },
    { label: "Cancel", onClick: () => {} },
    { label: "Save", primary: true, onClick: async () => { await app.setSettings({ shortcuts: overrides }); } },
  ], true);
}

function captureShortcut(label: string, current?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const out = h("div", { class: "capture" }, current || "(none)");
    let value: string | null = current || "";
    const box = h("div", { tabindex: "0", class: "capture-box no-enter" }, h("p", {}, `Press the new shortcut for "${label}".`), out);
    box.addEventListener("keydown", (e) => {
      if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return;
      if (e.key === "Escape" || e.key === "Enter") return;
      e.preventDefault(); e.stopPropagation();
      const parts: string[] = [];
      if (e.metaKey) parts.push("CmdOrCtrl");
      if (e.ctrlKey) parts.push("Ctrl");
      if (e.altKey) parts.push("Alt");
      if (e.shiftKey) parts.push("Shift");
      let k = e.key.length === 1 ? e.key.toUpperCase() : e.key.replace(/^Arrow/, "");
      if (e.code.startsWith("Key")) k = e.code.slice(3);
      if (e.code.startsWith("Digit")) k = e.code.slice(5);
      parts.push(k === " " ? "Space" : k);
      value = parts.join("+");
      out.textContent = value;
    });
    modal("Set shortcut", box, [
      { label: "Clear", onClick: () => resolve("") },
      { label: "Cancel", onClick: () => resolve(null) },
      { label: "OK", primary: true, onClick: () => resolve(value) },
    ]);
    setTimeout(() => box.focus(), 10);
  });
}

// ---------- User Defined Language ----------
function udlDialog() {
  const udls = [...app.settings.udls];
  const sel = h("select", {}) as HTMLSelectElement;
  const holder = h("div", {});
  let form: ReturnType<typeof formFields> | null = null;
  const fieldsFor = (u?: UDL): Field[] => [
    { name: "name", label: "Name", value: u?.name || "" },
    { name: "extensions", label: "Extensions", value: u?.extensions || "", hint: "space separated, e.g. foo bar" },
    { name: "ignoreCase", label: "Ignore case", type: "checkbox", value: u?.ignoreCase },
    { name: "k1", label: "Keywords 1", type: "textarea", value: u?.keywords[0] || "" },
    { name: "k2", label: "Keywords 2", type: "textarea", value: u?.keywords[1] || "" },
    { name: "k3", label: "Keywords 3", type: "textarea", value: u?.keywords[2] || "" },
    { name: "k4", label: "Keywords 4", type: "textarea", value: u?.keywords[3] || "" },
    { name: "lineComment", label: "Line comment", value: u?.lineComment ?? "//" },
    { name: "blockOpen", label: "Block comment open", value: u?.blockOpen ?? "/*" },
    { name: "blockClose", label: "Block comment close", value: u?.blockClose ?? "*/" },
    { name: "stringDelims", label: "String delimiters", value: u?.stringDelims ?? "\" '" },
    { name: "operators", label: "Operators", value: u?.operators ?? "+ - * / = < > ! & | ( ) { } [ ] ; ," },
    { name: "numbers", label: "Highlight numbers", type: "checkbox", value: u ? u.numbers : true },
  ];
  const load = () => {
    const u = udls[Number(sel.value)];
    form = formFields(fieldsFor(u));
    holder.replaceChildren(form.el);
  };
  const refreshSel = (idx = -1) => {
    sel.replaceChildren(h("option", { value: "-1" }, "(New language)"), ...udls.map((u, i) => h("option", { value: String(i), selected: i === idx }, u.name)));
    sel.value = String(idx);
    load();
  };
  sel.addEventListener("change", load);
  refreshSel(udls.length ? 0 : -1);
  const body = h("div", { class: "udl" }, h("div", { class: "form-row" }, h("span", { class: "form-label" }, "User language"), sel,
    h("button", { onclick: () => { const i = Number(sel.value); if (i >= 0) { udls.splice(i, 1); refreshSel(udls.length ? 0 : -1); } } }, "Remove")), holder);
  modal("User Defined Language", body, [
    { label: "Close", onClick: async () => { await app.setSettings({ udls }); app.publishLanguages(); } },
    {
      label: "Save Language", primary: true, onClick: async () => {
        const v = form!.values();
        if (!v.name) { npp.message({ type: "warning", message: "Give the language a name." }); return false; }
        const u: UDL = { name: v.name, extensions: v.extensions, ignoreCase: v.ignoreCase, keywords: [v.k1, v.k2, v.k3, v.k4], lineComment: v.lineComment, blockOpen: v.blockOpen, blockClose: v.blockClose, stringDelims: v.stringDelims, operators: v.operators, numbers: v.numbers };
        const i = Number(sel.value);
        if (i >= 0) udls[i] = u; else udls.push(u);
        await app.setSettings({ udls });
        app.publishLanguages();
        const d = app.current();
        if (d && (d.lang === "udl:" + u.name || (d.path && u.extensions.split(/\s+/).includes((d.path.split(".").pop() || "").toLowerCase())))) await app.applyLanguage(d, "udl:" + u.name);
        app.flash(`Saved language "${u.name}"`);
        refreshSel(i >= 0 ? i : udls.length - 1);
        return false;
      },
    },
  ], true);
}

// ---------- Hash tools ----------
async function hashGenerate(algo: string) {
  const input = h("textarea", { rows: "6", spellcheck: "false", class: "no-enter" }) as HTMLTextAreaElement;
  const perLine = h("input", { type: "checkbox" }) as HTMLInputElement;
  const out = h("textarea", { rows: "6", readonly: true, spellcheck: "false" }) as HTMLTextAreaElement;
  const update = async () => {
    if (perLine.checked) out.value = (await Promise.all(input.value.split("\n").map((l) => npp.hash(algo, l)))).join("\n");
    else out.value = await npp.hash(algo, input.value);
  };
  input.addEventListener("input", update);
  perLine.addEventListener("change", update);
  update();
  modal(`Generate ${algo} digest`, h("div", { class: "form" }, h("label", {}, "Text:"), input, h("label", { class: "chk" }, perLine, "Treat each line as a separate string"), h("label", {}, `${algo}:`), out), [
    { label: "Copy to Clipboard", onClick: () => { npp.clipboardWrite(out.value); return false; } },
    { label: "Close", primary: true, onClick: () => {} },
  ], true);
}

async function hashFiles(algo: string) {
  const files = await npp.openDialog({ multi: true });
  if (!files.length) return;
  const res = await npp.hashFiles(algo, files);
  const text = res.map((r: any) => `${r.hash}  ${r.path}`).join("\n");
  const out = h("textarea", { rows: "10", readonly: true, spellcheck: "false" }, text);
  modal(`${algo} of files`, out, [
    { label: "Copy to Clipboard", onClick: () => { npp.clipboardWrite(text); return false; } },
    { label: "Close", primary: true, onClick: () => {} },
  ], true);
}

async function hashSelection(algo: string) {
  const v = app.view();
  const m = v.state.selection.main;
  if (m.empty) { app.flash("Select some text first"); return; }
  const hash = await npp.hash(algo, v.state.sliceDoc(m.from, m.to));
  npp.clipboardWrite(hash);
  app.flash(`${algo} copied: ${hash.slice(0, 16)}…`);
}

// ---------- Run ----------
function expandVars(cmd: string): string {
  const d = app.current();
  const v = app.view();
  const st = v.state;
  const path = d?.path || "";
  const name = path ? basename(path) : d?.title || "";
  const dot = name.lastIndexOf(".");
  const word = app.wordAtCursor()?.text || "";
  const vars: Record<string, string> = {
    FULL_CURRENT_PATH: path, CURRENT_DIRECTORY: path ? path.slice(0, path.lastIndexOf("/")) : "", FILE_NAME: name,
    NAME_PART: dot > 0 ? name.slice(0, dot) : name, EXT_PART: dot > 0 ? name.slice(dot) : "", CURRENT_WORD: word,
    CURRENT_LINE: String(st.doc.lineAt(st.selection.main.head).number), CURRENT_COLUMN: String(st.selection.main.head - st.doc.lineAt(st.selection.main.head).from + 1),
    CURRENT_LINESTR: st.doc.lineAt(st.selection.main.head).text, SELECTION: st.sliceDoc(st.selection.main.from, st.selection.main.to),
  };
  return cmd.replace(/\$\((\w+)\)/g, (m, k) => (k in vars ? (/[\s'"$]/.test(vars[k]) && !/^".*"$/.test(m) ? `'${vars[k].replace(/'/g, "'\\''")}'` : vars[k]) : m));
}

async function runDialog() {
  const last = (app as any)._lastRun || "";
  const r = await prompt("Run…", [
    { name: "cmd", label: "The program to run", value: last, hint: "Variables: $(FULL_CURRENT_PATH) $(CURRENT_DIRECTORY) $(FILE_NAME) $(NAME_PART) $(EXT_PART) $(CURRENT_WORD) $(CURRENT_LINE) $(SELECTION)" },
    { name: "save", label: "Save this command as (name, optional)" },
  ], "Run");
  if (!r || !r.cmd) return;
  (app as any)._lastRun = r.cmd;
  if (r.save) {
    await app.setSettings({ runCommands: [...app.settings.runCommands, { name: r.save, command: r.cmd }] });
    app.publishRunCommands();
  }
  const d = app.current();
  if (d && app.isDirty(d) && d.path) await app.saveDoc(d);
  runCommand(expandVars(r.cmd), d?.path ? d.path.slice(0, d.path.lastIndexOf("/")) : undefined);
}

// ---------- Windows list ----------
function windowsDialog() {
  const rows: { d: Doc; pane: number }[] = [];
  app.panes.forEach((p) => p.docs.forEach((id) => rows.push({ d: app.docs.get(id)!, pane: p.idx })));
  const selected = new Set<string>();
  const table = h("table", { class: "windows" });
  let sortKey = "", asc = true;
  const draw = () => {
    if (sortKey) rows.sort((a, b) => {
      const k = (r: typeof a) => sortKey === "name" ? app.displayName(r.d) : sortKey === "path" ? r.d.path || "" : sortKey === "type" ? r.d.lang : app.docText(r.d).length;
      const x = k(a), y = k(b);
      return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1);
    });
    const th = (k: string, l: string) => h("th", { onclick: () => { asc = sortKey === k ? !asc : true; sortKey = k; draw(); } }, l);
    table.replaceChildren(h("tr", {}, th("name", "Name"), th("path", "Path"), th("type", "Type"), th("size", "Size")),
      ...rows.map((r) => {
        const tr = h("tr", { class: selected.has(r.d.id) ? "sel" : "" }, h("td", {}, (app.isDirty(r.d) ? "*" : "") + app.displayName(r.d)), h("td", {}, r.d.path || ""), h("td", {}, r.d.lang), h("td", {}, String(app.docText(r.d).length)));
        tr.addEventListener("click", (e) => { if (!e.metaKey && !e.shiftKey) selected.clear(); if (selected.has(r.d.id)) selected.delete(r.d.id); else selected.add(r.d.id); draw(); });
        tr.addEventListener("dblclick", () => { app.activate(r.d.id, r.pane); close(); });
        return tr;
      }));
  };
  draw();
  const close = modal("Windows", h("div", { class: "scroll" }, table), [
    { label: "Sort Tabs", onClick: () => { for (const p of app.panes) { p.docs = rows.filter((r) => r.pane === p.idx).map((r) => r.d.id); app.renderTabs(p); } return false; } },
    { label: "Save", onClick: async () => { for (const id of selected) await app.saveDoc(app.docs.get(id)!); draw(); return false; } },
    { label: "Close Window(s)", onClick: async () => { await app.closeMany([...selected]); return true; } },
    { label: "Activate", primary: true, onClick: () => { const id = [...selected][0]; const r = rows.find((x) => x.d.id === id); if (r) app.activate(r.d.id, r.pane); } },
  ], true);
}

// ---------- Compare ----------
let mergeView: MergeView | null = null;
function compare(aName: string, a: string, bName: string, b: string) {
  closeCompare();
  const th = app.theme();
  const ext = [EditorView.editable.of(false), EditorState.readOnly.of(true), editorTheme(th, app.settings.fontFamily, app.settings.fontSize + app.settings.zoom), EditorView.lineWrapping];
  const host = h("div", { class: "compare-host" });
  const bar = h("div", { class: "compare-bar" },
    h("span", { class: "cmp-a" }, aName), h("span", { class: "cmp-b" }, bName),
    h("button", { onclick: () => closeCompare() }, "Close Compare"),
  );
  const overlay = h("div", { class: "compare-overlay", id: "compare-overlay" }, bar, host);
  $("#editor-area").append(overlay);
  mergeView = new MergeView({ a: { doc: a, extensions: ext }, b: { doc: b, extensions: ext }, parent: host, highlightChanges: true, gutter: true, collapseUnchanged: { margin: 3, minSize: 8 } });
}
function closeCompare() {
  mergeView?.destroy();
  mergeView = null;
  document.getElementById("compare-overlay")?.remove();
}

async function compareOther() {
  const d = app.current();
  if (!d) return;
  const other = app.panes[1 - app.activePane];
  let od = other.active ? app.docs.get(other.active) : null;
  if (!od || od === d) {
    const p = app.pane();
    const i = p.docs.indexOf(d.id);
    od = app.docs.get(p.docs[(i + 1) % p.docs.length]) || null;
  }
  if (!od || od === d) { app.flash("Open a second document to compare"); return; }
  compare(app.displayName(d), app.docText(d).toString(), app.displayName(od), app.docText(od).toString());
}

// ---------- Macros UI ----------
async function saveMacro(steps: any[]) {
  if (!steps.length) { app.flash("Nothing recorded yet"); return; }
  const r = await prompt("Save Current Recorded Macro", [{ name: "name", label: "Name", value: `Macro ${app.settings.macros.length + 1}` }]);
  if (!r || !r.name) return;
  await app.setSettings({ macros: [...app.settings.macros, { name: r.name, steps }] });
  app.publishMacros();
}

async function runMultiple(play: (steps: any[]) => void, current: any[]) {
  const opts: [string, string][] = [["-1", "Current recorded macro"], ...app.settings.macros.map((m, i) => [String(i), m.name] as [string, string])];
  const r = await prompt("Run a Macro Multiple Times", [
    { name: "macro", label: "Macro to run", type: "select", options: opts, value: "-1" },
    { name: "mode", label: "Run", type: "select", options: [["times", "Run N times"], ["eof", "Run until the end of file"]], value: "times" },
    { name: "times", label: "Times", type: "number", value: "1" },
  ], "Run");
  if (!r) return;
  const steps = r.macro === "-1" ? current : app.settings.macros[Number(r.macro)].steps;
  if (!steps.length) { app.flash("No macro recorded"); return; }
  const v = app.view();
  if (r.mode === "eof") {
    let guard = 0;
    while (guard++ < 100000) {
      const before = v.state.selection.main.head;
      play(steps);
      const after = v.state.selection.main.head;
      if (after >= v.state.doc.length || after === before) break;
    }
  } else for (let i = 0; i < Math.max(1, Number(r.times)); i++) play(steps);
}

async function manageMacros() {
  if (!app.settings.macros.length) { app.flash("No saved macros"); return; }
  const r = await prompt("Delete Saved Macros", app.settings.macros.map((m, i) => ({ name: String(i), label: m.name, type: "checkbox" as const, value: false })), "Delete Checked");
  if (!r) return;
  await app.setSettings({ macros: app.settings.macros.filter((_m, i) => !r[String(i)]) });
  app.publishMacros();
}

export function initDialogs(macroApi: { steps: () => any[]; play: (s: any[]) => void }) {
  app.register("search.goto", gotoDialog);
  app.register("edit.columnEditor", columnEditor);
  app.register("settings.preferences", () => preferences());
  app.register("settings.style", () => preferences("style"));
  app.register("settings.claude", () => preferences("claude"));
  app.register("claude.settings", () => preferences("claude"));
  app.register("settings.shortcuts", shortcutMapper);
  app.register("settings.udl", udlDialog);
  app.register("hash.generate.", (id) => hashGenerate(id.split(".")[2]));
  app.register("hash.files.", (id) => hashFiles(id.split(".")[2]));
  app.register("hash.selection.", (id) => hashSelection(id.split(".")[2]));
  app.register("run.run", runDialog);
  app.register("run.saved.", (id) => { const c = app.settings.runCommands[Number(id.split(".")[2])]; if (c) { const d = app.current(); runCommand(expandVars(c.command), d?.path ? d.path.slice(0, d.path.lastIndexOf("/")) : undefined); } });
  app.register("window.list", windowsDialog);
  app.register("plugin.compareOther", compareOther);
  app.register("plugin.compareSaved", () => { const d = app.current(); if (d) compare(`${app.displayName(d)} (last save)`, d.savedDoc.toString(), `${app.displayName(d)} (current)`, app.docText(d).toString()); });
  app.register("plugin.compareClipboard", async () => { const d = app.current(); if (d) compare(app.displayName(d), app.docText(d).toString(), "Clipboard", await npp.clipboardRead()); });
  app.register("plugin.compareClose", closeCompare);
  app.register("macro.save", () => saveMacro(macroApi.steps()));
  app.register("macro.runMultiple", () => runMultiple(macroApi.play, macroApi.steps()));
  app.register("macro.manage", manageMacros);
}

export { compare, closeCompare, expandVars };
void DEFAULTS; void NORMAL_TEXT; void EditorSelection;
export type { Settings };
