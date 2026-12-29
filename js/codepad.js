// Real-Time E2EE Multiplayer Collaborative Code Workspace + Live Sandboxed Preview + Git-Style Snapshots
// Works seamlessly on both PC and Mobile with zero heavy dependencies!

import { escapeHtml } from "./markdown.js?v=3008";

export const DEFAULT_PROJECT_FILES = [
  {
    id: "index.html",
    name: "index.html",
    content: `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Collab Sandbox</title>
</head>
<body>
  <main class="card">
    <h1>Live Collab Project</h1>
    <p>Edit HTML, CSS &amp; JS together in real time!</p>
    <button id="btn">Clicks: <span id="cnt">0</span></button>
  </main>
</body>
</html>`
  },
  {
    id: "style.css",
    name: "style.css",
    content: `body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: #0d121c;
  color: #eef2fc;
  font-family: Inter, system-ui, sans-serif;
}
.card {
  padding: 28px 34px;
  border-radius: 16px;
  background: #161d2b;
  border: 1px solid rgba(130, 160, 255, 0.22);
  text-align: center;
}
button {
  margin-top: 12px;
  padding: 10px 18px;
  border-radius: 10px;
  border: none;
  background: #6d8dff;
  color: #090e1c;
  font-weight: 700;
  cursor: pointer;
}`
  },
  {
    id: "script.js",
    name: "script.js",
    content: `let count = 0;
const btn = document.getElementById("btn");
const cnt = document.getElementById("cnt");
btn?.addEventListener("click", () => {
  count++;
  cnt.textContent = count;
  console.log("Clicked:", count);
});`
  }
];

export const MOBILE_CODE_KEYS = [
  { label: "Tab", insert: "  " },
  { label: "{ }", insert: "{}", back: 1 },
  { label: "( )", insert: "()", back: 1 },
  { label: "[ ]", insert: "[]", back: 1 },
  { label: "=>", insert: " => " },
  { label: ";", insert: ";" },
  { label: "=", insert: " = " },
  { label: "< />", insert: "</>", back: 2 },
  { label: "\" \"", insert: "\"\"", back: 1 }
];

export function createStarterProject() {
  const files = new Map();
  const now = Date.now();
  for (const f of DEFAULT_PROJECT_FILES) {
    files.set(f.id, { ...f, updatedAt: now, byName: "" });
  }
  return {
    files,
    commits: new Map(), // commitId -> { id, msg, byName, ts, files: [{ name, content }] }
    activeFile: "index.html",
    peerCursor: null // { name, file, line, untilMs }
  };
}

// Assemble runnable single-file HTML document with safe console bridge for sandboxed iframe
export function buildPreviewSrcDoc(filesMap) {
  const files = Array.from(filesMap.values()).filter((f) => !f.deleted);
  const htmlFile = files.find((f) => f.name.endsWith(".html")) || { content: "<div id='app'></div>" };
  const cssCode = files.filter((f) => f.name.endsWith(".css")).map((f) => f.content).join("\n\n");
  const jsCode = files.filter((f) => f.name.endsWith(".js")).map((f) => f.content).join("\n\n");

  const consoleBridge = `<script>
(function(){
  var send = function(level, args){
    try {
      var text = Array.prototype.map.call(args, function(a){
        if (typeof a === "object") { try { return JSON.stringify(a); } catch(e) { return String(a); } }
        return String(a);
      }).join(" ");
      parent.postMessage({ __msgCodeConsole: true, level: level, text: text }, "*");
    } catch(e){}
  };
  ["log","warn","error","info"].forEach(function(lv){
    var orig = console[lv];
    console[lv] = function(){ send(lv, arguments); if (orig) orig.apply(console, arguments); };
  });
  window.addEventListener("error", function(ev){ send("error", [ev.message + (ev.lineno ? " (line " + ev.lineno + ")" : "")]); });
})();
</script>`;

  let doc = htmlFile.content || "";
  const styleTag = cssCode ? `<style>\n${cssCode}\n</style>` : "";
  const scriptTag = jsCode ? `<script>\ntry {\n${jsCode}\n} catch(e) { console.error(e && e.message ? e.message : String(e)); }\n</script>` : "";

  if (/<\/head>/i.test(doc)) {
    doc = doc.replace(/<\/head>/i, `${styleTag}\n${consoleBridge}\n</head>`);
  } else {
    doc = `${styleTag}\n${consoleBridge}\n${doc}`;
  }
  if (/<\/body>/i.test(doc)) {
    doc = doc.replace(/<\/body>/i, `${scriptTag}\n</body>`);
  } else {
    doc = `${doc}\n${scriptTag}`;
  }
  return doc;
}

export function buildExportBundleHtml(filesMap) {
  const files = Array.from(filesMap.values()).filter((f) => !f.deleted);
  const htmlFile = files.find((f) => f.name.endsWith(".html")) || { content: "<!DOCTYPE html><html><head><meta charset='utf-8'></head><body></body></html>" };
  const cssCode = files.filter((f) => f.name.endsWith(".css")).map((f) => f.content).join("\n\n");
  const jsCode = files.filter((f) => f.name.endsWith(".js")).map((f) => f.content).join("\n\n");
  let doc = htmlFile.content || "";
  if (cssCode) {
    if (/<\/head>/i.test(doc)) doc = doc.replace(/<\/head>/i, `<style>\n${cssCode}\n</style>\n</head>`);
    else doc = `<style>\n${cssCode}\n</style>\n${doc}`;
  }
  if (jsCode) {
    if (/<\/body>/i.test(doc)) doc = doc.replace(/<\/body>/i, `<script>\n${jsCode}\n</script>\n</body>`);
    else doc = `${doc}\n<script>\n${jsCode}\n</script>`;
  }
  return doc;
}

export function computeLineNumbers(text) {
  const count = Math.max(1, String(text || "").split("\n").length);
  let out = "";
  for (let i = 1; i <= count; i++) out += i + "\n";
  return out;
}

export function renderCodePadShell(proj, { mobilePane = "editor", consoleLines = [], splitPreview = true } = {}) {
  const files = Array.from(proj.files.values()).filter((f) => !f.deleted);
  if (!proj.files.has(proj.activeFile) || proj.files.get(proj.activeFile)?.deleted) {
    proj.activeFile = files[0]?.id || "index.html";
  }
  const active = proj.files.get(proj.activeFile) || files[0] || { id: "index.html", name: "index.html", content: "" };
  const commits = Array.from(proj.commits.values()).sort((a, b) => b.ts - a.ts);
  const peerActive = proj.peerCursor && proj.peerCursor.untilMs > Date.now();

  return `
    <div class="codepad-wrap ${splitPreview ? "split-on" : ""}" data-mobile-pane="${escapeHtml(mobilePane)}">
      <div class="codepad-toolbar">
        <div class="codepad-files">
          ${files.map((f) => `
            <button class="code-file-tab ${f.id === active.id ? "active" : ""}" data-code-file="${escapeHtml(f.id)}" type="button">
              <span>${escapeHtml(f.name)}</span>
              ${files.length > 1 ? `<span class="code-file-del" data-code-del="${escapeHtml(f.id)}" title="Delete file">×</span>` : ""}
            </button>`).join("")}
          <button id="code-add-file" class="code-file-add" type="button" title="New file">+ File</button>
        </div>
        <div class="codepad-actions">
          <span id="code-collab-pill" class="code-collab-pill"${peerActive ? "" : " hidden"}>
            ${peerActive ? `${escapeHtml(proj.peerCursor.name)} · ${escapeHtml(proj.peerCursor.file)} Ln ${proj.peerCursor.line}` : ""}
          </span>
          <button id="code-run-btn" class="btn btn-primary sm" type="button">Run</button>
          <button id="code-commit-btn" class="btn btn-secondary sm" type="button" title="Save version snapshot (Git-style commit)">Commit (${commits.length})</button>
          <button id="code-export-btn" class="btn btn-secondary sm" type="button" title="Download combined HTML">Export</button>
        </div>
      </div>

      <div class="codepad-mobile-tabs">
        <button class="cm-tab ${mobilePane === "editor" ? "active" : ""}" data-cm-pane="editor" type="button">Code</button>
        <button class="cm-tab ${mobilePane === "preview" ? "active" : ""}" data-cm-pane="preview" type="button">Live Preview</button>
        <button class="cm-tab ${mobilePane === "commits" ? "active" : ""}" data-cm-pane="commits" type="button">Commits (${commits.length})</button>
      </div>

      <div class="codepad-body">
        <div class="codepad-editor-pane">
          <div class="code-editor-scroll">
            <pre id="code-gutter" class="code-gutter" aria-hidden="true">${computeLineNumbers(active.content)}</pre>
            <textarea id="code-textarea" class="code-textarea" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off">${escapeHtml(active.content)}</textarea>
          </div>
          <div class="code-mobile-keys">
            ${MOBILE_CODE_KEYS.map((k, i) => `<button class="code-key-btn" type="button" data-code-key="${i}">${escapeHtml(k.label)}</button>`).join("")}
          </div>
        </div>

        <div class="codepad-preview-pane">
          <div class="code-preview-head">
            <span>Sandboxed Preview</span>
            <button id="code-clear-console" class="code-mini-btn" type="button">Clear Console</button>
          </div>
          <iframe id="code-preview-frame" class="code-preview-frame" sandbox="allow-scripts" title="Live Code Preview"></iframe>
          <div id="code-console" class="code-console">
            ${consoleLines.length ? consoleLines.map((l) => `<div class="cc-line ${escapeHtml(l.level)}">${escapeHtml(l.text)}</div>`).join("") : `<div class="cc-line muted">Console ready — click Run to execute</div>`}
          </div>
        </div>

        <div class="codepad-commits-pane">
          <div class="code-preview-head"><span>Project Snapshots (Git-Style Commits)</span></div>
          <div class="code-commits-list">
            ${commits.length ? commits.map((c) => `
              <div class="code-commit-row">
                <div style="min-width:0;flex:1">
                  <div class="code-commit-msg">${escapeHtml(c.msg)}</div>
                  <div class="code-commit-meta">${escapeHtml(c.byName)} · ${new Date(c.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${c.files.length} files</div>
                </div>
                <button class="btn btn-secondary sm" type="button" data-code-restore="${escapeHtml(c.id)}">Restore</button>
              </div>`).join("") : `<div class="cc-line muted" style="padding:12px">No commits yet. Click Commit to save a version snapshot you can restore anytime.</div>`}
          </div>
        </div>
      </div>
    </div>`;
}
