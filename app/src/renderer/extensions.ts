import { EditorView, Decoration, DecorationSet, ViewPlugin, ViewUpdate, WidgetType, gutter, GutterMarker } from "@codemirror/view";
import { StateField, StateEffect, RangeSet, RangeSetBuilder, Facet, EditorState, Range } from "@codemirror/state";

// ---------- Mark styles (Search > Mark, Style All Occurrences) ----------
export const addMarks = StateEffect.define<{ style: number; ranges: { from: number; to: number }[] }>();
export const clearMarks = StateEffect.define<number>(); // 0 = all styles

const markDecos = [1, 2, 3, 4, 5].map((n) => Decoration.mark({ class: `npp-mark npp-mark${n}`, attributes: { "data-style": String(n) } }));

export const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearMarks)) {
        const style = e.value;
        set = style === 0 ? Decoration.none : set.update({ filter: (_f, _t, d) => d.spec.attributes?.["data-style"] !== String(style) });
      } else if (e.is(addMarks)) {
        const deco = markDecos[e.value.style - 1];
        const ranges: Range<Decoration>[] = e.value.ranges.filter((r) => r.to > r.from).map((r) => deco.range(r.from, r.to));
        set = set.update({ add: ranges, sort: true });
      }
    }
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function markedRanges(state: EditorState, style = 0): { from: number; to: number; style: number }[] {
  const out: { from: number; to: number; style: number }[] = [];
  state.field(marksField, false)?.between(0, state.doc.length, (from, to, d) => {
    const s = Number(d.spec.attributes?.["data-style"]);
    if (!style || s === style) out.push({ from, to, style: s });
  });
  return out;
}

// ---------- Bookmarks ----------
export const toggleBookmark = StateEffect.define<number>(); // line start pos
export const setBookmarks = StateEffect.define<number[]>();

class BookmarkMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement("div");
    el.className = "npp-bookmark";
    return el;
  }
}
const bookmarkMarker = new BookmarkMarker();

export const bookmarksField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(toggleBookmark)) {
        let has = false;
        set.between(e.value, e.value, () => { has = true; });
        set = has ? set.update({ filter: (from) => from !== e.value }) : set.update({ add: [bookmarkMarker.range(e.value)], sort: true });
      } else if (e.is(setBookmarks)) {
        const b = new RangeSetBuilder<GutterMarker>();
        for (const p of [...new Set(e.value)].sort((a, c) => a - c)) b.add(p, p, bookmarkMarker);
        set = b.finish();
      }
    }
    // Keep one marker per line, anchored at line start.
    return set;
  },
});

export function bookmarkLines(state: EditorState): number[] {
  const lines = new Set<number>();
  state.field(bookmarksField, false)?.between(0, state.doc.length, (from) => { lines.add(state.doc.lineAt(from).number); });
  return [...lines].sort((a, b) => a - b);
}

export const bookmarkGutter = [
  bookmarksField,
  gutter({
    class: "npp-bookmark-gutter",
    markers: (v) => v.state.field(bookmarksField),
    initialSpacer: () => bookmarkMarker,
    domEventHandlers: {
      mousedown(view, line) {
        view.dispatch({ effects: toggleBookmark.of(line.from) });
        return true;
      },
    },
  }),
];

// ---------- Show End of Line ----------
export const eolLabel = Facet.define<string, string>({ combine: (v) => v[0] || "LF" });

class EolWidget extends WidgetType {
  constructor(readonly label: string) { super(); }
  eq(o: EolWidget) { return o.label === this.label; }
  toDOM() {
    const s = document.createElement("span");
    s.className = "npp-eol";
    s.textContent = this.label;
    return s;
  }
  ignoreEvent() { return true; }
}

export const showEolPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = this.build(view); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.startState.facet(eolLabel) !== u.state.facet(eolLabel)) this.decorations = this.build(u.view);
    }
    build(view: EditorView) {
      const b = new RangeSetBuilder<Decoration>();
      const label = view.state.facet(eolLabel);
      const w = Decoration.widget({ widget: new EolWidget(label), side: 1 });
      for (const { from, to } of view.visibleRanges) {
        let pos = from;
        while (pos <= to) {
          const line = view.state.doc.lineAt(pos);
          if (line.number < view.state.doc.lines) b.add(line.to, line.to, w);
          pos = line.to + 1;
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

// ---------- Indent guides ----------
export const indentGuidePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = this.build(view); }
    update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
    build(view: EditorView) {
      const b = new RangeSetBuilder<Decoration>();
      const tab = view.state.tabSize;
      const deco = Decoration.mark({ class: "npp-indent-guide", attributes: { style: `background-size: ${tab}ch 100%` } });
      for (const { from, to } of view.visibleRanges) {
        let pos = from;
        while (pos <= to) {
          const line = view.state.doc.lineAt(pos);
          const m = /^[ \t]+/.exec(line.text);
          if (m && m[0].length >= 1 && line.text.length > m[0].length) b.add(line.from, line.from + m[0].length, deco);
          pos = line.to + 1;
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

// ---------- Overwrite (OVR) mode ----------
export const overwrite = { on: false };
export const overwriteHandler = EditorView.inputHandler.of((view, from, to, text) => {
  if (!overwrite.on || from !== to || text.includes("\n")) return false;
  const line = view.state.doc.lineAt(from);
  const end = Math.min(line.to, from + text.length);
  view.dispatch({ changes: { from, to: end, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.type" });
  return true;
});

// ---------- Incremental-search highlight ----------
export const setHighlight = StateEffect.define<{ from: number; to: number }[]>();
const hlDeco = Decoration.mark({ class: "cm-searchMatch" });
export const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) if (e.is(setHighlight)) set = Decoration.set(e.value.filter((r) => r.to > r.from).map((r) => hlDeco.range(r.from, r.to)), true);
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------- Compare (diff) line highlight ----------
export const setDiffLines = StateEffect.define<{ added: number[]; removed: number[]; changed: number[] }>();
export const diffField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDiffLines)) {
      const ranges: Range<Decoration>[] = [];
      const add = (lines: number[], cls: string) => {
        for (const n of lines) if (n >= 1 && n <= tr.state.doc.lines) ranges.push(Decoration.line({ class: cls }).range(tr.state.doc.line(n).from));
      };
      add(e.value.added, "npp-diff-added");
      add(e.value.removed, "npp-diff-removed");
      add(e.value.changed, "npp-diff-changed");
      set = Decoration.set(ranges, true);
    }
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});
