"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT_DIR = path.resolve(__dirname, "..");
const IGNORED_DIRS = new Set([".git", "node_modules"]);
const FORBIDDEN_IMPORTS = [
  "/routes/",
  "/scripts/",
  "/server/",
  "/storage/postgres/",
  "/shared/runtime-config"
];

test("application module entry points stay independent from composition infrastructure", () => {
  const violations = [];
  for (const file of findApplicationModuleEntries(ROOT_DIR)) {
    const source = fs.readFileSync(file, "utf8");
    const imports = readStaticImports(source);
    if (/\bprocess\.env\b/.test(source)) {
      violations.push(`${relative(file)} reads process.env`);
    }
    for (const specifier of imports) {
      const resolved = resolveImport(file, specifier);
      const forbidden = FORBIDDEN_IMPORTS.find((fragment) => resolved.includes(fragment));
      if (forbidden) violations.push(`${relative(file)} imports ${specifier}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("every application module entry point has a dedicated module test", () => {
  const missing = findApplicationModuleEntries(ROOT_DIR)
    .map((file) => path.basename(path.dirname(file)))
    .filter((domain) => !fs.existsSync(path.join(ROOT_DIR, "tests", `${domain}-module.test.js`)));
  assert.deepEqual(missing, []);
});

function findApplicationModuleEntries(dir) {
  const entries = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(item.name)) continue;
    const fullPath = path.join(dir, item.name);
    if (item.isDirectory()) {
      entries.push(...findApplicationModuleEntries(fullPath));
      continue;
    }
    if (item.name !== "module.js") continue;
    const source = fs.readFileSync(fullPath, "utf8");
    if (source.includes("defineApplicationModule")) entries.push(fullPath);
  }
  return entries;
}

function readStaticImports(source) {
  const imports = [];
  const pattern = /(?:require\s*\(|\bfrom\s+)["']([^"']+)["']/g;
  for (const match of source.matchAll(pattern)) imports.push(match[1]);
  return imports;
}

function resolveImport(file, specifier) {
  if (!specifier.startsWith(".")) return `/${specifier}`;
  return path.resolve(path.dirname(file), specifier).replaceAll(path.sep, "/");
}

function relative(file) {
  return path.relative(ROOT_DIR, file).replaceAll(path.sep, "/");
}
