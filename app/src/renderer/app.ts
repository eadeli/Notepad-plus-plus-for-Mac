import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, dropCursor, rectangularSelection, crosshairCursor, highlightSpecialChars, highlightWhitespace, highlightTrailingWhitespace, scrollPastEnd } from "@codemirror/view";
import { EditorState, Compartment, Extension, Text, Transaction, Annotation, EditorSelection, ChangeSpec } from "@codemirror/state";
import { history, isolateHistory, defaultKeymap, historyKeymap, indentWithTab, undo, redo, indentMore, indentLess, copyLineDown, deleteLine, moveLineUp, moveLineDown, toggleComment, lineComment, lineUncomment, toggleBlockComment, insertBlankLine, selectAll, cursorMatchingBracket, selectParentSyntax } from "@codemirror/commands";
import { foldGutter, foldKeymap, indentOnInput, bracketMatching, foldAll, unfoldAll, foldCode, unfoldCode, foldEffect, unfoldEffect, foldable, foldedRanges, indentUnit } from "@codemirror/language";
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeAnyWord, startCompletion } from "@codemirror/autocomplete";
import { highlightSelectionMatches } from "@codemirror/search";
import { showMinimap } from "@replit/codemirror-minimap";

import { npp, h, $, basename, dirname, extname, escapeHtml } from "./api";
import { THEMES, editorTheme, applyChrome, TAB_COLORS } from "./themes";
import { allLanguageNames, detectLanguage, loadLanguage, NORMAL_TEXT, UDL } from "./languages";
import { marksField, addMarks, clearMarks, markedRanges, bookmarkGutter, bookmarksField, toggleBookmark, setBookmarks, bookmarkLines, showEolPlugin, eolLabel, indentGuidePlugin, overwrite, overwriteHandler, highlightField } from "./extensions";
import { convertCase, lineOp, tabsToSpaces, spacesToTabs, jsonOp, xmlFormat, xmlMinify, xmlCheck, mimeOp, textSummary } from "./textops";
import { ENCODINGS } from "../shared/commands";
import { buildRegex, findAll } from "../shared/search";
import type { FindDialog } from "./find";

export type Eol = "crlf" | "lf" | "cr";

export interface Doc {
  id: string;
  path: string | null;
  title: string;
  untitledN?: number;
  encoding: string;
  eol: Eol;
  lang: string;
  savedDoc: Text;
  states: (EditorState | null)[];
  scroll: number[];
  readOnly: boolean;
  sysReadOnly: boolean;
  pinned: boolean;
  color: number;
  monitoring: boolean;
  mtime: number;
  created: number;
  langExt?: Extension;
  lastAccess: number;
}

interface Pane {
  idx: number;
  el: HTMLElement;
  tabbar: HTMLElement;
  host: HTMLElement;
  view: EditorView;
  docs: string[];
  active: string | null;
}

export const DEFAULTS = {
  theme: 0,
  fontFamily: '"SF Mono", Menlo, Monaco, "Courier New", monospace',
  fontSize: 13,
  zoom: 0,
  tabSize: 4,
  useSpaces: false,
  wordWrap: false,
  lineNumbers: true,
  highlightLine: true,
  showSpaces: false,
  showEol: false,
  indentGuide: true,
  docMap: false,
  foldMargin: true,
  autoComplete: true,
  autoCloseBrackets: true,
  smartHighlight: true,
  edgeColumn: 0,
  newDocEncoding: "utf-8",
  newDocEol: "lf" as Eol,
  newDocLang: NORMAL_TEXT,
  recentMax: 15,
  autoReload: true,
  restoreSession: true,
  backupInterval: 7,
  toolbar: true,
  statusbar: true,
  rtl: false,
  doubleClickCloseTab: false,
  tabCloseButton: true,
  scrollPastEnd: false,
  syncV: false,
  syncH: false,
  sidebar: "" as string,
  claudeOpen: false,
  bottomOpen: "" as string,
  claudeModel: "claude-opus-5-5",
  claudeEffort: "high",
  claudeEdit: false,
  claudeContext: "selection",
  udls: [] as UDL[],
  macros: [] as { name: string; steps: any[] }[],
  runCommands: [] as { name: string; command: string }[],
  recent: [] as string[],
  findHistory: [] as string[],
  replaceHistory: [] as string[],
  shortcuts: {} as Record<string, string>,
  workspaceRoots: [] as string[],
  dateFormat: "",
};
export type Settings = typeof DEFAULTS;

const syncAnno = Annotation.define<boolean>();

export class App {
  settings: Settings = { ...DEFAULTS };
  docs = new Map<string, Doc>();
  panes: Pane[] = [];
  activePane = 0;
  untitledCounter = 0;
  docSeq = 0;
  comp = {
    lang: new Compartment(), theme: new Compartment(), wrap: new Compartment(), lineNumbers: new Compartment(), activeLine: new Compartment(),
    spaces: new Compartment(), eol: new Compartment(), eolLabel: new Compartment(), indentGuide: new Compartment(), tabSize: new Compartment(),
    readOnly: new Compartment(), minimap: new Compartment(), fold: new Compartment(), complete: new Compartment(), brackets: new Compartment(),
    smart: new Compartment(), edge: new Compartment(), dir: new Compartment(), pastEnd: new Compartment(),
  };
  find!: FindDialog;
  onDocsChanged: (() => void)[] = [];
  onActiveChanged: (() => void)[] = [];
  beginSelectAnchor: number | null = null;
  distractionFree = false;
  commandHook: ((id: string) => void) | null = null;
  handlers: Record<string, (id: string) => unknown> = {};

  // ---------- startup ----------
  async init() {
    const stored = await npp.getSettings();
    this.settings = { ...DEFAULTS, ...stored };
    applyChrome(this.theme());
    this.panes = [this.createPane(0), this.createPane(1)];
    this.layoutPanes();
    this.publishLanguages();
    this.publishRecent();
    this.publishMacros();
    this.publishRunCommands();
    this.syncMenuState();

    npp.on("command", (id: string) => this.run(id));
    npp.on("open-paths", (paths: string[]) => paths.forEach((p) => this.openPath(p)));
    npp.on("file-changed", (p: string) => this.onFileChanged(p));
    npp.on("window-focus", () => this.checkAllFilesOnDisk());
    npp.on("before-close", () => this.beforeClose());

    window.addEventListener("dragover", (e) => { e.preventDefault(); });
    window.addEventListener("drop", (e) => {
      e.preventDefault();
      for (const f of Array.from(e.dataTransfer?.files || [])) {
        const p = npp.pathForFile(f);
        if (p) this.openPath(p);
      }
    });

    const info = await npp.ready();
    if (this.settings.restoreSession) await this.restoreSession();
    for (const f of info.files) await this.openPath(f);
    if (!this.allDocs().length) this.newDoc();
    setInterval(() => this.saveSession(), Math.max(3, this.settings.backupInterval) * 1000);
  }

  theme() { return THEMES[this.settings.theme] || THEMES[0]; }

  async setSettings(patch: Partial<Settings>) {
    Object.assign(this.settings, patch);
    await npp.setSettings(patch as any);
  }

  // ---------- panes & editor ----------
  createPane(idx: number): Pane {
    const tabbar = h("div", { class: "tabbar" });
    const host = h("div", { class: "editor-host" });
    const el = h("div", { class: "pane", "data-pane": String(idx) }, tabbar, host);
    $("#panes").append(el);
    if (idx === 1) $("#panes").insertBefore(h("div", { class: "splitter", id: "pane-splitter" }), el);
    const pane: Pane = { idx, el, tabbar, host, docs: [], active: null, view: null as any };
    pane.view = new EditorView({
      state: EditorState.create({ doc: "" }),
      parent: host,
      dispatchTransactions: (trs, view) => this.dispatch(pane, trs, view),
    });
    pane.view.dom.addEventListener("focusin", () => { if (this.activePane !== idx) { this.activePane = idx; this.activeChanged(); } });
    tabbar.addEventListener("dblclick", (e) => { if (e.target === tabbar) { this.activePane = idx; this.newDoc(); } });
    tabbar.addEventListener("dragover", (e) => e.preventDefault());
    tabbar.addEventListener("drop", (e) => {
      const id = e.dataTransfer?.getData("npp/doc");
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      const from = Number(e.dataTransfer?.getData("npp/pane"));
      if (from !== idx) this.moveDocToPane(id, from, idx);
    });
    pane.view.scrollDOM.addEventListener("scroll", () => this.syncScroll(idx));
    return pane;
  }

  layoutPanes() {
    const second = this.panes[1].docs.length > 0;
    this.panes[1].el.classList.toggle("hidden", !second);
    $("#pane-splitter").classList.toggle("hidden", !second);
  }

  baseExtensions(doc: Doc): Extension[] {
    const s = this.settings;
    const th = this.theme();
    return [
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLineGutter(),
      bookmarkGutter,
      marksField,
      highlightField,
      overwriteHandler,
      keymap.of([...closeBracketsKeymap, ...defaultKeymap.filter((k) => k.key !== "Mod-Enter" && k.key !== "Mod-i"), ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
      this.comp.lang.of(doc.langExt || []),
      this.comp.theme.of(editorTheme(th, s.fontFamily, s.fontSize + s.zoom)),
      this.comp.wrap.of(s.wordWrap ? EditorView.lineWrapping : []),
      this.comp.lineNumbers.of(s.lineNumbers ? lineNumbers() : []),
      this.comp.activeLine.of(s.highlightLine ? highlightActiveLine() : []),
      this.comp.spaces.of(s.showSpaces ? [highlightWhitespace(), highlightTrailingWhitespace()] : []),
      this.comp.eol.of(s.showEol ? showEolPlugin : []),
      this.comp.eolLabel.of(eolLabel.of(doc.eol === "crlf" ? "CRLF" : doc.eol === "cr" ? "CR" : "LF")),
      this.comp.indentGuide.of(s.indentGuide ? indentGuidePlugin : []),
      this.comp.tabSize.of([EditorState.tabSize.of(s.tabSize), indentUnit.of(s.useSpaces ? " ".repeat(s.tabSize) : "\t")]),
      this.comp.readOnly.of(EditorState.readOnly.of(doc.readOnly || doc.monitoring)),
      this.comp.minimap.of(s.docMap ? showMinimap.compute(["doc"], () => ({ create: () => ({ dom: document.createElement("div") }), displayText: "blocks", showOverlay: "always" })) : []),
      this.comp.fold.of(s.foldMargin ? foldGutter() : []),
      this.comp.complete.of(s.autoComplete ? [autocompletion({ activateOnTyping: true }), EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }])] : autocompletion({ activateOnTyping: false })),
      this.comp.brackets.of(s.autoCloseBrackets ? closeBrackets() : []),
      this.comp.smart.of(s.smartHighlight ? highlightSelectionMatches({ wholeWords: true, minSelectionLength: 1, highlightWordAroundCursor: false }) : []),
      this.comp.edge.of(this.edgeExt()),
      this.comp.dir.of(s.rtl ? EditorView.contentAttributes.of({ dir: "rtl" }) : []),
      this.comp.pastEnd.of(s.scrollPastEnd ? scrollPastEnd() : []),
    ];
  }

  edgeExt(): Extension {
    const n = this.settings.edgeColumn;
    if (!n) return [];
    const c = this.theme().dark ? "#ffffff30" : "#00000030";
    return EditorView.theme({ ".cm-content": { backgroundImage: `linear-gradient(90deg, transparent calc(${n}ch + 6px), ${c} calc(${n}ch + 6px), ${c} calc(${n}ch + 7px), transparent calc(${n}ch + 7px))` } });
  }

  // Reconfigure every compartment of a state to the current settings.
  reconfigureEffects(doc: Doc) {
    const ext = this.baseExtensions(doc);
    const c = this.comp;
    const order = [c.lang, c.theme, c.wrap, c.lineNumbers, c.activeLine, c.spaces, c.eol, c.eolLabel, c.indentGuide, c.tabSize, c.readOnly, c.minimap, c.fold, c.complete, c.brackets, c.smart, c.edge, c.dir, c.pastEnd];
    // baseExtensions returns compartment.of(...) values: extract inner by rebuilding.
    return order.map((comp) => {
      const found = ext.find((e: any) => e && e.compartment === comp) as any;
      return comp.reconfigure(found ? found.inner : []);
    });
  }

  refreshAllEditors() {
    applyChrome(this.theme());
    for (const d of this.docs.values()) {
      d.states = d.states.map((st) => (st ? st.update({ effects: this.reconfigureEffects(d), annotations: [Transaction.addToHistory.of(false)] }).state : st));
    }
    for (const p of this.panes) {
      if (!p.active) continue;
      const d = this.docs.get(p.active)!;
      p.view.dispatch({ effects: this.reconfigureEffects(d) });
    }
    this.renderAllTabs();
  }

  refreshDocConfig(d: Doc) {
    for (const p of this.panes) {
      if (p.active === d.id) p.view.dispatch({ effects: this.reconfigureEffects(d) });
      else if (d.states[p.idx]) d.states[p.idx] = d.states[p.idx]!.update({ effects: this.reconfigureEffects(d) }).state;
    }
  }

  dispatch(pane: Pane, trs: readonly Transaction[], view: EditorView) {
    view.update(trs);
    const doc = pane.active ? this.docs.get(pane.active) : null;
    if (!doc) return;
    doc.states[pane.idx] = view.state;
    const changed = trs.some((t) => t.docChanged);
    if (changed) {
      // Mirror edits into the clone of this document in the other view.
      const other = this.panes[1 - pane.idx];
      for (const tr of trs) {
        if (!tr.docChanged || tr.annotation(syncAnno)) continue;
        if (other.active === doc.id) other.view.dispatch({ changes: tr.changes, annotations: [syncAnno.of(true), Transaction.addToHistory.of(false)] });
        else if (doc.states[other.idx]) doc.states[other.idx] = doc.states[other.idx]!.update({ changes: tr.changes, annotations: [syncAnno.of(true), Transaction.addToHistory.of(false)] }).state;
      }
      for (const tr of trs) if (!tr.annotation(syncAnno)) this.recordEdit?.(tr);
      this.markDirty(doc);
    }
    if (this.activePane === pane.idx) this.updateStatus();
  }

  recordEdit: ((tr: Transaction) => void) | null = null;

  stateFor(doc: Doc, paneIdx: number): EditorState {
    let st = doc.states[paneIdx];
    if (!st) {
      const src = doc.states.find((s) => s) ;
      st = EditorState.create({ doc: src ? src.doc : doc.savedDoc, extensions: this.baseExtensions(doc) });
      doc.states[paneIdx] = st;
    }
    return st;
  }

  // ---------- document helpers ----------
  allDocs(): Doc[] { return [...this.docs.values()]; }
  pane(): Pane { return this.panes[this.activePane]; }
  view(): EditorView { return this.pane().view; }
  current(): Doc | null { const p = this.pane(); return p.active ? this.docs.get(p.active) || null : null; }
  docText(d: Doc): Text { const st = d.states.find((s) => s); return st ? st.doc : d.savedDoc; }
  isDirty(d: Doc): boolean { return !this.docText(d).eq(d.savedDoc) || (!d.path && this.docText(d).length > 0 && false); }
  liveState(d: Doc): EditorState {
    for (const p of this.panes) if (p.active === d.id) return p.view.state;
    return this.stateFor(d, this.panes.find((p) => p.docs.includes(d.id))?.idx ?? 0);
  }
  viewFor(d: Doc): EditorView | null {
    for (const p of this.panes) if (p.active === d.id) return p.view;
    return null;
  }

  displayName(d: Doc) { return d.path ? basename(d.path) : d.title; }

  newDoc(content = "", name?: string): Doc {
    const n = ++this.untitledCounter;
    const d = this.makeDoc({ path: null, title: name || `new ${n}`, untitledN: n, text: content, encoding: this.settings.newDocEncoding, eol: this.settings.newDocEol });
    d.lang = name ? detectLanguage(name, this.settings.udls) : this.settings.newDocLang;
    this.addToPane(d, this.activePane);
    this.applyLanguage(d, d.lang);
    if (content) {
      // A new doc with content (e.g. from Claude) starts dirty.
      d.savedDoc = Text.of([""]);
      this.markDirty(d);
    }
    return d;
  }

  makeDoc(o: { path: string | null; title: string; untitledN?: number; text: string; encoding: string; eol: Eol; mtime?: number; readOnly?: boolean }): Doc {
    const id = "d" + ++this.docSeq;
    const text = Text.of(o.text.split(/\r\n|\r|\n/));
    const d: Doc = {
      id, path: o.path, title: o.title, untitledN: o.untitledN, encoding: o.encoding, eol: o.eol, lang: NORMAL_TEXT,
      savedDoc: text, states: [null, null], scroll: [0, 0], readOnly: false, sysReadOnly: !!o.readOnly, pinned: false, color: 0,
      monitoring: false, mtime: o.mtime || 0, created: Date.now(), lastAccess: Date.now(),
    };
    this.docs.set(id, d);
    return d;
  }

  addToPane(d: Doc, paneIdx: number, activate = true) {
    const p = this.panes[paneIdx];
    if (!p.docs.includes(d.id)) {
      const i = p.active ? p.docs.indexOf(p.active) + 1 : p.docs.length;
      p.docs.splice(i, 0, d.id);
    }
    if (activate) this.activate(d.id, paneIdx);
    else this.renderTabs(p);
    this.layoutPanes();
    this.docsChanged();
  }

  activate(docId: string, paneIdx = this.activePane, focus = true) {
    const p = this.panes[paneIdx];
    const d = this.docs.get(docId);
    if (!d) return;
    if (p.active && p.active !== docId) {
      const prev = this.docs.get(p.active);
      if (prev) { prev.states[paneIdx] = p.view.state; prev.scroll[paneIdx] = p.view.scrollDOM.scrollTop; }
    }
    p.active = docId;
    d.lastAccess = Date.now();
    const st = this.stateFor(d, paneIdx);
    p.view.setState(st);
    p.view.dispatch({ effects: this.reconfigureEffects(d) });
    requestAnimationFrame(() => { p.view.scrollDOM.scrollTop = d.scroll[paneIdx] || 0; });
    this.activePane = paneIdx;
    this.renderTabs(p);
    if (focus) p.view.focus();
    this.activeChanged();
  }

  activeChanged() {
    this.updateStatus();
    this.updateTitle();
    this.syncMenuState();
    this.onActiveChanged.forEach((f) => f());
    for (const p of this.panes) p.el.classList.toggle("active-pane", p.idx === this.activePane);
  }

  docsChanged() {
    this.publishWindows();
    this.onDocsChanged.forEach((f) => f());
  }

  markDirty(d: Doc) {
    this.renderAllTabs();
    this.updateTitle();
    this.onDocsChanged.forEach((f) => f());
  }

  updateTitle() {
    const d = this.current();
    if (!d) return;
    const dirty = this.isDirty(d);
    const name = d.path || d.title;
    npp.windowToggle("title", `${dirty ? "*" : ""}${name} - Notepad++ Mac`);
    npp.windowEdited(dirty, d.path || "");
  }

  // ---------- tabs ----------
  renderAllTabs() { this.panes.forEach((p) => this.renderTabs(p)); }

  renderTabs(p: Pane) {
    const s = this.settings;
    p.tabbar.replaceChildren(
      ...p.docs.map((id) => {
        const d = this.docs.get(id)!;
        const dirty = this.isDirty(d);
        const icon = d.readOnly || d.sysReadOnly ? "🔒" : d.monitoring ? "👁" : "";
        const tab = h("div", {
          class: `tab${id === p.active ? " active" : ""}${dirty ? " dirty" : ""}${d.pinned ? " pinned" : ""}`,
          draggable: "true",
          title: d.path || `${d.title} (created ${new Date(d.created).toLocaleString()})`,
          style: d.color ? { borderTop: `3px solid ${TAB_COLORS[d.color]}` } : undefined,
        },
          h("span", { class: `tab-state ${dirty ? "unsaved" : "saved"}` }, icon || ""),
          h("span", { class: "tab-name" }, this.displayName(d)),
          d.pinned ? h("span", { class: "tab-pin", title: "Unpin", onclick: (e: Event) => { e.stopPropagation(); d.pinned = false; this.renderTabs(p); } }, "📌") : null,
          s.tabCloseButton ? h("span", { class: "tab-close", title: "Close", draggable: "false", onclick: (e: Event) => { e.stopPropagation(); e.preventDefault(); this.closeDoc(id, p.idx); } }, "×") : null,
        );
        tab.addEventListener("mousedown", (e) => {
          // Pressing on the close/pin buttons must not re-render the tab bar
          // (activate() rebuilds it), or the button is gone before "click" fires.
          if (e.button === 0 && (e.target as Element).closest?.(".tab-close, .tab-pin")) { e.preventDefault(); return; }
          if (e.button === 1) { e.preventDefault(); this.closeDoc(id, p.idx); }
          else if (e.button === 0) this.activate(id, p.idx);
        });
        tab.addEventListener("dblclick", () => { if (s.doubleClickCloseTab) this.closeDoc(id, p.idx); });
        tab.addEventListener("contextmenu", (e) => { e.preventDefault(); this.activate(id, p.idx); this.tabMenu(d, p); });
        tab.addEventListener("dragstart", (e) => { e.dataTransfer!.setData("npp/doc", id); e.dataTransfer!.setData("npp/pane", String(p.idx)); });
        tab.addEventListener("dragover", (e) => e.preventDefault());
        tab.addEventListener("drop", (e) => {
          const from = e.dataTransfer?.getData("npp/doc");
          const fromPane = Number(e.dataTransfer?.getData("npp/pane"));
          if (!from) return;
          e.preventDefault(); e.stopPropagation();
          if (fromPane !== p.idx) { this.moveDocToPane(from, fromPane, p.idx); return; }
          const a = p.docs.indexOf(from), b = p.docs.indexOf(id);
          p.docs.splice(a, 1);
          p.docs.splice(b, 0, from);
          this.renderTabs(p);
          this.docsChanged();
        });
        return tab;
      }),
    );
    p.tabbar.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  async tabMenu(d: Doc, p: Pane) {
    const items = [
      { id: "file.close", label: "Close" },
      { label: "Close Multiple Tabs", submenu: [
        { id: "file.closeAllButThis", label: "Close All BUT This" },
        { id: "file.closeAllButPinned", label: "Close All BUT Pinned" },
        { id: "file.closeAllLeft", label: "Close All to the Left" },
        { id: "file.closeAllRight", label: "Close All to the Right" },
        { id: "file.closeUnchanged", label: "Close All Unchanged" },
      ] },
      { id: "tab.pin", label: d.pinned ? "Unpin Tab" : "Pin Tab" },
      { type: "separator" },
      { id: "file.save", label: "Save" },
      { id: "file.saveAs", label: "Save As…" },
      { id: "file.rename", label: "Rename…" },
      { id: "file.trash", label: "Move to Trash", enabled: !!d.path },
      { id: "file.reload", label: "Reload", enabled: !!d.path },
      { id: "file.print", label: "Print…" },
      { type: "separator" },
      { id: "edit.readOnly", label: "Read-Only", checked: d.readOnly },
      { type: "separator" },
      { label: "Open Into", submenu: [
        { id: "file.revealInFinder", label: "Reveal in Finder", enabled: !!d.path },
        { id: "file.openInTerminal", label: "Open in Terminal", enabled: !!d.path },
        { id: "file.openFolderAsWorkspace", label: "Containing Folder as Workspace", enabled: !!d.path },
        { id: "file.openDefaultViewer", label: "Open in Default Viewer", enabled: !!d.path },
      ] },
      { label: "Copy to Clipboard", submenu: [
        { id: "edit.copyFullPath", label: "Copy Full File Path" },
        { id: "edit.copyFileName", label: "Copy Filename" },
        { id: "edit.copyDirPath", label: "Copy Current Dir. Path" },
      ] },
      { label: "Move Document", submenu: [
        { id: "view.moveToStart", label: "Move to Start" },
        { id: "view.moveToEnd", label: "Move to End" },
        { id: "view.moveToOther", label: "Move to Other View" },
        { id: "view.cloneToOther", label: "Clone to Other View" },
      ] },
      { label: "Apply Color to Tab", submenu: [1, 2, 3, 4, 5].map((n) => ({ id: `tab.color${n}`, label: `Apply Color ${n}`, checked: d.color === n })).concat([{ id: "tab.color0", label: "Remove Color", checked: false }]) },
    ];
    const chosen = await npp.popup(items);
    if (chosen) this.run(chosen as string);
  }

  moveDocToPane(docId: string, from: number, to: number, clone = false) {
    const d = this.docs.get(docId)!;
    const src = this.panes[from];
    if (this.panes[to].docs.includes(docId)) { this.activate(docId, to); return; }
    if (!clone) {
      if (src.active === docId) d.states[from] = src.view.state;
      d.states[to] = d.states[from];
      d.states[from] = null;
      this.removeFromPane(docId, from);
    } else {
      d.states[to] = null; // fresh state with its own history, kept in sync
    }
    this.addToPane(d, to);
  }

  removeFromPane(docId: string, paneIdx: number) {
    const p = this.panes[paneIdx];
    const i = p.docs.indexOf(docId);
    if (i < 0) return;
    p.docs.splice(i, 1);
    if (p.active === docId) {
      p.active = null;
      const next = p.docs[Math.min(i, p.docs.length - 1)];
      if (next) this.activate(next, paneIdx, false);
      else {
        p.view.setState(EditorState.create({ doc: "" }));
        if (paneIdx === this.activePane && this.panes[1 - paneIdx].active) this.activePane = 1 - paneIdx;
      }
    }
    this.renderTabs(p);
    this.layoutPanes();
  }

  async closeDoc(docId: string, paneIdx = this.activePane, ask = true): Promise<boolean> {
    const d = this.docs.get(docId);
    if (!d) return true;
    const inOther = this.panes[1 - paneIdx].docs.includes(docId);
    if (!inOther && ask && this.isDirty(d)) {
      const r = await npp.message({ type: "warning", message: `Save file "${d.path || d.title}"?`, detail: "Your changes will be lost if you don't save them.", buttons: ["Save", "Don't Save", "Cancel"], defaultId: 0, cancelId: 2 });
      if (r === 2) return false;
      if (r === 0 && !(await this.saveDoc(d))) return false;
    }
    this.removeFromPane(docId, paneIdx);
    if (!inOther) {
      if (d.path) { npp.unwatch(d.path); this.addRecent(d.path); }
      this.docs.delete(docId);
    } else d.states[paneIdx] = null;
    if (!this.allDocs().length) this.newDoc();
    this.docsChanged();
    this.activeChanged();
    return true;
  }

  async closeMany(ids: string[]) {
    for (const id of ids) {
      const pIdx = this.panes.findIndex((p) => p.docs.includes(id));
      if (pIdx >= 0 && !(await this.closeDoc(id, pIdx))) return;
    }
  }

  // ---------- opening & saving ----------
  async openPath(p: string, opts: { pane?: number; line?: number } = {}): Promise<Doc | null> {
    for (const d of this.docs.values()) if (d.path === p) {
      const pi = this.panes.findIndex((x) => x.docs.includes(d.id));
      this.activate(d.id, pi >= 0 ? pi : this.activePane);
      if (opts.line) this.gotoLine(opts.line);
      return d;
    }
    const st = await npp.stat(p);
    if (!st.exists) {
      const r = await npp.message({ type: "question", message: `"${p}" doesn't exist. Create it?`, buttons: ["Create", "Cancel"], defaultId: 0, cancelId: 1 });
      if (r !== 0) return null;
      await npp.writeFile(p, "", this.settings.newDocEncoding);
    } else if (st.dir) {
      this.openWorkspace?.(p);
      return null;
    } else if (st.size > 200 * 1024 * 1024) {
      await npp.message({ type: "error", message: "File is too big to be opened (over 200 MB)." });
      return null;
    }
    let r;
    try { r = await npp.readFile(p); } catch (e: any) { await npp.message({ type: "error", message: `Can't open ${p}`, detail: String(e?.message || e) }); return null; }
    // Replace a single pristine "new 1" tab, like Notepad++
    const cur = this.current();
    const replaceBlank = cur && !cur.path && !this.isDirty(cur) && this.docText(cur).length === 0 && this.pane().docs.length === 1;
    const d = this.makeDoc({ path: p, title: basename(p), text: r.text, encoding: r.encoding, eol: r.eol, mtime: r.mtime, readOnly: r.readOnly });
    d.lang = detectLanguage(basename(p), this.settings.udls, r.text.slice(0, 200).split("\n")[0]);
    this.addToPane(d, opts.pane ?? this.activePane);
    if (replaceBlank && cur) this.closeDoc(cur.id, this.activePane, false);
    await this.applyLanguage(d, d.lang);
    npp.watch(p);
    this.addRecent(p);
    if (opts.line) this.gotoLine(opts.line);
    return d;
  }

  async openDialog() {
    const cur = this.current();
    const files = await npp.openDialog({ multi: true, defaultPath: cur?.path ? dirname(cur.path) : undefined });
    for (const f of files) await this.openPath(f);
  }

  textForSave(d: Doc): string {
    const sep = d.eol === "crlf" ? "\r\n" : d.eol === "cr" ? "\r" : "\n";
    const t = this.docText(d);
    return t.sliceString(0, t.length, sep);
  }

  async saveDoc(d: Doc, saveAs = false, copy = false): Promise<boolean> {
    let target = d.path;
    if (!target || saveAs || copy) {
      target = await npp.saveDialog({ defaultPath: d.path || d.title + (d.lang !== NORMAL_TEXT ? "" : ".txt"), title: copy ? "Save a Copy As" : "Save As" });
      if (!target) return false;
    }
    try {
      if (d.path) npp.unwatch(d.path);
      const r = await npp.writeFile(target, this.textForSave(d), d.encoding);
      if (copy) { if (d.path) npp.watch(d.path); return true; }
      d.savedDoc = this.docText(d);
      d.mtime = r.mtime;
      if (d.path !== target) {
        d.path = target;
        d.title = basename(target);
        const lang = detectLanguage(basename(target), this.settings.udls);
        if (d.lang === NORMAL_TEXT && lang !== NORMAL_TEXT) await this.applyLanguage(d, lang);
        this.addRecent(target);
      }
      npp.watch(target);
      this.markDirty(d);
      this.docsChanged();
      return true;
    } catch (e: any) {
      await npp.message({ type: "error", message: `Couldn't save ${target}`, detail: String(e?.message || e) });
      return false;
    }
  }

  async saveAll() {
    for (const d of this.allDocs()) if (this.isDirty(d)) await this.saveDoc(d);
  }

  async reloadDoc(d: Doc, forcedEncoding?: string, silent = false) {
    if (!d.path) return;
    if (!silent && this.isDirty(d)) {
      const r = await npp.message({ type: "warning", message: `Reload "${d.path}"?`, detail: "You will lose your unsaved changes.", buttons: ["Reload", "Cancel"], defaultId: 1, cancelId: 1 });
      if (r !== 0) return;
    }
    const r = await npp.readFile(d.path, forcedEncoding);
    d.encoding = r.encoding;
    d.eol = r.eol;
    d.mtime = r.mtime;
    const text = Text.of(r.text.split(/\r\n|\r|\n/));
    d.savedDoc = text;
    for (const p of this.panes) {
      if (p.active === d.id) {
        p.view.dispatch({ changes: { from: 0, to: p.view.state.doc.length, insert: text }, annotations: [syncAnno.of(true)] });
        if (d.monitoring) p.view.dispatch({ effects: EditorView.scrollIntoView(p.view.state.doc.length) });
      } else if (d.states[p.idx]) {
        d.states[p.idx] = d.states[p.idx]!.update({ changes: { from: 0, to: d.states[p.idx]!.doc.length, insert: text }, annotations: [syncAnno.of(true)] }).state;
      }
    }
    this.refreshDocConfig(d);
    this.markDirty(d);
    this.updateStatus();
  }

  private changePrompting = new Set<string>();
  async onFileChanged(p: string) {
    const d = this.allDocs().find((x) => x.path === p);
    if (!d || this.changePrompting.has(d.id)) return;
    const st = await npp.stat(p);
    if (!st.exists) {
      this.changePrompting.add(d.id);
      const r = await npp.message({ type: "warning", message: `"${p}" doesn't exist anymore.`, detail: "Keep this file in the editor?", buttons: ["Keep", "Close"], defaultId: 0 });
      this.changePrompting.delete(d.id);
      if (r === 1) this.closeDoc(d.id, this.panes.findIndex((x) => x.docs.includes(d.id)), false);
      else { d.savedDoc = Text.of([""]); this.markDirty(d); }
      npp.unwatch(p);
      return;
    }
    if (Math.abs(st.mtime - d.mtime) < 1) return;
    if (d.monitoring || (this.settings.autoReload && !this.isDirty(d))) { await this.reloadDoc(d, undefined, true); return; }
    this.changePrompting.add(d.id);
    const r = await npp.message({ type: "question", message: `"${p}" has been modified by another program.`, detail: "Do you want to reload it?", buttons: ["Reload", "Keep Mine"], defaultId: 0, cancelId: 1 });
    this.changePrompting.delete(d.id);
    if (r === 0) await this.reloadDoc(d, undefined, true);
    else d.mtime = st.mtime;
  }

  async checkAllFilesOnDisk() {
    for (const d of this.allDocs()) if (d.path) this.onFileChanged(d.path);
  }

  // ---------- languages ----------
  async applyLanguage(d: Doc, lang: string) {
    d.lang = lang;
    d.langExt = await loadLanguage(lang, this.settings.udls);
    this.refreshDocConfig(d);
    if (this.current() === d) { this.updateStatus(); this.publishLanguages(); }
    this.onActiveChanged.forEach((f) => f());
  }

  publishLanguages() {
    const cur = this.current()?.lang;
    npp.menuDynamic("languages", allLanguageNames(this.settings.udls).map((n) => ({
      id: n.startsWith("udl:") ? "lang." + n : "lang." + n,
      label: n.startsWith("udl:") ? n.slice(4) : n,
      checked: n === cur,
    })));
  }

  // ---------- recent / dynamic menus ----------
  addRecent(p: string) {
    const r = [p, ...this.settings.recent.filter((x) => x !== p)].slice(0, this.settings.recentMax);
    this.setSettings({ recent: r });
    this.publishRecent();
  }
  publishRecent() {
    npp.menuDynamic("recent", this.settings.recent.map((p, i) => ({ id: "recent." + p, label: `${i + 1}: ${p}` })));
  }
  publishMacros() {
    npp.menuDynamic("macros", this.settings.macros.map((m, i) => ({ id: "macro.saved." + i, label: m.name })));
  }
  publishRunCommands() {
    npp.menuDynamic("runCommands", this.settings.runCommands.map((c, i) => ({ id: "run.saved." + i, label: c.name })));
  }
  publishWindows() {
    const items: any[] = [];
    this.panes.forEach((p) => p.docs.forEach((id) => {
      const d = this.docs.get(id)!;
      items.push({ id: `window.activate.${p.idx}.${id}`, label: `${this.isDirty(d) ? "*" : ""}${this.displayName(d)}${p.idx ? "  (view 2)" : ""}`, checked: p.active === id && p.idx === this.activePane });
    }));
    npp.menuDynamic("windows", items);
  }

  syncMenuState() {
    const s = this.settings;
    const d = this.current();
    npp.menuState({
      "view.wordWrap": s.wordWrap, "view.showSpaces": s.showSpaces, "view.showEol": s.showEol, "view.showAll": s.showSpaces && s.showEol,
      "view.indentGuide": s.indentGuide, "view.docMap": s.docMap, "view.lineNumbers": s.lineNumbers, "view.highlightLine": s.highlightLine,
      "view.minimapFold": s.foldMargin, "view.toolbar": s.toolbar, "view.statusbar": s.statusbar, "view.syncV": s.syncV, "view.syncH": s.syncH,
      "view.rtl": s.rtl, "view.workspace": s.sidebar === "workspace", "view.docList": s.sidebar === "doclist", "view.functionList": s.sidebar === "functions",
      "view.claude": s.claudeOpen, "claude.editMode": s.claudeEdit, "view.distractionFree": this.distractionFree,
      "edit.readOnly": !!d?.readOnly, "view.monitoring": !!d?.monitoring,
      "eol.crlf": d?.eol === "crlf", "eol.lf": d?.eol === "lf", "eol.cr": d?.eol === "cr",
      ...Object.fromEntries(ENCODINGS.map((e) => [`enc.set.${e.id}`, d?.encoding === e.id])),
    });
    this.publishLanguages();
    this.publishWindows();
  }

  // ---------- status bar ----------
  updateStatus() {
    const d = this.current();
    const sb = $("#statusbar");
    if (!d || !sb) return;
    const st = this.view().state;
    const sel = st.selection;
    const main = sel.main;
    const line = st.doc.lineAt(main.head);
    const col = this.visualColumn(line.text, main.head - line.from) + 1;
    let selText = "";
    if (sel.ranges.length > 1) {
      const chars = sel.ranges.reduce((a, r) => a + (r.to - r.from), 0);
      selText = `Sel: ${chars} | ${sel.ranges.length} carets`;
    } else {
      const chars = main.to - main.from;
      const lines = chars ? st.doc.lineAt(main.to).number - st.doc.lineAt(main.from).number + 1 : 0;
      selText = `Sel: ${chars} | ${lines}`;
    }
    const langLabel = d.lang.startsWith("udl:") ? d.lang.slice(4) : d.lang;
    $("#sb-lang").textContent = langLabel === NORMAL_TEXT ? "Normal text file" : `${langLabel} file`;
    $("#sb-length").textContent = `length: ${st.doc.length.toLocaleString()}    lines: ${st.doc.lines.toLocaleString()}`;
    $("#sb-pos").textContent = `Ln: ${line.number}    Col: ${col}    Pos: ${main.head + 1}    ${selText}`;
    $("#sb-eol").textContent = d.eol === "crlf" ? "Windows (CR LF)" : d.eol === "cr" ? "Macintosh (CR)" : "Unix (LF)";
    $("#sb-enc").textContent = this.encodingLabel(d.encoding);
    $("#sb-ovr").textContent = overwrite.on ? "OVR" : "INS";
  }

  visualColumn(text: string, idx: number): number {
    let c = 0;
    for (let i = 0; i < idx; i++) c = text[i] === "\t" ? c + this.settings.tabSize - (c % this.settings.tabSize) : c + 1;
    return c;
  }

  encodingLabel(e: string) {
    return ENCODINGS.find((x) => x.id === e)?.label.replace(/ \(Windows-1252\)/, "") || e.toUpperCase();
  }

  // ---------- editing helpers ----------
  selectionOrAll(v = this.view()): { from: number; to: number; text: string; whole: boolean } {
    const m = v.state.selection.main;
    if (m.empty) return { from: 0, to: v.state.doc.length, text: v.state.doc.toString(), whole: true };
    return { from: m.from, to: m.to, text: v.state.sliceDoc(m.from, m.to), whole: false };
  }

  // Apply a line-based transform to the selected lines (or the whole doc).
  transformLines(fn: (lines: string[]) => string[]) {
    const v = this.view();
    const st = v.state;
    const m = st.selection.main;
    let from = 0, to = st.doc.length;
    if (!m.empty) {
      from = st.doc.lineAt(m.from).from;
      const endLine = st.doc.lineAt(m.to);
      to = m.to === endLine.from && m.to > m.from ? endLine.from - 1 : endLine.to;
    }
    const text = st.sliceDoc(from, to);
    const out = fn(text.split("\n")).join("\n");
    if (out !== text) v.dispatch({ changes: { from, to, insert: out }, selection: m.empty ? undefined : EditorSelection.range(from, from + out.length), userEvent: "input" });
  }

  transformSelection(fn: (s: string) => string, wholeIfEmpty = true) {
    const v = this.view();
    const st = v.state;
    const changes: ChangeSpec[] = [];
    const ranges = st.selection.ranges.some((r) => !r.empty) ? st.selection.ranges.filter((r) => !r.empty) : wholeIfEmpty ? [EditorSelection.range(0, st.doc.length)] : [];
    for (const r of ranges) changes.push({ from: r.from, to: r.to, insert: fn(st.sliceDoc(r.from, r.to)) });
    if (changes.length) v.dispatch(st.update({ changes, userEvent: "input" }));
  }

  wordAtCursor(v = this.view()): { from: number; to: number; text: string } | null {
    const m = v.state.selection.main;
    if (!m.empty) return { from: m.from, to: m.to, text: v.state.sliceDoc(m.from, m.to) };
    const w = v.state.wordAt(m.head);
    return w ? { from: w.from, to: w.to, text: v.state.sliceDoc(w.from, w.to) } : null;
  }

  gotoLine(line: number, col = 0) {
    const v = this.view();
    const l = v.state.doc.line(Math.max(1, Math.min(line, v.state.doc.lines)));
    const pos = Math.min(l.from + col, l.to);
    v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    v.focus();
  }

  selectRange(from: number, to: number, v = this.view()) {
    v.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
  }

  foldLevel(level: number, fold: boolean) {
    const v = this.view();
    const st = v.state;
    const ranges: { from: number; to: number; depth: number }[] = [];
    const stack: { from: number; to: number }[] = [];
    for (let i = 1; i <= st.doc.lines; i++) {
      const line = st.doc.line(i);
      const r = foldable(st, line.from, line.to);
      if (!r) continue;
      while (stack.length && stack[stack.length - 1].to < r.from) stack.pop();
      ranges.push({ ...r, depth: stack.length + 1 });
      stack.push(r);
    }
    const targets = ranges.filter((r) => r.depth === level);
    if (fold) v.dispatch({ effects: targets.map((r) => foldEffect.of({ from: r.from, to: r.to })) });
    else {
      const effects: any[] = [];
      foldedRanges(st).between(0, st.doc.length, (from, to) => { if (targets.some((t) => t.from === from)) effects.push(unfoldEffect.of({ from, to })); });
      v.dispatch({ effects });
    }
  }

  syncScroll(from: number) {
    if (!this.settings.syncV && !this.settings.syncH) return;
    const a = this.panes[from].view.scrollDOM, b = this.panes[1 - from].view.scrollDOM;
    if (this.panes[1 - from].el.classList.contains("hidden")) return;
    if ((b as any)._syncing) { (b as any)._syncing = false; return; }
    (a as any)._syncing = false;
    (b as any)._syncing = true;
    if (this.settings.syncV) b.scrollTop = a.scrollTop;
    if (this.settings.syncH) b.scrollLeft = a.scrollLeft;
  }

  // ---------- session ----------
  sessionData() {
    return {
      activePane: this.activePane,
      untitledCounter: this.untitledCounter,
      panes: this.panes.map((p) => ({
        active: p.active,
        docs: p.docs.map((id) => {
          const d = this.docs.get(id)!;
          const st = p.active === id ? p.view.state : d.states[p.idx] || this.docs.get(id)!.states.find((s) => s);
          const dirty = this.isDirty(d);
          return {
            id, path: d.path, title: d.title, untitledN: d.untitledN, encoding: d.encoding, eol: d.eol, lang: d.lang,
            pinned: d.pinned, color: d.color, readOnly: d.readOnly, created: d.created,
            content: dirty || !d.path ? this.docText(d).toString() : undefined,
            savedContent: dirty && d.path ? d.savedDoc.toString() : undefined,
            anchor: st?.selection.main.anchor ?? 0, head: st?.selection.main.head ?? 0,
            scroll: p.active === id ? p.view.scrollDOM.scrollTop : d.scroll[p.idx],
            bookmarks: st ? bookmarkLines(st) : [],
          };
        }),
      })),
    };
  }

  async saveSession(file?: string) {
    try { await npp.saveSession(this.sessionData(), file); } catch { /* ignore */ }
  }

  async restoreSession(file?: string) {
    const s = await npp.loadSession(file);
    if (!s || !s.panes) return;
    this.untitledCounter = Math.max(this.untitledCounter, s.untitledCounter || 0);
    const idMap = new Map<string, Doc>();
    for (let pi = 0; pi < 2; pi++) {
      const ps = s.panes[pi];
      if (!ps) continue;
      for (const e of ps.docs) {
        let d = idMap.get(e.id);
        if (!d) {
          let text = e.content ?? "";
          let saved = e.savedContent ?? (e.path ? undefined : "");
          let mtime = 0, readOnly = false, encoding = e.encoding, eol = e.eol;
          if (e.path) {
            const st = await npp.stat(e.path);
            if (st.exists) {
              try {
                const r = await npp.readFile(e.path, e.encoding);
                mtime = r.mtime; readOnly = r.readOnly;
                if (e.content === undefined) text = r.text;
                if (saved === undefined) saved = r.text;
                else saved = r.text;
              } catch { if (e.content === undefined) continue; }
            } else if (e.content === undefined) continue;
          }
          d = this.makeDoc({ path: e.path, title: e.title, untitledN: e.untitledN, text, encoding, eol, mtime, readOnly });
          d.savedDoc = Text.of((saved ?? "").split(/\r\n|\r|\n/));
          d.pinned = !!e.pinned; d.color = e.color || 0; d.readOnly = !!e.readOnly; d.created = e.created || Date.now();
          d.lang = e.lang || NORMAL_TEXT;
          d.langExt = await loadLanguage(d.lang, this.settings.udls);
          if (d.path) npp.watch(d.path);
          idMap.set(e.id, d);
        }
        const st = this.stateFor(d, pi);
        const len = st.doc.length;
        d.states[pi] = st.update({ selection: { anchor: Math.min(e.anchor, len), head: Math.min(e.head, len) }, effects: e.bookmarks?.length ? setBookmarks.of(e.bookmarks.filter((n: number) => n <= st.doc.lines).map((n: number) => st.doc.line(n).from)) : [] }).state;
        d.scroll[pi] = e.scroll || 0;
        this.panes[pi].docs.push(d.id);
      }
      const activeDoc = idMap.get(ps.active);
      if (activeDoc && this.panes[pi].docs.includes(activeDoc.id)) this.activate(activeDoc.id, pi, false);
      else if (this.panes[pi].docs[0]) this.activate(this.panes[pi].docs[0], pi, false);
    }
    this.layoutPanes();
    const ap = s.activePane && this.panes[1].docs.length ? 1 : 0;
    if (this.panes[ap].active) this.activate(this.panes[ap].active!, ap);
    this.renderAllTabs();
    this.docsChanged();
  }

  async beforeClose() {
    if (!this.settings.restoreSession) {
      for (const d of this.allDocs()) {
        if (!this.isDirty(d)) continue;
        const pi = this.panes.findIndex((p) => p.docs.includes(d.id));
        this.activate(d.id, pi);
        const r = await npp.message({ type: "warning", message: `Save file "${d.path || d.title}"?`, buttons: ["Save", "Don't Save", "Cancel"], defaultId: 0, cancelId: 2 });
        if (r === 2) return;
        if (r === 0 && !(await this.saveDoc(d))) return;
      }
    }
    await this.saveSession();
    npp.closeConfirmed();
  }

  // ---------- command dispatch ----------
  async run(id: string) {
    if (!id) return;
    if (this.commandHook && !id.startsWith("macro.")) this.commandHook(id);
    try {
      // Each menu command is its own undo step.
      const isolate = !id.startsWith("edit.undo") && !id.startsWith("edit.redo");
      if (isolate) this.view().dispatch({ annotations: isolateHistory.of("full") });
      const fn = this.handlers[id] || Object.entries(this.handlers).find(([p]) => p.endsWith(".") && id.startsWith(p))?.[1];
      if (fn) await fn(id);
      else await this.runCore(id);
      if (isolate) this.view().dispatch({ annotations: isolateHistory.of("full") });
    } catch (e: any) {
      console.error(e);
      npp.message({ type: "error", message: "Command failed", detail: String(e?.message || e) });
    }
  }

  // Dialog/panel modules register handlers for their command prefixes.
  register(prefix: string, fn: (id: string) => unknown) { this.handlers[prefix] = fn; }

  openWorkspace: ((dir: string) => void) | null = null;

  async runCore(id: string) {
    const v = this.view();
    const d = this.current();
    const st = v.state;
    const inEditor = () => document.activeElement && v.dom.contains(document.activeElement);

    if (id.startsWith("recent.")) { await this.openPath(id.slice(7)); return; }
    if (id.startsWith("lang.")) { if (d) await this.applyLanguage(d, id.slice(5)); this.syncMenuState(); return; }
    if (id.startsWith("enc.set.")) {
      const enc = id.slice(8);
      if (!d) return;
      if (d.path && !this.isDirty(d)) await this.reloadDoc(d, enc, true);
      else d.encoding = enc;
      d.encoding = enc;
      this.updateStatus(); this.syncMenuState();
      return;
    }
    if (id.startsWith("enc.convert.")) { if (d) { d.encoding = id.slice(12); d.savedDoc = Text.of([""]); this.markDirty(d); this.updateStatus(); this.syncMenuState(); } return; }
    if (id.startsWith("tab.goto")) { const n = Number(id.slice(8)); const p = this.pane(); const t = n === 9 ? p.docs[p.docs.length - 1] : p.docs[n - 1]; if (t) this.activate(t); return; }
    if (id.startsWith("tab.color")) { if (d) { d.color = Number(id.slice(9)); this.renderAllTabs(); } return; }
    if (id.startsWith("fold.level")) { this.foldLevel(Number(id.slice(10)), true); return; }
    if (id.startsWith("unfold.level")) { this.foldLevel(Number(id.slice(12)), false); return; }
    if (id.startsWith("window.activate.")) { const [, , pi, docId] = id.split("."); this.activate(docId, Number(pi)); return; }
    if (id.startsWith("line.") || id.startsWith("sort.") || id.startsWith("blank.trim") && id !== "blank.trimAndEolToSpace") {
      switch (id) {
        case "line.duplicate": copyLineDown(v); return;
        case "line.delete": deleteLine(v); return;
        case "line.moveUp": moveLineUp(v); return;
        case "line.moveDown": moveLineDown(v); return;
        case "line.insertAbove": { const l = st.doc.lineAt(st.selection.main.head); const indent = /^\s*/.exec(l.text)![0]; v.dispatch({ changes: { from: l.from, insert: indent + "\n" }, selection: { anchor: l.from + indent.length } }); return; }
        case "line.insertBelow": insertBlankLine(v); return;
        case "line.split": { const w = this.settings.edgeColumn || 80; this.transformLines((ls) => ls.flatMap((l) => wrapLine(l, w))); return; }
        case "line.join": this.transformLines((ls) => [ls.map((l, i) => (i ? l.trim() : l.replace(/\s+$/, ""))).join(" ")]); return;
      }
      this.transformLines((ls) => lineOp(ls, id));
      return;
    }

    switch (id) {
      // File
      case "file.new": this.newDoc(); return;
      case "file.open": await this.openDialog(); return;
      case "file.reload": if (d) await this.reloadDoc(d); return;
      case "file.save": if (d) await this.saveDoc(d); return;
      case "file.saveAs": if (d) await this.saveDoc(d, true); return;
      case "file.saveCopy": if (d) await this.saveDoc(d, false, true); return;
      case "file.saveAll": await this.saveAll(); return;
      case "file.close": if (d) await this.closeDoc(d.id); return;
      case "file.closeAll": await this.closeMany(this.panes.flatMap((p) => [...p.docs])); return;
      case "file.closeAllButThis": await this.closeMany(this.pane().docs.filter((x) => x !== d?.id)); return;
      case "file.closeAllButPinned": await this.closeMany(this.pane().docs.filter((x) => !this.docs.get(x)!.pinned)); return;
      case "file.closeAllLeft": { const p = this.pane(); await this.closeMany(p.docs.slice(0, p.docs.indexOf(d!.id))); return; }
      case "file.closeAllRight": { const p = this.pane(); await this.closeMany(p.docs.slice(p.docs.indexOf(d!.id) + 1)); return; }
      case "file.closeUnchanged": await this.closeMany(this.allDocs().filter((x) => !this.isDirty(x)).map((x) => x.id)); return;
      case "file.clearRecent": await this.setSettings({ recent: [] }); this.publishRecent(); return;
      case "file.trash": {
        if (!d?.path) return;
        const r = await npp.message({ type: "warning", message: `Move "${basename(d.path)}" to the Trash?`, buttons: ["Move to Trash", "Cancel"], defaultId: 1, cancelId: 1 });
        if (r !== 0) return;
        npp.unwatch(d.path);
        await npp.trash(d.path);
        await this.closeDoc(d.id, this.activePane, false);
        return;
      }
      case "file.revealInFinder": if (d?.path) npp.reveal(d.path); return;
      case "file.openInTerminal": if (d?.path) npp.terminal(dirname(d.path)); return;
      case "file.openDefaultViewer": if (d?.path) npp.openDefault(d.path); return;
      case "file.openFolderAsWorkspace": if (d?.path) this.openWorkspace?.(dirname(d.path)); return;
      case "file.openFolder": { const f = await npp.openDialog({ folder: true }); if (f[0]) this.openWorkspace?.(f[0]); return; }
      case "file.loadSession": { const f = await npp.openDialog({ filters: [{ name: "Session", extensions: ["json", "session"] }] }); if (f[0]) { await this.restoreSession(f[0]); } return; }
      case "file.saveSession": { const f = await npp.saveDialog({ defaultPath: "session.json" }); if (f) await this.saveSession(f); return; }
      case "file.print": if (d) await this.print(d); return;

      // Edit
      case "edit.undo": if (inEditor()) undo(v); else document.execCommand("undo"); return;
      case "edit.redo": if (inEditor()) redo(v); else document.execCommand("redo"); return;
      case "edit.selectAll": if (inEditor() || !isTextInput(document.activeElement)) { selectAll(v); v.focus(); } else (document.activeElement as HTMLInputElement).select(); return;
      case "edit.delete": if (inEditor()) v.dispatch(st.replaceSelection("")); else document.execCommand("delete"); return;
      case "edit.beginEndSelect": {
        if (this.beginSelectAnchor === null) { this.beginSelectAnchor = st.selection.main.head; this.flash("Begin select: move the cursor and choose Begin/End Select again"); }
        else { v.dispatch({ selection: { anchor: this.beginSelectAnchor, head: st.selection.main.head } }); this.beginSelectAnchor = null; }
        return;
      }
      case "edit.copyFullPath": npp.clipboardWrite(d?.path || d?.title || ""); return;
      case "edit.copyFileName": npp.clipboardWrite(d ? this.displayName(d) : ""); return;
      case "edit.copyDirPath": npp.clipboardWrite(d?.path ? dirname(d.path) : ""); return;
      case "edit.indent": indentMore(v); return;
      case "edit.unindent": indentLess(v); return;
      case "edit.upper": case "edit.lower": case "edit.proper": case "edit.properBlend": case "edit.sentence": case "edit.sentenceBlend": case "edit.invert": case "edit.random":
        this.transformSelectionOrWord((s) => convertCase(s, id.slice(5))); return;
      case "comment.toggle": toggleComment(v); return;
      case "comment.line": lineComment(v); return;
      case "comment.uncommentLine": lineUncomment(v); return;
      case "comment.block": toggleBlockComment(v); return;
      case "complete.function": case "complete.word": startCompletion(v); return;
      case "eol.crlf": case "eol.lf": case "eol.cr": if (d) { d.eol = id.slice(4) as Eol; d.savedDoc = Text.of([""]); this.refreshDocConfig(d); this.markDirty(d); this.updateStatus(); this.syncMenuState(); } return;
      case "blank.eolToSpace": this.transformLines((ls) => [ls.join(" ")]); return;
      case "blank.trimAndEolToSpace": this.transformLines((ls) => [ls.map((l) => l.trim()).join(" ")]); return;
      case "blank.tabToSpace": this.transformSelection((s) => tabsToSpaces(s, this.settings.tabSize)); return;
      case "blank.spaceToTabAll": this.transformSelection((s) => spacesToTabs(s, this.settings.tabSize, false)); return;
      case "blank.spaceToTabLeading": this.transformSelection((s) => spacesToTabs(s, this.settings.tabSize, true)); return;
      case "edit.pastePlain": { const t = await npp.clipboardRead(); v.dispatch(st.replaceSelection(t)); v.focus(); return; }
      case "sel.openFile": { const w = this.wordAtCursor(); if (w) { const t = w.text.trim(); const p = t.startsWith("/") ? t : d?.path ? dirname(d.path) + "/" + t : t; this.openPath(p); } return; }
      case "sel.searchWeb": case "run.searchWeb": { const w = this.wordAtCursor(); if (w) npp.openUrl("https://www.google.com/search?q=" + encodeURIComponent(w.text)); return; }
      case "edit.insertDateTimeShort": v.dispatch(st.replaceSelection(new Date().toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }))); return;
      case "edit.insertDateTimeLong": v.dispatch(st.replaceSelection(new Date().toLocaleString(undefined, { dateStyle: "full", timeStyle: "long" }))); return;
      case "edit.readOnly": if (d) { d.readOnly = !d.readOnly; this.refreshDocConfig(d); this.renderAllTabs(); this.syncMenuState(); } return;

      // Search (simple ones; the Find dialog registers the rest)
      case "search.matchingBrace": cursorMatchingBracket(v); return;
      case "search.selectBetweenBraces": selectParentSyntax(v); return;

      // Marks & bookmarks
      case "mark.clearAll": v.dispatch({ effects: clearMarks.of(0) }); return;
      case "mark.copyStyledText": { const t = markedRanges(st).map((r) => st.sliceDoc(r.from, r.to)).join("\n"); npp.clipboardWrite(t); return; }
      case "bookmark.toggle": { const l = st.doc.lineAt(st.selection.main.head); v.dispatch({ effects: toggleBookmark.of(l.from) }); return; }
      case "bookmark.next": case "bookmark.prev": {
        const lines = bookmarkLines(st);
        if (!lines.length) return;
        const cur = st.doc.lineAt(st.selection.main.head).number;
        const next = id === "bookmark.next" ? lines.find((n) => n > cur) ?? lines[0] : [...lines].reverse().find((n) => n < cur) ?? lines[lines.length - 1];
        this.gotoLine(next);
        return;
      }
      case "bookmark.clear": v.dispatch({ effects: setBookmarks.of([]) }); return;
      case "bookmark.inverse": {
        const set = new Set(bookmarkLines(st));
        const out: number[] = [];
        for (let i = 1; i <= st.doc.lines; i++) if (!set.has(i)) out.push(st.doc.line(i).from);
        v.dispatch({ effects: setBookmarks.of(out) });
        return;
      }
      case "bookmark.copy": case "bookmark.cut": case "bookmark.remove": case "bookmark.removeUnmarked": case "bookmark.paste": {
        const lines = bookmarkLines(st);
        const set = new Set(lines);
        if (id === "bookmark.copy" || id === "bookmark.cut") npp.clipboardWrite(lines.map((n) => st.doc.line(n).text).join("\n"));
        if (id === "bookmark.paste") {
          const t = await npp.clipboardRead();
          v.dispatch({ changes: lines.map((n) => { const l = st.doc.line(n); return { from: l.from, to: l.to, insert: t }; }) });
          return;
        }
        const removeMarked = id !== "bookmark.removeUnmarked";
        const keep: string[] = [];
        for (let i = 1; i <= st.doc.lines; i++) if (set.has(i) !== removeMarked) keep.push(st.doc.line(i).text);
        v.dispatch({ changes: { from: 0, to: st.doc.length, insert: keep.join("\n") }, effects: setBookmarks.of([]) });
        return;
      }

      // View
      case "view.alwaysOnTop": { const on = !(this as any)._onTop; (this as any)._onTop = on; npp.windowToggle("alwaysOnTop", on); npp.menuState({ "view.alwaysOnTop": on }); return; }
      case "view.fullscreen": npp.windowToggle("fullscreen"); return;
      case "view.distractionFree": this.toggleDistractionFree(); return;
      case "view.showSpaces": await this.toggleSetting("showSpaces"); return;
      case "view.showEol": await this.toggleSetting("showEol"); return;
      case "view.showAll": { const on = !(this.settings.showSpaces && this.settings.showEol); await this.setSettings({ showSpaces: on, showEol: on }); this.refreshAllEditors(); this.syncMenuState(); return; }
      case "view.indentGuide": await this.toggleSetting("indentGuide"); return;
      case "view.wrapSymbol": return;
      case "view.zoomIn": await this.setSettings({ zoom: Math.min(this.settings.zoom + 1, 30) }); this.refreshAllEditors(); return;
      case "view.zoomOut": await this.setSettings({ zoom: Math.max(this.settings.zoom - 1, 6 - this.settings.fontSize) }); this.refreshAllEditors(); return;
      case "view.zoomReset": await this.setSettings({ zoom: 0 }); this.refreshAllEditors(); return;
      case "view.wordWrap": await this.toggleSetting("wordWrap"); return;
      case "view.lineNumbers": await this.toggleSetting("lineNumbers"); return;
      case "view.highlightLine": await this.toggleSetting("highlightLine"); return;
      case "view.minimapFold": await this.toggleSetting("foldMargin"); return;
      case "view.docMap": await this.toggleSetting("docMap"); return;
      case "view.rtl": await this.toggleSetting("rtl"); return;
      case "view.syncV": await this.toggleSetting("syncV"); return;
      case "view.syncH": await this.toggleSetting("syncH"); return;
      case "view.toolbar": await this.toggleSetting("toolbar"); this.applyChromeVisibility(); return;
      case "view.statusbar": await this.toggleSetting("statusbar"); this.applyChromeVisibility(); return;
      case "view.moveToOther": if (d) this.moveDocToPane(d.id, this.activePane, 1 - this.activePane); return;
      case "view.cloneToOther": if (d) this.moveDocToPane(d.id, this.activePane, 1 - this.activePane, true); return;
      case "view.moveToStart": case "view.moveToEnd": { const p = this.pane(); if (!d) return; p.docs.splice(p.docs.indexOf(d.id), 1); if (id.endsWith("Start")) p.docs.unshift(d.id); else p.docs.push(d.id); this.renderTabs(p); return; }
      case "view.focusOther": { const o = this.panes[1 - this.activePane]; if (o.active) { this.activePane = o.idx; o.view.focus(); this.activeChanged(); } return; }
      case "view.hideLines": { const m = st.selection.main; const a = st.doc.lineAt(m.from), b = st.doc.lineAt(m.to); if (b.number > a.number) v.dispatch({ effects: foldEffect.of({ from: a.to, to: b.to }) }); return; }
      case "view.monitoring": if (d?.path) { d.monitoring = !d.monitoring; this.refreshDocConfig(d); this.renderAllTabs(); this.syncMenuState(); if (d.monitoring) { await this.reloadDoc(d, undefined, true); } } return;
      case "fold.all": foldAll(v); return;
      case "fold.unfoldAll": unfoldAll(v); return;
      case "fold.current": foldCode(v); return;
      case "fold.unfoldCurrent": unfoldCode(v); return;
      case "tab.next": case "tab.prev": { const p = this.pane(); if (!d) return; const i = p.docs.indexOf(d.id); const n = p.docs.length; this.activate(p.docs[(i + (id === "tab.next" ? 1 : n - 1)) % n]); return; }
      case "tab.moveForward": case "tab.moveBackward": { const p = this.pane(); if (!d) return; const i = p.docs.indexOf(d.id); const j = id === "tab.moveForward" ? i + 1 : i - 1; if (j < 0 || j >= p.docs.length) return; [p.docs[i], p.docs[j]] = [p.docs[j], p.docs[i]]; this.renderTabs(p); return; }
      case "tab.pin": if (d) { d.pinned = !d.pinned; const p = this.pane(); if (d.pinned) { p.docs.splice(p.docs.indexOf(d.id), 1); const firstUnpinned = p.docs.findIndex((x) => !this.docs.get(x)!.pinned); p.docs.splice(firstUnpinned < 0 ? p.docs.length : firstUnpinned, 0, d.id); } this.renderTabs(p); } return;

      // Window sort
      case "window.sortNameAsc": case "window.sortNameDesc": case "window.sortPathAsc": case "window.sortPathDesc": case "window.sortTypeAsc": case "window.sortTypeDesc": case "window.sortSizeAsc": case "window.sortSizeDesc": {
        const p = this.pane();
        const key = (x: Doc) => id.includes("Name") ? this.displayName(x).toLowerCase() : id.includes("Path") ? (x.path || x.title).toLowerCase() : id.includes("Type") ? extname(x.path || x.title) : this.docText(x).length;
        p.docs.sort((a, b) => { const x = key(this.docs.get(a)!), y = key(this.docs.get(b)!); const r = x < y ? -1 : x > y ? 1 : 0; return id.endsWith("Desc") ? -r : r; });
        this.renderTabs(p);
        return;
      }

      // Run
      case "run.chrome": if (d?.path) npp.openWithApp("Google Chrome", d.path); return;
      case "run.safari": if (d?.path) npp.openWithApp("Safari", d.path); return;
      case "run.firefox": if (d?.path) npp.openWithApp("Firefox", d.path); return;
      case "run.defaultBrowser": if (d?.path) npp.openUrl("file://" + d.path); return;

      // Plugins
      case "plugin.jsonFormat": case "plugin.jsonMinify": case "plugin.jsonSort": case "plugin.jsonValidate": {
        const sel = this.selectionOrAll();
        try {
          if (id === "plugin.jsonValidate") { JSON.parse(sel.text); this.flash("JSON is valid"); return; }
          const out = jsonOp(sel.text, id === "plugin.jsonMinify" ? "minify" : id === "plugin.jsonSort" ? "sort" : "format", this.settings.useSpaces ? this.settings.tabSize : 4);
          v.dispatch({ changes: { from: sel.from, to: sel.to, insert: out } });
          if (d && d.lang === NORMAL_TEXT) this.applyLanguage(d, "JSON");
        } catch (e: any) { npp.message({ type: "error", message: "Invalid JSON", detail: e.message }); }
        return;
      }
      case "plugin.xmlFormat": case "plugin.xmlMinify": case "plugin.xmlValidate": {
        const sel = this.selectionOrAll();
        if (id === "plugin.xmlValidate") { const e = xmlCheck(sel.text); if (e) npp.message({ type: "error", message: "XML syntax error", detail: e }); else this.flash("No XML syntax errors detected"); return; }
        try {
          const out = id === "plugin.xmlFormat" ? xmlFormat(sel.text, this.settings.useSpaces ? " ".repeat(this.settings.tabSize) : "\t") : xmlMinify(sel.text);
          v.dispatch({ changes: { from: sel.from, to: sel.to, insert: out } });
        } catch (e: any) { npp.message({ type: "error", message: "XML error", detail: e.message }); }
        return;
      }
      case "plugin.b64enc": case "plugin.b64dec": case "plugin.urlenc": case "plugin.urldec": case "plugin.htmlenc": case "plugin.htmldec": case "plugin.hexenc": case "plugin.hexdec":
        try { this.transformSelection((s) => mimeOp(s, id)); } catch (e: any) { npp.message({ type: "error", message: "Conversion failed", detail: e.message }); }
        return;
      case "plugin.about":
        npp.message({ type: "info", message: "Plugins on Mac", detail: "Notepad++ plugins are Windows DLLs and can't load on macOS. The most-used ones are built in: Compare, JSON Tools, XML Tools, MIME Tools and Markdown Preview. Claude covers much of the rest: open the Claude panel with Cmd+K." });
        return;

      case "view.summary": {
        if (!d) return;
        const text = st.doc.toString();
        const s = textSummary(text, new TextEncoder().encode(this.textForSave(d)).length);
        const sel = st.selection.main;
        npp.message({ type: "info", message: "Summary", detail:
          `Full file path: ${d.path || "(not saved)"}\nCreated: ${new Date(d.created).toLocaleString()}\n\nCharacters (without line endings): ${s.chars.toLocaleString()}\nCharacters (no blanks): ${s.charsNoBlanks.toLocaleString()}\nWords: ${s.words.toLocaleString()}\nLines: ${s.lines.toLocaleString()} (${s.nonEmpty.toLocaleString()} not empty)\nDocument length: ${s.bytes.toLocaleString()} bytes\nSelected: ${(sel.to - sel.from).toLocaleString()} characters` });
        return;
      }
      case "settings.openConfigFolder": npp.openUserDir(); return;
      case "help.manual": npp.openUrl("https://npp-user-manual.org/"); return;
      case "help.about": npp.message({ type: "info", message: "Notepad++ Mac 1.0", detail: "A Notepad++-style editor for macOS, with Claude built in.\n\nEditing engine: CodeMirror 6. Inspired by Notepad++ by Don Ho (notepad-plus-plus.org). This is an independent project, not affiliated with Notepad++." }); return;
      case "help.cli": npp.message({ type: "info", message: "Command line", detail: "Open files from Terminal:\n\n  open -a \"Notepad++ Mac\" file1.txt file2.py\n\nOr drag files onto the Dock icon or the window. Use Finder > Open With to make it the default editor for a file type." }); return;
      case "help.debugInfo": {
        const info = `Notepad++ Mac 1.0\nUser agent: ${navigator.userAgent}\nPlatform: ${navigator.platform}\nOpen documents: ${this.docs.size}\nTheme: ${this.theme().name}`;
        npp.clipboardWrite(info);
        npp.message({ type: "info", message: "Debug Info (copied to clipboard)", detail: info });
        return;
      }
    }
    console.warn("Unhandled command", id);
  }

  transformSelectionOrWord(fn: (s: string) => string) {
    const v = this.view();
    if (v.state.selection.ranges.every((r) => r.empty)) {
      const w = this.wordAtCursor();
      if (w) v.dispatch({ changes: { from: w.from, to: w.to, insert: fn(w.text) } });
      return;
    }
    this.transformSelection(fn, false);
  }

  async toggleSetting(key: keyof Settings) {
    await this.setSettings({ [key]: !this.settings[key] } as any);
    this.refreshAllEditors();
    this.syncMenuState();
  }

  applyChromeVisibility() {
    $("#toolbar").classList.toggle("hidden", !this.settings.toolbar || this.distractionFree);
    $("#statusbar").classList.toggle("hidden", !this.settings.statusbar || this.distractionFree);
  }

  toggleDistractionFree() {
    this.distractionFree = !this.distractionFree;
    document.body.classList.toggle("distraction-free", this.distractionFree);
    this.applyChromeVisibility();
    npp.windowToggle("fullscreen", this.distractionFree);
    this.syncMenuState();
  }

  flashTimer: any;
  flash(msg: string) {
    const el = $("#flash");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => el.classList.remove("show"), 2500);
  }

  async print(d: Doc) {
    const text = this.docText(d).toString();
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(d.path || d.title)}</title><style>
      body{font-family:Menlo,monospace;font-size:10pt;margin:0} h1{font:bold 10pt -apple-system,sans-serif;border-bottom:1px solid #999;padding-bottom:4px}
      pre{white-space:pre-wrap;word-break:break-all;margin:0} .ln{color:#999;display:inline-block;width:4em;text-align:right;margin-right:1em;user-select:none}
    </style></head><body><h1>${escapeHtml(d.path || d.title)}</h1><pre>${text.split("\n").map((l, i) => `<span class="ln">${i + 1}</span>${escapeHtml(l)}`).join("\n")}</pre></body></html>`;
    await npp.print(html);
  }

  // Used by Find & Claude
  findInDoc(d: Doc, query: RegExp) {
    return findAll(this.docText(d).toString(), query);
  }
}

function wrapLine(line: string, width: number): string[] {
  if (line.length <= width) return [line];
  const out: string[] = [];
  let cur = "";
  for (const word of line.split(/(\s+)/)) {
    if ((cur + word).length > width && cur.trim()) { out.push(cur.replace(/\s+$/, "")); cur = word.trimStart(); }
    else cur += word;
  }
  if (cur) out.push(cur);
  return out;
}

function isTextInput(el: Element | null): boolean {
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
}

export const app = new App();
(window as any).nppApp = app;
export { addMarks, clearMarks, markedRanges, buildRegex };
