#!/usr/bin/env node
// Atomically bumps build number across version.json, js/config.js, index.html, and all internal JS module imports
// so browsers NEVER mix stale cached ES modules with newly deployed ones.

import { readFileSync, writeFileSync, readdirSync } from "fs";
import { join } from "path";

const root = new URL("..", import.meta.url).pathname;
const verPath = join(root, "version.json");
const ver = JSON.parse(readFileSync(verPath, "utf8"));
const nextBuild = Number(process.argv[2]) || (Number(ver.build) + 1);
ver.build = nextBuild;
writeFileSync(verPath, JSON.stringify(ver, null, 2) + "\n");

// Update js/config.js build
const cfgPath = join(root, "js", "config.js");
writeFileSync(cfgPath, readFileSync(cfgPath, "utf8").replace(/build:\s*\d+/, `build: ${nextBuild}`));

// Update index.html assets
const idxPath = join(root, "index.html");
let html = readFileSync(idxPath, "utf8");
html = html.replace(/styles\.css(?:\?v=\d+)?/g, `styles.css?v=${nextBuild}`);
html = html.replace(/js\/app\.js(?:\?v=\d+)?/g, `js/app.js?v=${nextBuild}`);
writeFileSync(idxPath, html);

// Stamp ?v=<build> on EVERY relative ./module.js import inside js/*.js
const jsDir = join(root, "js");
for (const f of readdirSync(jsDir).filter((x) => x.endsWith(".js"))) {
  const p = join(jsDir, f);
  const src = readFileSync(p, "utf8");
  const updated = src.replace(/(from\s+["']\.\/[a-zA-Z0-9_-]+\.js)(?:\?v=\d+)?(["'])/g, `$1?v=${nextBuild}$2`);
  if (updated !== src) writeFileSync(p, updated);
}

console.log(`✓ Bumped all assets & ES module imports to build ${nextBuild}`);
