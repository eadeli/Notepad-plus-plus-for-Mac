(async () => {
  const a = window.nppApp;
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const errors = [];
  window.addEventListener("error", (e) => errors.push(String(e.message)));
  const origErr = console.error; console.error = (...x) => { errors.push(x.map(String).join(" ")); origErr(...x); };
  a.newDoc("def foo(x):\n    return x*2\n\nclass Bar:\n    pass\n\n  zebra  \napple\n10\n2\n", "t.py");
  await wait(400);
  const skip = /^(file\.(open|saveAs|saveCopy|save$|saveAll|trash|loadSession|saveSession|print|openFolder|close|reload)|help\.|view\.(summary|fullscreen|distractionFree|alwaysOnTop)|run\.|hash\.files|plugin\.(about|jsonValidate|xmlValidate|json|xml|b64dec|hexdec|urldec)|sel\.|search\.(charRange)|macro\.(save|runMultiple|manage)|claude\.|settings\.openConfigFolder|edit\.(pastePlain)|window\.list|file\.closeAll)/;
  const ids = window.__cmds || [];
  const ran = [];
  for (const id of ids) {
    if (skip.test(id)) continue;
    try { await Promise.race([a.run(id), wait(300)]); ran.push(id); } catch (e) { errors.push(id + ": " + e); }
    document.querySelectorAll(".modal-overlay").forEach((m) => m.remove());
    await wait(5);
  }
  return { ran: ran.length, errors: errors.slice(0, 30), docLen: a.view().state.doc.length, tabs: a.panes.map(p=>p.docs.length) };
})()
