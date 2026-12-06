/**
 * Syntax-checks every JS file in the project (api/, lib/, scripts/, static/, test/).
 * Keeps the zero-dependency promise: plain `node --check` via child_process.
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const DIRS = ["api", "lib", "scripts", "static", "test"];

function collectJs(dir, acc) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJs(full, acc);
    else if (entry.name.endsWith(".js")) acc.push(full);
  }
  return acc;
}

const files = [];
for (const d of DIRS) {
  const abs = path.join(ROOT, d);
  if (fs.existsSync(abs)) collectJs(abs, files);
}

let failed = 0;
for (const file of files) {
  const rel = path.relative(ROOT, file);
  const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (r.status !== 0) {
    failed++;
    console.error(`SYNTAX ERROR in ${rel}\n${r.stderr}`);
  }
}

console.log(`node --check: ${files.length - failed}/${files.length} files OK`);
process.exit(failed ? 1 : 0);
