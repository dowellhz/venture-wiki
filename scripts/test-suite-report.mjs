#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import cliOutput from "../shared/cli-output.js";

const TEST_DIR = "tests";
const LARGE_FILE_LINES = 600;

const files = readdirSync(TEST_DIR)
  .filter((file) => file.endsWith(".test.js"))
  .map((file) => path.join(TEST_DIR, file));

const rows = files.map((file) => {
  const text = readFileSync(file, "utf8");
  const lines = text.split(/\n/).length;
  return {
    file,
    lines,
    tests: countMatches(text, /\btest\s*\(/g),
    requires: countMatches(text, /require\s*\(/g),
    jsdom: countMatches(text, /new\s+JSDOM\b/g),
    vmContexts: countMatches(text, /vm\.runInContext\b/g),
    bytes: statSync(file).size
  };
}).sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file));

const byPrefix = new Map();
for (const row of rows) {
  const prefix = path.basename(row.file, ".test.js").split("-")[0];
  byPrefix.set(prefix, (byPrefix.get(prefix) || 0) + 1);
}

const totals = {
  files: rows.length,
  tests: sum("tests"),
  lines: sum("lines"),
  largeFiles: rows.filter((row) => row.lines > LARGE_FILE_LINES).length,
  jsdomSetups: sum("jsdom"),
  vmContexts: sum("vmContexts")
};

const report = [
  "# Test Suite Report",
  "",
  `Generated at: ${new Date().toISOString()}`,
  "",
  "## Totals",
  "",
  `- Files: ${totals.files}`,
  `- Test cases: ${totals.tests}`,
  `- Lines: ${totals.lines}`,
  `- Files over ${LARGE_FILE_LINES} lines: ${totals.largeFiles}`,
  `- JSDOM setups: ${totals.jsdomSetups}`,
  `- VM context loads: ${totals.vmContexts}`,
  "",
  "## Largest Files",
  "",
  "| Lines | Tests | File |",
  "| ---: | ---: | --- |",
  ...rows.slice(0, 30).map((row) => `| ${row.lines} | ${row.tests} | ${row.file} |`),
  "",
  "## File Count By Prefix",
  "",
  "| Prefix | Files |",
  "| --- | ---: |",
  ...Array.from(byPrefix.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 40)
    .map(([prefix, count]) => `| ${prefix} | ${count} |`)
].join("\n");

cliOutput.writeStdout(report);

function countMatches(text, pattern) {
  return (text.match(pattern) || []).length;
}

function sum(key) {
  return rows.reduce((total, row) => total + row[key], 0);
}
