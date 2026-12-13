/**
 * Aggregate verification gate. Runs every verify:* script; a FAIL anywhere blocks
 * the build; SKIP means "cannot run here" (missing optional data) and does NOT
 * count as a pass — it is reported loudly.
 */
const { spawnSync } = require("child_process");

const SCRIPTS = [
  "scripts/verify-staleness.js",
  "scripts/verify-settlement.js",
  "scripts/verify-availability.js",
  "scripts/verify-coverage.js",
  "scripts/verify-children.js",
  "scripts/verify-walkforward.js",
  "scripts/verify-skill-gate.js",
  "scripts/verify-reconciliation.js",
];

let failures = 0;
const tally = [];
for (const script of SCRIPTS) {
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  const out = `${r.stdout || ""}${r.stderr || ""}`.trim();
  const failed = r.status !== 0;
  const skipped = /SKIP/.test(out);
  tally.push({ script, status: failed ? "FAIL" : skipped ? "SKIP" : "PASS", out });
  if (failed) failures += 1;
}
for (const t of tally) {
  console.log(`\n=== ${t.script} → ${t.status}`);
  console.log(t.out);
}
console.log(`\nverify: ${tally.filter((t) => t.status === "PASS").length} PASS · ${tally.filter((t) => t.status === "SKIP").length} SKIP · ${failures} FAIL`);
process.exit(failures ? 1 : 0);
