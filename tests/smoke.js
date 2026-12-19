(async () => {
  const a = window.nppApp;
  const out = {};
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  try {
    out.docs = a.allDocs().length;
    const d = a.newDoc("function hello(name) {\n  return 'hi ' + name;\n}\n\nclass Foo {}\nbanana\napple\nbanana\n", "test.js");
    await wait(500);
    out.lang = d.lang;
    out.status = document.getElementById("sb-pos").textContent + " | " + document.getElementById("sb-lang").textContent;
    a.run("line.removeDuplicates"); await wait(50);
    out.afterDedupe = a.view().state.doc.toString().split("\n").length;
    a.run("edit.upper"); await wait(50);
    a.run("comment.toggle"); await wait(50);
    out.afterComment = a.view().state.doc.line(1).text;
    a.run("edit.undo"); await wait(50);
    a.run("bookmark.toggle"); a.run("view.wordWrap"); await wait(50);
    a.run("view.functionList"); await wait(300);
    out.functions = document.getElementById("side-body").innerText.slice(0, 200);
    a.find.open("find");
    a.find.f.query.value = "banana";
    a.find.findAllDocs(false); await wait(100);
    out.results = document.getElementById("results").innerText.slice(0, 200);
    a.find.close();
    a.run("view.cloneToOther"); await wait(200);
    out.panes = a.panes.map(p => p.docs.length);
    a.view().dispatch({ changes: { from: 0, insert: "// edited\n" } }); await wait(50);
    out.cloneSync = a.panes[0].view.state.doc.line(1).text + " / " + a.panes[1].view.state.doc.line(1).text;
    a.run("plugin.b64enc"); await wait(50);
    a.run("edit.undo");
    a.run("view.claude"); await wait(200);
    out.claudeVisible = !document.getElementById("claude").classList.contains("hidden");
    a.run("view.showAll"); a.run("view.docMap"); await wait(200);
    a.run("search.results");
    out.session = JSON.stringify(a.sessionData()).length;
    a.run("view.syncV");
  } catch (e) { out.error = String(e && e.stack || e); }
  return out;
})()
