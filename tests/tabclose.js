// Real mouse clicks on a tab's × (inactive tab, then active tab) must close it.
(async () => {
  const a = window.nppApp;
  a.newDoc("", "one.txt"); a.newDoc("", "two.txt"); a.newDoc("", "three.txt");
  await new Promise(r => setTimeout(r, 300));
  window.__before = a.allDocs().map(d => d.title);
  const pt = (title) => {
    const tab = [...document.querySelectorAll(".tab")].find(t => t.querySelector(".tab-name").textContent.includes(title));
    const r = tab.querySelector(".tab-close").getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  };
  window.__pt = pt;
  // "two" is inactive ("three" is active)
  return { __click: pt("two"), __then: `(() => {
    window.__afterInactive = window.nppApp.allDocs().map(d => d.title);
    return { __click: window.__pt("three"), __then: "({ before: window.__before, afterInactive: window.__afterInactive, afterActive: window.nppApp.allDocs().map(d => d.title) })" };
  })()` };
})()
