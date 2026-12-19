import { app } from "./app";
import { initPanels } from "./panels";
import { initFind } from "./find";
import { initDialogs } from "./dialogs";
import { initMacros } from "./macro";
import { initClaude } from "./claudePanel";
import { initToolbar } from "./toolbar";

async function main() {
  await app.init();
  initPanels();
  initFind();
  const macros = initMacros();
  initDialogs(macros);
  initClaude();
  initToolbar();
  app.applyChromeVisibility();
  app.activeChanged();
}

main().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML("afterbegin", `<pre style="color:red;padding:1em">Startup error: ${String(e?.stack || e)}</pre>`);
});
import { flattenCommands } from "../shared/commands";
(window as any).__cmds = flattenCommands().map((c) => c.id);
