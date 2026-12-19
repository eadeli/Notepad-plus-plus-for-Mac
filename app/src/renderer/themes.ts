import { EditorView } from "@codemirror/view";
import { Extension } from "@codemirror/state";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

export interface ThemeDef {
  name: string;
  dark: boolean;
  bg: string; fg: string; gutterBg: string; gutterFg: string; lineHl: string; selection: string;
  caret: string; matchBracket: string; smart: string; foldBg: string; indentGuide: string;
  keyword: string; string: string; comment: string; number: string; type: string; func: string;
  operator: string; tag: string; attr: string; variable: string; constant: string; meta: string; heading: string; link: string; invalid: string;
  chrome: { bg: string; panel: string; border: string; text: string; muted: string; tabActive: string; tabInactive: string; accent: string; hover: string };
}

export const THEMES: ThemeDef[] = [
  {
    name: "Default (Notepad++ light)", dark: false,
    bg: "#ffffff", fg: "#000000", gutterBg: "#e4e4e4", gutterFg: "#808080", lineHl: "#e8e8ff", selection: "#c0c0c0",
    caret: "#8000ff", matchBracket: "#ff000040", smart: "#00ff0055", foldBg: "#f2f2f2", indentGuide: "#c0c0c0",
    keyword: "#0000ff", string: "#808080", comment: "#008000", number: "#ff8000", type: "#8000ff", func: "#000080",
    operator: "#000080", tag: "#0000ff", attr: "#ff0000", variable: "#000000", constant: "#8000ff", meta: "#804000", heading: "#0000ff", link: "#0000ff", invalid: "#ff0000",
    chrome: { bg: "#f0f0f0", panel: "#fafafa", border: "#c8c8c8", text: "#1e1e1e", muted: "#6b6b6b", tabActive: "#ffffff", tabInactive: "#dcdcdc", accent: "#f5a623", hover: "#e5f1fb" },
  },
  {
    name: "Obsidian (dark)", dark: true,
    bg: "#293134", fg: "#e0e2e4", gutterBg: "#3f4b4e", gutterFg: "#81969a", lineHl: "#2f393c", selection: "#4f5f62",
    caret: "#ffffff", matchBracket: "#e8e2b740", smart: "#678cb155", foldBg: "#3f4b4e", indentGuide: "#4f5f62",
    keyword: "#93c763", string: "#ec7600", comment: "#66747b", number: "#ffcd22", type: "#678cb1", func: "#a082bd",
    operator: "#e8e2b7", tag: "#8ac763", attr: "#678cb1", variable: "#e0e2e4", constant: "#a082bd", meta: "#a082bd", heading: "#93c763", link: "#678cb1", invalid: "#ff6060",
    chrome: { bg: "#22292b", panel: "#2b3336", border: "#3f4b4e", text: "#e0e2e4", muted: "#8a9a9e", tabActive: "#293134", tabInactive: "#1c2224", accent: "#93c763", hover: "#34403f" },
  },
  {
    name: "Monokai", dark: true,
    bg: "#272822", fg: "#f8f8f2", gutterBg: "#2f3029", gutterFg: "#90908a", lineHl: "#3e3d32", selection: "#49483e",
    caret: "#f8f8f0", matchBracket: "#a6e22e40", smart: "#e6db7455", foldBg: "#3e3d32", indentGuide: "#464741",
    keyword: "#f92672", string: "#e6db74", comment: "#75715e", number: "#ae81ff", type: "#66d9ef", func: "#a6e22e",
    operator: "#f92672", tag: "#f92672", attr: "#a6e22e", variable: "#f8f8f2", constant: "#ae81ff", meta: "#fd971f", heading: "#a6e22e", link: "#66d9ef", invalid: "#f44747",
    chrome: { bg: "#1e1f1c", panel: "#272822", border: "#3e3d32", text: "#f8f8f2", muted: "#90908a", tabActive: "#272822", tabInactive: "#1a1b17", accent: "#a6e22e", hover: "#3e3d32" },
  },
  {
    name: "Solarized Light", dark: false,
    bg: "#fdf6e3", fg: "#586e75", gutterBg: "#eee8d5", gutterFg: "#93a1a1", lineHl: "#eee8d5", selection: "#e0d9c3",
    caret: "#657b83", matchBracket: "#dc322f30", smart: "#b5890055", foldBg: "#eee8d5", indentGuide: "#ddd6c1",
    keyword: "#859900", string: "#2aa198", comment: "#93a1a1", number: "#d33682", type: "#b58900", func: "#268bd2",
    operator: "#657b83", tag: "#268bd2", attr: "#b58900", variable: "#586e75", constant: "#cb4b16", meta: "#cb4b16", heading: "#cb4b16", link: "#6c71c4", invalid: "#dc322f",
    chrome: { bg: "#eee8d5", panel: "#fdf6e3", border: "#d6cfb8", text: "#586e75", muted: "#93a1a1", tabActive: "#fdf6e3", tabInactive: "#e4ddc8", accent: "#268bd2", hover: "#e8e1cb" },
  },
  {
    name: "Solarized Dark", dark: true,
    bg: "#002b36", fg: "#93a1a1", gutterBg: "#073642", gutterFg: "#586e75", lineHl: "#073642", selection: "#0f4b5a",
    caret: "#93a1a1", matchBracket: "#dc322f40", smart: "#b5890055", foldBg: "#073642", indentGuide: "#0c4351",
    keyword: "#859900", string: "#2aa198", comment: "#586e75", number: "#d33682", type: "#b58900", func: "#268bd2",
    operator: "#93a1a1", tag: "#268bd2", attr: "#b58900", variable: "#93a1a1", constant: "#cb4b16", meta: "#cb4b16", heading: "#cb4b16", link: "#6c71c4", invalid: "#dc322f",
    chrome: { bg: "#00212b", panel: "#002b36", border: "#0c4351", text: "#93a1a1", muted: "#586e75", tabActive: "#002b36", tabInactive: "#00161c", accent: "#268bd2", hover: "#073642" },
  },
  {
    name: "Deep Black", dark: true,
    bg: "#000000", fg: "#d4d4d4", gutterBg: "#111111", gutterFg: "#6e6e6e", lineHl: "#141414", selection: "#264f78",
    caret: "#ffffff", matchBracket: "#ffffff30", smart: "#4ec9b055", foldBg: "#1a1a1a", indentGuide: "#2a2a2a",
    keyword: "#569cd6", string: "#ce9178", comment: "#6a9955", number: "#b5cea8", type: "#4ec9b0", func: "#dcdcaa",
    operator: "#d4d4d4", tag: "#569cd6", attr: "#9cdcfe", variable: "#9cdcfe", constant: "#4fc1ff", meta: "#c586c0", heading: "#569cd6", link: "#3794ff", invalid: "#f44747",
    chrome: { bg: "#0b0b0b", panel: "#121212", border: "#2a2a2a", text: "#d4d4d4", muted: "#858585", tabActive: "#000000", tabInactive: "#1b1b1b", accent: "#0a84ff", hover: "#1f1f1f" },
  },
];

export const MARK_COLORS = ["#00ffff", "#ff8000", "#ffff00", "#8000ff", "#008000"]; // Notepad++'s 5 styles
export const TAB_COLORS = ["", "#f4d03f", "#58d68d", "#5dade2", "#f5b041", "#ec7063"];

export function editorTheme(th: ThemeDef, fontFamily: string, fontSize: number): Extension {
  const view = EditorView.theme(
    {
      "&": { color: th.fg, backgroundColor: th.bg, fontSize: fontSize + "px", height: "100%" },
      ".cm-scroller": { fontFamily, lineHeight: "1.45" },
      ".cm-content": { caretColor: th.caret },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: th.caret, borderLeftWidth: "2px" },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: th.selection + " !important" },
      ".cm-activeLine": { backgroundColor: th.lineHl },
      ".cm-activeLineGutter": { backgroundColor: th.lineHl, color: th.fg },
      ".cm-gutters": { backgroundColor: th.gutterBg, color: th.gutterFg, borderRight: `1px solid ${th.chrome.border}` },
      ".cm-foldGutter": { backgroundColor: th.foldBg },
      "&.cm-focused .cm-matchingBracket": { backgroundColor: th.matchBracket, outline: `1px solid ${th.matchBracket}` },
      ".cm-selectionMatch": { backgroundColor: th.smart },
      ".cm-searchMatch": { backgroundColor: th.smart, outline: "1px solid #888" },
      ".cm-foldPlaceholder": { backgroundColor: th.foldBg, color: th.gutterFg, border: `1px solid ${th.chrome.border}` },
      ".cm-tooltip": { backgroundColor: th.chrome.panel, color: th.chrome.text, border: `1px solid ${th.chrome.border}` },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: th.chrome.accent, color: th.dark ? "#000" : "#fff" },
      ".cm-panels": { backgroundColor: th.chrome.panel, color: th.chrome.text },
      ".cm-highlightSpace": { backgroundImage: `radial-gradient(circle at 50% 55%, ${th.gutterFg} 15%, transparent 5%)` },
      ".cm-highlightTab": { backgroundImage: "none", position: "relative" },
      ".cm-highlightTab::before": { content: "'→'", position: "absolute", color: th.gutterFg, opacity: "0.8" },
      ".cm-trailingSpace": { backgroundColor: "transparent" },
      ".npp-eol": { color: th.gutterFg, fontSize: "0.7em", opacity: "0.85", padding: "0 2px", border: `1px solid ${th.gutterFg}`, borderRadius: "2px", marginLeft: "2px", verticalAlign: "middle" },
      ".npp-indent-guide": { backgroundImage: `linear-gradient(to right, ${th.indentGuide} 1px, transparent 1px)` },
      ".cm-lineWrapping .cm-line": {},
    },
    { dark: th.dark },
  );
  const hl = HighlightStyle.define([
    { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword], color: th.keyword, fontWeight: "bold" },
    { tag: [t.string, t.special(t.string), t.regexp, t.character], color: th.string },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: th.comment, fontStyle: th.dark ? "italic" : "normal" },
    { tag: [t.number, t.integer, t.float], color: th.number },
    { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: th.type },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: th.func },
    { tag: [t.operator, t.punctuation, t.bracket, t.derefOperator], color: th.operator },
    { tag: [t.tagName, t.angleBracket], color: th.tag },
    { tag: [t.attributeName, t.propertyName], color: th.attr },
    { tag: [t.variableName, t.labelName], color: th.variable },
    { tag: [t.bool, t.null, t.atom, t.constant(t.variableName), t.self], color: th.constant },
    { tag: [t.meta, t.processingInstruction, t.annotation, t.special(t.variableName)], color: th.meta },
    { tag: [t.heading, t.heading1, t.heading2, t.heading3], color: th.heading, fontWeight: "bold" },
    { tag: [t.link, t.url], color: th.link, textDecoration: "underline" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.strong, fontWeight: "bold" },
    { tag: t.strikethrough, textDecoration: "line-through" },
    { tag: t.invalid, color: th.invalid },
  ]);
  return [view, syntaxHighlighting(hl)];
}

export function applyChrome(th: ThemeDef) {
  const r = document.documentElement.style;
  const c = th.chrome;
  r.setProperty("--bg", c.bg);
  r.setProperty("--panel", c.panel);
  r.setProperty("--border", c.border);
  r.setProperty("--text", c.text);
  r.setProperty("--muted", c.muted);
  r.setProperty("--tab-active", c.tabActive);
  r.setProperty("--tab-inactive", c.tabInactive);
  r.setProperty("--accent", c.accent);
  r.setProperty("--hover", c.hover);
  r.setProperty("--editor-bg", th.bg);
  r.setProperty("--editor-fg", th.fg);
  document.documentElement.classList.toggle("dark", th.dark);
  MARK_COLORS.forEach((col, i) => r.setProperty(`--mark${i + 1}`, col));
}
