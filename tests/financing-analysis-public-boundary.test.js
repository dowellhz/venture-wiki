"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..");
const reportDomains = ["weekly-financing", "financing-trends"];

test("weekly and monthly reports consume financing analysis through its public API", () => {
  const violations = reportDomains.flatMap((domain) => listSourceFiles(path.join(repoRoot, domain)))
    .flatMap((file) => {
      const source = fs.readFileSync(file, "utf8");
      return [...source.matchAll(/require\(["']\.\.\/financing-analysis\/([^"']+)["']\)/gu)]
        .filter((match) => match[1] !== "public.js")
        .map((match) => `${path.relative(repoRoot, file)} -> financing-analysis/${match[1]}`);
    });

  assert.deepEqual(violations, [], "report domains must depend only on financing-analysis/public.js");
});

function listSourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return listSourceFiles(file);
    return /\.(?:js|mjs)$/u.test(entry.name) ? [file] : [];
  });
}
