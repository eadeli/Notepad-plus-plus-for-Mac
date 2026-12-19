import { EditorView } from "@codemirror/view";
import { EditorSelection } from "@codemirror/state";
import { app, Doc } from "./app";
import { npp, h, $, basename, dirname } from "./api";
import { buildRegex, expandReplacement, findAll, SearchMode, SearchOptions } from "../shared/search";
import { addMarks, clearMarks, markedRanges, setHighlight, toggleBookmark, bookmarksField } from "./extensions";
import { addResults, ResultGroup, showBottom } from "./panels";

type Tab = "find" | "replace" | "fif" | "mark";

export class FindDialog {
  el: HTMLElement;
  tab: Tab = "find";
  f: Record<string, HTMLInputElement | HTMLSelectElement> = {};
  status: HTMLElement;
  incr: HTMLElement;
  incrInput: HTMLInputElement;

  constructor() {
    const input = (name: string, attrs: any = {}) => (this.f[name] = h("input", { name, ...attrs }) as HTMLInputElement);
    const check = (name: string, label: string) => h("label", { class: "chk" }, input(name, { type: "checkbox" }), label);
    const radio = (name: string, value: string, label: string, checked = false) => h("label", { class: "chk" }, (this.f[`${name}-${value}`] = h("input", { type: "radio", name, value, checked }) as HTMLInputElement), label);
    const btn = (label: string, fn: () => void, cls = "") => h("button", { class: cls, onclick: fn }, label);

    this.status = h("div", { class: "find-status" });
    const findList = h("datalist", { id: "find-history" });
    const replList = h("datalist", { id: "replace-history" });

    this.el = h("div", { class: "find-dialog hidden", id: "find-dialog" },
      h("div", { class: "find-titlebar" },
        h("div", { class: "find-tabs" },
          ...(["find", "replace", "fif", "mark"] as Tab[]).map((t) => h("button", { class: "find-tab", "data-tab": t, onclick: () => this.setTab(t) }, { find: "Find", replace: "Replace", fif: "Find in Files", mark: "Mark" }[t])),
        ),
        h("button", { class: "find-close", title: "Close (Esc)", onclick: () => this.close() }, "×"),
      ),
      h("div", { class: "find-body" },
        h("div", { class: "find-fields" },
          h("div", { class: "row" }, h("label", {}, "Find what:"), input("query", { list: "find-history", spellcheck: "false" }), findList),
          h("div", { class: "row r-replace" }, h("label", {}, "Replace with:"), input("replace", { list: "replace-history", spellcheck: "false" }), replList),
          h("div", { class: "row r-fif" }, h("label", {}, "Filters:"), input("filters", { value: "*.*", spellcheck: "false", title: "e.g. *.js *.ts !*.min.js" })),
          h("div", { class: "row r-fif" }, h("label", {}, "Directory:"), input("dir", { spellcheck: "false" }),
            btn("…", async () => { const r = await npp.openDialog({ folder: true }); if (r[0]) (this.f.dir as HTMLInputElement).value = r[0]; }, "small")),
          h("div", { class: "row r-fif opts-inline" }, check("followDoc", "Follow current doc."), check("subfolders", "In all sub-folders"), check("hidden", "In hidden folders")),
          h("div", { class: "opts" },
            h("div", { class: "col" },
              h("div", { class: "r-mark" }, check("bookmarkLine", "Bookmark line"), check("purge", "Purge for each search")),
              h("div", { class: "r-notfif" }, check("backward", "Backward direction")),
              check("wholeWord", "Match whole word only"),
              check("matchCase", "Match case"),
              h("div", { class: "r-notfif" }, check("wrap", "Wrap around")),
              h("div", { class: "r-notfif" }, check("inSelection", "In selection")),
            ),
            h("fieldset", { class: "col mode" }, h("legend", {}, "Search Mode"),
              radio("mode", "normal", "Normal", true),
              radio("mode", "extended", "Extended (\\n, \\r, \\t, \\0, \\x...)"),
              h("div", {}, radio("mode", "regex", "Regular expression"), check("dotNewline", ". matches newline")),
            ),
          ),
        ),
        h("div", { class: "find-buttons" },
          h("div", { class: "b-find" }, btn("Find Next", () => this.findNext(), "primary"), btn("Count", () => this.count()), btn("Find All in Current Document", () => this.findAllDocs(false)), btn("Find All in All Opened Documents", () => this.findAllDocs(true))),
          h("div", { class: "b-replace" }, btn("Find Next", () => this.findNext(), "primary"), btn("Replace", () => this.replaceOne()), btn("Replace All", () => this.replaceAll(false)), btn("Replace All in All Opened Documents", () => this.replaceAll(true))),
          h("div", { class: "b-fif" }, btn("Find All", () => this.findInFiles(false), "primary"), btn("Replace in Files", () => this.findInFiles(true))),
          h("div", { class: "b-mark" }, btn("Mark All", () => this.markAll(), "primary"), btn("Clear all marks", () => { app.view().dispatch({ effects: clearMarks.of(1) }); this.say("Marks cleared"); }), btn("Copy Marked Text", () => this.copyMarked())),
        ),
      ),
      this.status,
    );
    document.body.append(this.el);
    (this.f.wrap as HTMLInputElement).checked = true;
    (this.f.subfolders as HTMLInputElement).checked = true;
    this.makeDraggable();
    this.el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); this.close(); }
      if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
        e.preventDefault();
        if (this.tab === "fif") this.findInFiles(false);
        else if (this.tab === "mark") this.markAll();
        else this.findNext(e.shiftKey);
      }
    });
    this.refreshHistory();

    // Incremental search bar
    this.incrInput = h("input", { placeholder: "Find", spellcheck: "false" }) as HTMLInputElement;
    const incrCase = h("input", { type: "checkbox" }) as HTMLInputElement;
    const incrAll = h("input", { type: "checkbox", checked: true }) as HTMLInputElement;
    const incrInfo = h("span", { class: "incr-info" });
    this.incr = h("div", { class: "incr-bar hidden" },
      h("button", { title: "Close", onclick: () => this.closeIncr() }, "×"),
      h("span", {}, "Find:"), this.incrInput,
      h("button", { title: "Previous", onclick: () => this.incrStep(-1) }, "◀"),
      h("button", { title: "Next", onclick: () => this.incrStep(1) }, "▶"),
      h("label", { class: "chk" }, incrAll, "Highlight all"),
      h("label", { class: "chk" }, incrCase, "Match case"),
      incrInfo,
    );
    $("#editor-area").append(this.incr);
    const runIncr = () => {
      const q = this.incrInput.value;
      const v = app.view();
      if (!q) { v.dispatch({ effects: setHighlight.of([]) }); incrInfo.textContent = ""; this.incrInput.classList.remove("notfound"); return; }
      const re = buildRegex({ query: q, mode: "normal", matchCase: incrCase.checked, wholeWord: false });
      const text = v.state.doc.toString();
      const all = findAll(text, re);
      v.dispatch({ effects: setHighlight.of(incrAll.checked ? all : []) });
      const from = (this as any)._incrFrom ?? v.state.selection.main.from;
      const hit = all.find((m) => m.from >= from) || all[0];
      this.incrInput.classList.toggle("notfound", !hit);
      incrInfo.textContent = all.length ? `${all.length} matches` : "Phrase not found";
      if (hit) v.dispatch({ selection: { anchor: hit.from, head: hit.to }, effects: EditorView.scrollIntoView(hit.from, { y: "center" }) });
    };
    this.incrInput.addEventListener("input", runIncr);
    incrCase.addEventListener("change", runIncr);
    incrAll.addEventListener("change", runIncr);
    this.incrInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.closeIncr();
      if (e.key === "Enter") this.incrStep(e.shiftKey ? -1 : 1);
    });
    (this as any)._incrCase = incrCase;
  }

  makeDraggable() {
    const bar = this.el.querySelector(".find-titlebar") as HTMLElement;
    bar.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).tagName === "BUTTON") return;
      const r = this.el.getBoundingClientRect();
      const ox = e.clientX - r.left, oy = e.clientY - r.top;
      const move = (ev: MouseEvent) => { this.el.style.left = ev.clientX - ox + "px"; this.el.style.top = Math.max(0, ev.clientY - oy) + "px"; this.el.style.right = "auto"; };
      const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
    });
  }

  open(tab: Tab, opts: { dir?: string } = {}) {
    this.setTab(tab);
    this.el.classList.remove("hidden");
    const v = app.view();
    const sel = v.state.selection.main;
    const q = this.f.query as HTMLInputElement;
    if (!sel.empty && !v.state.sliceDoc(sel.from, sel.to).includes("\n")) q.value = v.state.sliceDoc(sel.from, sel.to);
    else if (sel.empty) { const w = v.state.wordAt(sel.head); if (w && !q.value) q.value = v.state.sliceDoc(w.from, w.to); }
    (this.f.inSelection as HTMLInputElement).checked = !sel.empty && v.state.sliceDoc(sel.from, sel.to).includes("\n");
    const d = app.current();
    const dirIn = this.f.dir as HTMLInputElement;
    if (opts.dir) dirIn.value = opts.dir;
    else if (!dirIn.value || (this.f.followDoc as HTMLInputElement).checked) dirIn.value = d?.path ? dirname(d.path) : app.settings.workspaceRoots[0] || "";
    q.focus();
    q.select();
  }

  close() {
    this.el.classList.add("hidden");
    app.view().focus();
  }

  setTab(t: Tab) {
    this.tab = t;
    this.el.dataset.tab = t;
    this.el.querySelectorAll(".find-tab").forEach((b) => b.classList.toggle("active", (b as HTMLElement).dataset.tab === t));
  }

  say(msg: string, kind: "ok" | "warn" | "err" = "ok") {
    this.status.textContent = msg;
    this.status.className = `find-status ${kind}`;
    app.flash(msg);
  }

  opts(): SearchOptions & { backward: boolean; wrap: boolean; inSelection: boolean } {
    const c = (n: string) => (this.f[n] as HTMLInputElement).checked;
    const mode = (["normal", "extended", "regex"] as SearchMode[]).find((m) => (this.f[`mode-${m}`] as HTMLInputElement).checked) || "normal";
    return {
      query: (this.f.query as HTMLInputElement).value,
      mode, matchCase: c("matchCase"), wholeWord: c("wholeWord"), dotMatchesNewline: c("dotNewline"),
      backward: c("backward"), wrap: c("wrap"), inSelection: c("inSelection"),
    };
  }

  regex(o = this.opts()): RegExp | null {
    if (!o.query) { this.say("Find what is empty", "warn"); return null; }
    try { return buildRegex(o); } catch (e: any) { this.say("Invalid regular expression: " + e.message, "err"); return null; }
  }

  remember() {
    const q = (this.f.query as HTMLInputElement).value;
    const r = (this.f.replace as HTMLInputElement).value;
    const fh = [q, ...app.settings.findHistory.filter((x) => x !== q)].filter(Boolean).slice(0, 20);
    const rh = [r, ...app.settings.replaceHistory.filter((x) => x !== r)].filter(Boolean).slice(0, 20);
    app.setSettings({ findHistory: fh, replaceHistory: rh });
    this.refreshHistory();
  }

  refreshHistory() {
    $("#find-history", this.el)?.replaceChildren(...app.settings.findHistory.map((x) => h("option", { value: x })));
    $("#replace-history", this.el)?.replaceChildren(...app.settings.replaceHistory.map((x) => h("option", { value: x })));
  }

  scope(v: EditorView, o: { inSelection: boolean }) {
    const m = v.state.selection.main;
    if (o.inSelection && !m.empty) return { from: m.from, to: m.to };
    return { from: 0, to: v.state.doc.length };
  }

  matchesIn(v: EditorView, re: RegExp, o: { inSelection: boolean }) {
    const sc = this.scope(v, o);
    const text = v.state.sliceDoc(sc.from, sc.to);
    return findAll(text, re).map((m) => ({ from: m.from + sc.from, to: m.to + sc.from }));
  }

  findNext(reverse = false, quiet = false): boolean {
    const o = this.opts();
    const re = this.regex(o);
    if (!re) return false;
    this.remember();
    const v = app.view();
    const back = o.backward !== reverse;
    const all = findAll(v.state.doc.toString(), re);
    const sel = v.state.selection.main;
    let hit = back ? [...all].reverse().find((m) => m.to <= sel.from && m.from < sel.from) : all.find((m) => m.from >= sel.to && !(m.from === sel.from && m.to === sel.to));
    let wrapped = false;
    if (!hit && o.wrap && all.length) { hit = back ? all[all.length - 1] : all[0]; wrapped = true; }
    if (!hit) { if (!quiet) this.say(`Find: Can't find the text "${o.query}"`, "warn"); return false; }
    v.dispatch({ selection: EditorSelection.single(hit.from, hit.to), effects: EditorView.scrollIntoView(hit.from, { y: "center" }) });
    if (!quiet) this.say(wrapped ? "Find: reached the end of the document, continued from the other end" : "", wrapped ? "warn" : "ok");
    return true;
  }

  count() {
    const o = this.opts();
    const re = this.regex(o);
    if (!re) return;
    const n = this.matchesIn(app.view(), re, o).length;
    this.say(`Count: ${n} match${n === 1 ? "" : "es"}`);
  }

  findAllDocs(all: boolean) {
    const o = this.opts();
    const re = this.regex(o);
    if (!re) return;
    this.remember();
    const docs: Doc[] = all ? app.allDocs() : [app.current()!];
    const g: ResultGroup = { title: `Search "${o.query}"`, files: [] };
    for (const d of docs) {
      const v = app.viewFor(d);
      const st = v ? v.state : app.liveState(d);
      const text = st.doc.toString();
      let matches = findAll(text, re);
      if (!all && o.inSelection && v) { const sc = this.scope(v, o); matches = matches.filter((m) => m.from >= sc.from && m.to <= sc.to); }
      if (!matches.length) continue;
      g.files.push({
        name: d.path || d.title,
        hits: matches.map((m) => {
          const line = st.doc.lineAt(m.from);
          return { docId: d.id, line: line.number, col: m.from - line.from, length: Math.min(m.to, line.to) - m.from, text: line.text.slice(0, 500) };
        }),
      });
    }
    addResults(g);
    const n = g.files.reduce((a, f) => a + f.hits.length, 0);
    this.say(`Find All: ${n} hit${n === 1 ? "" : "s"} in ${g.files.length} document${g.files.length === 1 ? "" : "s"}`);
  }

  replaceOne() {
    const o = this.opts();
    const re = this.regex(o);
    if (!re) return;
    this.remember();
    const v = app.view();
    const sel = v.state.selection.main;
    const selected = v.state.sliceDoc(sel.from, sel.to);
    const single = buildRegex(o, false);
    const m = single.exec(selected);
    if (!sel.empty && m && m.index === 0 && m[0].length === selected.length) {
      const rep = selected.replace(single, expandReplacement(o, (this.f.replace as HTMLInputElement).value));
      v.dispatch({ changes: { from: sel.from, to: sel.to, insert: rep }, selection: { anchor: sel.from + rep.length } });
    }
    if (!this.findNext(false, true)) this.say("Replace: no more occurrences", "warn");
  }

  replaceAll(allDocs: boolean) {
    const o = this.opts();
    const re = this.regex(o);
    if (!re) return;
    this.remember();
    const rep = expandReplacement(o, (this.f.replace as HTMLInputElement).value);
    let total = 0, docsTouched = 0;
    const docs = allDocs ? app.allDocs() : [app.current()!];
    for (const d of docs) {
      if (d.readOnly) continue;
      const v = app.viewFor(d);
      const st = v ? v.state : app.liveState(d);
      const sc = !allDocs && v ? this.scope(v, o) : { from: 0, to: st.doc.length };
      const text = st.sliceDoc(sc.from, sc.to);
      const n = findAll(text, re).length;
      if (!n) continue;
      const out = text.replace(re, rep);
      total += n; docsTouched++;
      if (v) v.dispatch({ changes: { from: sc.from, to: sc.to, insert: out } });
      else {
        const pi = app.panes.findIndex((p) => p.docs.includes(d.id));
        app.activate(d.id, pi, false);
        app.view().dispatch({ changes: { from: sc.from, to: sc.to, insert: out } });
      }
    }
    this.say(allDocs ? `Replace All: ${total} occurrences replaced in ${docsTouched} documents` : `Replace All: ${total} occurrence${total === 1 ? " was" : "s were"} replaced`);
  }

  async findInFiles(replace: boolean) {
    const o = this.opts();
    const re = this.regex(o);
    if (!re) return;
    const dir = (this.f.dir as HTMLInputElement).value.trim();
    if (!dir) { this.say("Choose a directory", "warn"); return; }
    if (replace) {
      const r = await npp.message({ type: "warning", message: `Replace all occurrences of "${o.query}" in all files in ${dir}?`, detail: "Files are changed on disk. This can't be undone from the editor.", buttons: ["Replace", "Cancel"], defaultId: 1, cancelId: 1 });
      if (r !== 0) return;
    }
    this.remember();
    this.say("Searching…");
    const res = await npp.findInFiles({
      ...o, dir, filters: (this.f.filters as HTMLInputElement).value || "*.*",
      subfolders: (this.f.subfolders as HTMLInputElement).checked, hidden: (this.f.hidden as HTMLInputElement).checked,
      replace: replace ? (this.f.replace as HTMLInputElement).value : undefined,
    });
    const byFile = new Map<string, any[]>();
    for (const hit of res.hits) { if (!byFile.has(hit.path)) byFile.set(hit.path, []); byFile.get(hit.path)!.push(hit); }
    addResults({
      title: `${replace ? "Replace" : "Search"} "${o.query}" in ${dir}`,
      files: [...byFile.entries()].map(([p, hits]) => ({ name: p, hits: hits.map((x) => ({ path: p, line: x.line, col: x.col, length: x.length, text: x.text })) })),
    });
    this.say(`${replace ? `Replace in Files: ${res.replaced} occurrences replaced` : `Find in Files: ${res.hits.length} hits`} in ${res.filesMatched} of ${res.filesSearched} files searched`);
    if (replace) for (const d of app.allDocs()) if (d.path && byFile.has(d.path)) app.reloadDoc(d, undefined, true);
  }

  markAll(style = 1) {
    const o = this.opts();
    const re = this.regex(o);
    if (!re) return;
    this.remember();
    const v = app.view();
    const ms = this.matchesIn(v, re, o);
    const effects: any[] = [];
    if ((this.f.purge as HTMLInputElement).checked) effects.push(clearMarks.of(style));
    effects.push(addMarks.of({ style, ranges: ms }));
    if ((this.f.bookmarkLine as HTMLInputElement).checked) {
      const lines = new Set<number>();
      for (const m of ms) lines.add(v.state.doc.lineAt(m.from).from);
      const existing = new Set<number>();
      v.state.field(bookmarksField, false)?.between(0, v.state.doc.length, (f: number) => { existing.add(f); });
      for (const l of lines) if (!existing.has(l)) effects.push(toggleBookmark.of(l));
    }
    v.dispatch({ effects });
    this.say(`Mark: ${ms.length} match${ms.length === 1 ? "" : "es"}`);
  }

  copyMarked() {
    const st = app.view().state;
    const t = markedRanges(st, 1).map((r) => st.sliceDoc(r.from, r.to)).join("\n");
    npp.clipboardWrite(t);
    this.say("Marked text copied");
  }

  // Style all occurrences of the token under the cursor (Search > Style All Occurrences)
  styleToken(style: number) {
    const w = app.wordAtCursor();
    if (!w) return;
    const re = buildRegex({ query: w.text, mode: "normal", matchCase: true, wholeWord: /^\w+$/.test(w.text) });
    const v = app.view();
    v.dispatch({ effects: addMarks.of({ style, ranges: findAll(v.state.doc.toString(), re) }) });
  }

  jumpMark(style: number, dir: 1 | -1) {
    const v = app.view();
    const ranges = markedRanges(v.state, style);
    if (!ranges.length) return;
    const head = v.state.selection.main;
    const r = dir === 1 ? ranges.find((x) => x.from > head.from) || ranges[0] : [...ranges].reverse().find((x) => x.from < head.from) || ranges[ranges.length - 1];
    app.selectRange(r.from, r.to);
  }

  selectAndFind(reverse: boolean) {
    const w = app.wordAtCursor();
    if (!w) return;
    (this.f.query as HTMLInputElement).value = w.text;
    (this.f["mode-normal"] as HTMLInputElement).checked = true;
    app.view().dispatch({ selection: { anchor: reverse ? w.from : w.to } });
    this.findNext(reverse);
  }

  openIncr() {
    this.incr.classList.remove("hidden");
    const v = app.view();
    (this as any)._incrFrom = v.state.selection.main.from;
    const sel = v.state.selection.main;
    if (!sel.empty) this.incrInput.value = v.state.sliceDoc(sel.from, sel.to).split("\n")[0];
    this.incrInput.focus();
    this.incrInput.select();
  }
  closeIncr() {
    this.incr.classList.add("hidden");
    app.view().dispatch({ effects: setHighlight.of([]) });
    app.view().focus();
  }
  incrStep(dir: 1 | -1) {
    const q = this.incrInput.value;
    if (!q) return;
    const v = app.view();
    const re = buildRegex({ query: q, mode: "normal", matchCase: (this as any)._incrCase.checked, wholeWord: false });
    const all = findAll(v.state.doc.toString(), re);
    if (!all.length) return;
    const sel = v.state.selection.main;
    const hit = dir === 1 ? all.find((m) => m.from > sel.from) || all[0] : [...all].reverse().find((m) => m.from < sel.from) || all[all.length - 1];
    (this as any)._incrFrom = hit.from;
    v.dispatch({ selection: { anchor: hit.from, head: hit.to }, effects: EditorView.scrollIntoView(hit.from, { y: "center" }) });
  }

  async charRange() {
    const { prompt } = await import("./dialogs");
    const r = await prompt("Find characters in range", [
      { name: "range", label: "Range", type: "select", options: [["nonascii", "Non-ASCII characters (128-255 and beyond)"], ["ascii", "ASCII characters (0-127)"], ["custom", "My range"]], value: "nonascii" },
      { name: "from", label: "From (code)", value: "128" },
      { name: "to", label: "To (code)", value: "255" },
    ]);
    if (!r) return;
    let lo = 0, hi = 0x10ffff;
    if (r.range === "ascii") { lo = 0; hi = 127; }
    else if (r.range === "nonascii") { lo = 128; hi = 0x10ffff; }
    else { lo = Number(r.from); hi = Number(r.to); }
    const v = app.view();
    const st = v.state;
    const text = st.doc.toString();
    const from = st.selection.main.to;
    for (let pass = 0; pass < 2; pass++) {
      const start = pass === 0 ? from : 0;
      const end = pass === 0 ? text.length : from;
      for (let i = start; i < end; i++) {
        const c = text.codePointAt(i)!;
        if (c >= lo && c <= hi) { app.selectRange(i, i + (c > 0xffff ? 2 : 1)); return; }
      }
    }
    app.flash("No characters in that range");
  }
}


export function initFind() {
  const f = new FindDialog();
  app.find = f;
  app.register("search.find", () => f.open("find"));
  app.register("search.replace", () => f.open("replace"));
  app.register("search.findInFiles", () => f.open("fif"));
  app.register("search.mark", () => f.open("mark"));
  app.register("search.findNext", () => f.findNext(false));
  app.register("search.findPrev", () => f.findNext(true));
  app.register("search.findNextF3", () => f.findNext(false));
  app.register("search.findPrevF3", () => f.findNext(true));
  app.register("search.selectFindNext", () => f.selectAndFind(false));
  app.register("search.selectFindPrev", () => f.selectAndFind(true));
  app.register("search.incremental", () => f.openIncr());
  app.register("search.charRange", () => f.charRange());
  for (const n of [1, 2, 3, 4, 5]) {
    app.register(`mark.style${n}`, () => f.styleToken(n));
    app.register(`mark.clear${n}`, () => app.view().dispatch({ effects: clearMarks.of(n) }));
  }
  app.register("mark.clearAll", () => app.view().dispatch({ effects: clearMarks.of(0) }));
  for (const n of [0, 1, 2, 3, 4, 5]) {
    app.register(`mark.next${n}`, () => f.jumpMark(n || 1, 1));
    app.register(`mark.prev${n}`, () => f.jumpMark(n || 1, -1));
  }
}
