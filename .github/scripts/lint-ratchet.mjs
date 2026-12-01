// Lint ratchet: fail only when ESLint errors exceed the committed baseline.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const baseline = JSON.parse(readFileSync(".eslint-baseline.json", "utf8")).errors;
const res = spawnSync("npx eslint . -f json", { shell: true, encoding: "utf8", maxBuffer: 1 << 28 });
let results;
try { results = JSON.parse(res.stdout); } catch {
  console.error("eslint did not produce JSON output:\n", res.stdout, res.stderr);
  process.exit(1);
}
const errors = results.reduce((n, f) => n + f.errorCount, 0);
console.log(`ESLint errors: ${errors} (baseline ${baseline})`);
if (errors > baseline) { console.error("New lint errors introduced."); process.exit(1); }
if (errors < baseline) console.log(`Below baseline: lower .eslint-baseline.json to ${errors}.`);
