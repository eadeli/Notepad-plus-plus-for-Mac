import { marked } from "marked";
import DOMPurify from "dompurify";
import { EditorView } from "@codemirror/view";
import { app, Doc } from "./app";
import { npp, h, $ } from "./api";
import { compare, prompt } from "./dialogs";
import { NORMAL_TEXT } from "./languages";

const MODELS: [string, string][] = [
  ["claude-opus-5-5", "Claude Opus 5.5"],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5"],
  ["claude-haiku-5-5", "Claude Haiku 5.5"],
  ["claude-fable-5-2", "Claude Fable 5.2"],
];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

let busy = false;
let currentBubble: HTMLElement | null = null;
let currentText = "";
let renderTimer: any = null;
let msgs: HTMLElement;
let input: HTMLTextAreaElement;
let sendBtn: HTMLButtonElement;
let ctxSelect: HTMLSelectElement;
let ctxInfo: HTMLElement;

function langOf(d: Doc) { return d.lang === NORMAL_TEXT ? "text" : d.lang.replace(/^udl:/, ""); }

function docBlock(d: Doc, text: string, extra = ""): string {
  return `<document id="${d.id}" name="${app.displayName(d)}" path="${d.path || ""}" language="${langOf(d)}"${extra}>\n${text}\n</document>`;
}

function buildContext(): { text: string; label: string } {
  const mode = ctxSelect.value;
  const d = app.current();
  if (!d || mode === "none") return { text: "", label: "" };
  const st = app.view().state;
  if (mode === "selection") {
    const m = st.selection.main;
    if (m.empty) return buildFile(d, "current file (no selection)");
    const a = st.doc.lineAt(m.from).number, b = st.doc.lineAt(m.to).number;
    return { text: docBlock(d, st.sliceDoc(m.from, m.to), ` selection="lines ${a}-${b}"`), label: `selection in ${app.displayName(d)} (lines ${a}-${b})` };
  }
  if (mode === "file") return buildFile(d, app.displayName(d));
  const all = app.allDocs();
  return { text: all.map((x) => docBlock(x, app.docText(x).toString(), x === d ? ' active="true"' : "")).join("\n\n"), label: `${all.length} open documents` };
}
function buildFile(d: Doc, label: string) {
  return { text: docBlock(d, app.docText(d).toString(), ' scope="whole file"'), label };
}

function updateCtxInfo() {
  if (!ctxInfo) return;
  const c = buildContext();
  ctxInfo.textContent = c.label ? `Sends: ${c.label}` : "Sends: your message only";
}

function addMsg(kind: "user" | "assistant" | "tool" | "notice" | "error", content: string | HTMLElement): HTMLElement {
  const el = h("div", { class: `cl-msg cl-${kind}` });
  if (typeof content === "string") el.textContent = content;
  else el.append(content);
  msgs.append(el);
  msgs.scrollTop = msgs.scrollHeight;
  return el;
}

function renderMarkdown(el: HTMLElement, text: string) {
  el.innerHTML = DOMPurify.sanitize(marked.parse(text, { async: false }) as string);
  el.querySelectorAll("pre > code").forEach((code) => {
    const pre = code.parentElement!;
    if (pre.querySelector(".cl-code-tools")) return;
    const lang = (code.className.match(/language-(\S+)/) || [])[1] || "";
    const get = () => (code.textContent || "").replace(/\n$/, "");
    const tools = h("div", { class: "cl-code-tools" },
      lang ? h("span", { class: "cl-lang" }, lang) : null,
      h("button", { title: "Copy", onclick: () => { npp.clipboardWrite(get()); app.flash("Copied"); } }, "Copy"),
      h("button", { title: "Replace the editor selection (or whole document when nothing is selected)", onclick: () => applyReplace(get()) }, "Replace selection"),
      h("button", { title: "Insert at the cursor", onclick: () => { const v = app.view(); v.dispatch(v.state.replaceSelection(get())); v.focus(); } }, "Insert"),
      h("button", { title: "Open in a new tab", onclick: () => { const ext = langExt(lang); app.newDoc(get(), ext ? `claude.${ext}` : undefined); } }, "New tab"),
      h("button", { title: "Compare with the current document", onclick: () => { const d = app.current(); if (d) compare(app.displayName(d), app.docText(d).toString(), "Claude's version", get()); } }, "Compare"),
    );
    pre.prepend(tools);
  });
}

function langExt(lang: string): string {
  const map: Record<string, string> = { javascript: "js", js: "js", typescript: "ts", ts: "ts", python: "py", py: "py", json: "json", html: "html", css: "css", markdown: "md", md: "md", bash: "sh", sh: "sh", shell: "sh", zsh: "sh", c: "c", cpp: "cpp", "c++": "cpp", java: "java", go: "go", rust: "rs", ruby: "rb", php: "php", sql: "sql", xml: "xml", yaml: "yaml", yml: "yaml", swift: "swift", kotlin: "kt", csharp: "cs", cs: "cs", lua: "lua", perl: "pl", r: "r", tsx: "tsx", jsx: "jsx" };
  return map[lang.toLowerCase()] || "";
}

function applyReplace(text: string) {
  const v = app.view();
  const m = v.state.selection.main;
  if (m.empty) {
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
    app.flash("Replaced the whole document (Cmd+Z to undo)");
  } else {
    v.dispatch({ changes: { from: m.from, to: m.to, insert: text }, selection: { anchor: m.from, head: m.from + text.length } });
    app.flash("Replaced the selection (Cmd+Z to undo)");
  }
  v.focus();
}

async function send(text: string) {
  if (busy || !text.trim()) return;
  const ctx = buildContext();
  const content = ctx.text ? `${ctx.text}\n\n${text}` : text;
  const userEl = addMsg("user", text);
  if (ctx.label) userEl.append(h("div", { class: "cl-ctx" }, `📎 ${ctx.label}`));
  input.value = "";
  busy = true;
  sendBtn.textContent = "Stop";
  sendBtn.classList.add("stop");
  currentBubble = addMsg("assistant", "");
  currentBubble.classList.add("streaming");
  currentText = "";
  npp.claude.send(content, { model: app.settings.claudeModel, effort: app.settings.claudeEffort, editMode: app.settings.claudeEdit });
}

function onEvent(ev: any) {
  switch (ev.type) {
    case "text":
      if (!currentBubble) { currentBubble = addMsg("assistant", ""); currentText = ""; }
      currentText += ev.delta;
      if (!renderTimer) renderTimer = setTimeout(() => { renderTimer = null; if (currentBubble) { renderMarkdown(currentBubble, currentText); msgs.scrollTop = msgs.scrollHeight; } }, 60);
      break;
    case "tool":
      finishBubble();
      addMsg("tool", `🔧 ${toolLabel(ev.name)}${ev.input ? ` (${ev.input})` : ""}`);
      break;
    case "toolResult":
      if (!ev.ok) addMsg("error", `Tool ${ev.name} failed: ${ev.summary}`);
      break;
    case "turn":
      currentBubble = null;
      break;
    case "notice":
      finishBubble();
      addMsg("notice", ev.message);
      break;
    case "error":
      finishBubble();
      addMsg("error", ev.message);
      break;
    case "done":
      finishBubble();
      busy = false;
      sendBtn.textContent = "Send";
      sendBtn.classList.remove("stop");
      break;
  }
}

function finishBubble() {
  if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
  if (currentBubble) {
    if (currentText) renderMarkdown(currentBubble, currentText);
    else currentBubble.remove();
    currentBubble.classList.remove("streaming");
  }
  currentBubble = null;
  currentText = "";
}

function toolLabel(name: string) {
  return ({ list_documents: "Listed open documents", read_document: "Read document", edit_document: "Edited document", set_document_content: "Rewrote document", create_document: "Created new tab" } as Record<string, string>)[name] || name;
}

// ---------- Editor tools Claude can call (edit mode) ----------
function resolveDoc(id?: unknown): Doc | null {
  if (typeof id === "string" && id) return app.docs.get(id) || app.allDocs().find((d) => app.displayName(d) === id || d.path === id) || null;
  return app.current();
}

function editDoc(d: Doc, fn: (v: EditorView) => void) {
  let v = app.viewFor(d);
  if (!v) {
    const pi = app.panes.findIndex((p) => p.docs.includes(d.id));
    app.activate(d.id, pi >= 0 ? pi : app.activePane, false);
    v = app.view();
  }
  fn(v);
}

async function execTool(name: string, input: any): Promise<{ content: string; isError?: boolean }> {
  switch (name) {
    case "list_documents": {
      const cur = app.current();
      return { content: JSON.stringify(app.allDocs().map((d) => ({ id: d.id, name: app.displayName(d), path: d.path || "", language: langOf(d), unsaved_changes: app.isDirty(d), lines: app.docText(d).lines, active: d === cur, read_only: d.readOnly })), null, 1) };
    }
    case "read_document": {
      const d = resolveDoc(input.doc_id);
      if (!d) return { content: "No such document. Call list_documents for ids.", isError: true };
      const lines = app.docText(d).toString().split("\n");
      const a = Math.max(1, input.start_line || 1), b = Math.min(lines.length, input.end_line || lines.length);
      const body = lines.slice(a - 1, b).map((l, i) => `${String(a + i).padStart(5)}\t${l}`).join("\n");
      return { content: `${app.displayName(d)} (lines ${a}-${b} of ${lines.length}):\n${body}` };
    }
    case "edit_document": {
      const d = resolveDoc(input.doc_id);
      if (!d) return { content: "No such document. Call list_documents for ids.", isError: true };
      if (d.readOnly) return { content: "The document is read-only.", isError: true };
      const text = app.docText(d).toString();
      const first = text.indexOf(input.old_text);
      if (first < 0) return { content: "old_text was not found. Read the document again and copy the exact text, including whitespace.", isError: true };
      if (text.indexOf(input.old_text, first + 1) >= 0) return { content: "old_text appears more than once. Include more surrounding lines so it is unique.", isError: true };
      editDoc(d, (v) => v.dispatch({ changes: { from: first, to: first + input.old_text.length, insert: input.new_text }, selection: { anchor: first, head: first + input.new_text.length }, effects: EditorView.scrollIntoView(first, { y: "center" }), userEvent: "input.claude" }));
      return { content: `Edited ${app.displayName(d)}. The change is unsaved; the user can review and undo it.` };
    }
    case "set_document_content": {
      const d = resolveDoc(input.doc_id);
      if (!d) return { content: "No such document.", isError: true };
      if (d.readOnly) return { content: "The document is read-only.", isError: true };
      editDoc(d, (v) => v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: input.content }, userEvent: "input.claude" }));
      return { content: `Replaced the content of ${app.displayName(d)} (${input.content.split("\n").length} lines, unsaved).` };
    }
    case "create_document": {
      const d = app.newDoc(input.content, input.name || undefined);
      return { content: `Created new tab ${app.displayName(d)} with id ${d.id} (unsaved).` };
    }
  }
  return { content: `Unknown tool ${name}`, isError: true };
}

// ---------- Panel ----------
export function toggleClaude(force?: boolean) {
  const open = force ?? $("#claude").classList.contains("hidden");
  $("#claude").classList.toggle("hidden", !open);
  $("#claude-splitter").classList.toggle("hidden", !open);
  app.setSettings({ claudeOpen: open });
  app.syncMenuState();
  if (open) { updateCtxInfo(); input.focus(); }
  else app.view().focus();
}

const QUICK: Record<string, string> = {
  "claude.explain": "Explain what this code or text does, step by step, and point out anything surprising.",
  "claude.fix": "Find bugs and problems in this. List each issue briefly, then give the complete corrected version in one code block.",
  "claude.refactor": "Refactor and improve this for readability and maintainability without changing behavior. Return the complete improved version in one code block, then a short list of what changed.",
  "claude.comment": "Add clear, useful comments and docstrings. Return the complete commented version in one code block.",
  "claude.tests": "Write thorough unit tests for this using the most common test framework for the language. Return the tests in one code block.",
  "claude.summarize": "Summarize this in a few bullet points.",
};

async function quick(id: string) {
  toggleClaude(true);
  if (id === "claude.translate") {
    const r = await prompt("Translate with Claude", [{ name: "target", label: "Translate to (programming or human language)", value: "Python" }], "Translate");
    if (!r) return;
    send(`Translate this to ${r.target}. Return the complete result in one code block.`);
    return;
  }
  send(QUICK[id]);
}

export function initClaude() {
  const modelSel = h("select", { title: "Model" }, ...MODELS.map(([v, l]) => h("option", { value: v, selected: app.settings.claudeModel === v }, l))) as HTMLSelectElement;
  const effortSel = h("select", { title: "Effort: how hard Claude thinks before answering" }, ...EFFORTS.map((e) => h("option", { value: e, selected: app.settings.claudeEffort === e }, `effort: ${e}`))) as HTMLSelectElement;
  const editChk = h("input", { type: "checkbox", checked: app.settings.claudeEdit }) as HTMLInputElement;
  modelSel.addEventListener("change", () => app.setSettings({ claudeModel: modelSel.value }));
  effortSel.addEventListener("change", () => app.setSettings({ claudeEffort: effortSel.value }));
  editChk.addEventListener("change", () => { app.setSettings({ claudeEdit: editChk.checked }); app.syncMenuState(); });

  ctxSelect = h("select", { title: "What to send with your message" },
    h("option", { value: "selection" }, "Selection (or file)"), h("option", { value: "file" }, "Current file"), h("option", { value: "all" }, "All open files"), h("option", { value: "none" }, "No context")) as HTMLSelectElement;
  ctxSelect.value = app.settings.claudeContext || "selection";
  ctxSelect.addEventListener("change", () => { app.setSettings({ claudeContext: ctxSelect.value }); updateCtxInfo(); });
  ctxInfo = h("div", { class: "cl-ctxinfo" });

  msgs = h("div", { class: "cl-messages" },
    h("div", { class: "cl-welcome" },
      h("b", {}, "Claude is connected to your editor."),
      h("p", {}, "Ask about the current selection or file, or use a quick action. Code blocks in replies have buttons to replace your selection, insert at the cursor, open in a new tab, or compare."),
      h("p", {}, "Turn on ", h("b", {}, "Edit"), " to let Claude change open documents directly. Its edits are unsaved, so you can review them and press Cmd+Z to undo."),
    ));
  input = h("textarea", { rows: "3", placeholder: "Ask Claude…  (Enter to send, Shift+Enter for a new line)", spellcheck: "true" }) as HTMLTextAreaElement;
  sendBtn = h("button", { class: "primary cl-send" }, "Send") as HTMLButtonElement;
  sendBtn.addEventListener("click", () => { if (busy) npp.claude.abort(); else send(input.value); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(input.value); }
    if (e.key === "Escape") app.view().focus();
  });

  const quickBar = h("div", { class: "cl-quick" },
    ...[["claude.explain", "Explain"], ["claude.fix", "Fix"], ["claude.refactor", "Improve"], ["claude.comment", "Comment"], ["claude.tests", "Tests"], ["claude.translate", "Translate"], ["claude.summarize", "Summarize"]]
      .map(([id, l]) => h("button", { onclick: () => quick(id) }, l)));

  const panel = $("#claude");
  panel.append(
    h("div", { class: "cl-header" },
      h("span", { class: "cl-title" }, "✳ Claude"),
      modelSel, effortSel,
      h("label", { class: "chk cl-edit", title: "Let Claude read and edit open documents with tools" }, editChk, "Edit"),
      h("button", { title: "New conversation", onclick: () => newChat() }, "New"),
      h("button", { title: "Claude settings (API key)", onclick: () => app.run("settings.claude") }, "⚙"),
      h("button", { title: "Close", onclick: () => toggleClaude(false) }, "×"),
    ),
    msgs,
    h("div", { class: "cl-compose" },
      quickBar,
      h("div", { class: "cl-ctxrow" }, h("span", {}, "Context:"), ctxSelect, ctxInfo),
      input,
      h("div", { class: "cl-sendrow" }, h("span", { class: "hint" }, "Uses your Anthropic API key or `ant auth login`."), sendBtn),
    ),
  );

  function newChat() {
    npp.claude.reset();
    msgs.querySelectorAll(".cl-msg").forEach((m) => m.remove());
    finishBubble();
  }

  npp.on("claude:event", onEvent);
  npp.on("claude:tool", async (id: number, name: string, inp: any) => {
    const r = await execTool(name, inp).catch((e) => ({ content: String(e?.message || e), isError: true }));
    npp.claude.toolResult(id, r);
  });
  app.onActiveChanged.push(updateCtxInfo);
  let selTimer: any;
  document.addEventListener("selectionchange", () => { clearTimeout(selTimer); selTimer = setTimeout(updateCtxInfo, 300); });
  app.panes.forEach((p) => p.view.dom.addEventListener("mouseup", () => setTimeout(updateCtxInfo, 50)));

  app.register("claude.toggle", () => toggleClaude());
  app.register("view.claude", () => toggleClaude());
  app.register("claude.newChat", () => { toggleClaude(true); newChat(); });
  app.register("claude.editMode", () => { editChk.checked = !editChk.checked; app.setSettings({ claudeEdit: editChk.checked }); app.syncMenuState(); });
  app.register("claude.askSelection", () => { ctxSelect.value = "selection"; toggleClaude(true); updateCtxInfo(); });
  for (const id of [...Object.keys(QUICK), "claude.translate"]) app.register(id, () => quick(id));

  if (app.settings.claudeOpen) toggleClaude(true);
}
