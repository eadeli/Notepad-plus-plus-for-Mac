import { runScopeHandlers } from "@codemirror/view";
import { app } from "./app";
import { npp } from "./api";

// Macro steps: editor keystrokes, typed/pasted text, and menu commands.
type Step =
  | { t: "key"; key: string; code: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }
  | { t: "text"; text: string }
  | { t: "cmd"; id: string };

let recording = false;
let steps: Step[] = [];
let lastRecorded: Step[] = [];

const NON_RECORDABLE = /^(macro\.|file\.|view\.(?!wordWrap)|settings\.|help\.|window\.|claude\.|search\.(find|replace|findInFiles|mark|results)$|run\.)/;

function onKeyDown(e: KeyboardEvent) {
  if (!recording) return;
  if (!app.view().dom.contains(e.target as Node)) return;
  if (["Meta", "Control", "Alt", "Shift", "CapsLock"].includes(e.key)) return;
  const printable = e.key.length === 1 && !e.metaKey && !e.ctrlKey;
  if (printable) return; // captured as text by the input handler
  steps.push({ t: "key", key: e.key, code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
}

function setRecording(on: boolean) {
  recording = on;
  document.body.classList.toggle("recording", on);
  const btn = document.querySelector('[data-cmd="macro.record"]');
  btn?.classList.toggle("active", on);
  npp.menuState({});
}

export function play(seq: Step[]) {
  const v = app.view();
  for (const s of seq) {
    if (s.t === "text") v.dispatch(v.state.replaceSelection(s.text), { userEvent: "input.type", scrollIntoView: true } as any);
    else if (s.t === "cmd") app.run(s.id);
    else {
      const ev = new KeyboardEvent("keydown", { key: s.key, code: s.code, metaKey: s.meta, ctrlKey: s.ctrl, altKey: s.alt, shiftKey: s.shift, bubbles: true, cancelable: true });
      const handled = runScopeHandlers(v, ev, "editor");
      if (!handled) {
        if (s.key === "Enter") v.dispatch(v.state.replaceSelection("\n"));
        else if (s.key === "Tab") v.dispatch(v.state.replaceSelection("\t"));
      }
    }
  }
}

export function initMacros() {
  window.addEventListener("keydown", onKeyDown, true);
  // Typed text: captured from the editor's transactions.
  app.recordEdit = (tr) => {
    if (!recording) return;
    if (tr.isUserEvent("input.type") || tr.isUserEvent("input.paste") || tr.isUserEvent("input.complete")) {
      tr.changes.iterChanges((_fa, _ta, _fb, _tb, inserted) => {
        const text = inserted.toString();
        if (!text) return;
        const last = steps[steps.length - 1];
        if (last && last.t === "text" && tr.isUserEvent("input.type") && !text.includes("\n")) last.text += text;
        else steps.push({ t: "text", text });
      });
    }
  };
  app.commandHook = (id) => { if (recording && !NON_RECORDABLE.test(id)) steps.push({ t: "cmd", id }); };

  app.register("macro.record", () => { steps = []; setRecording(true); app.flash("Recording macro… (Ctrl+Shift+S to stop)"); });
  app.register("macro.stop", () => { if (!recording) return; setRecording(false); lastRecorded = steps; app.flash(`Recorded ${steps.length} steps`); });
  app.register("macro.play", () => { if (recording) { setRecording(false); lastRecorded = steps; } play(lastRecorded); });
  app.register("macro.saved.", (id) => { const m = app.settings.macros[Number(id.split(".")[2])]; if (m) play(m.steps); });
  return { steps: () => (recording ? steps : lastRecorded), play };
}
