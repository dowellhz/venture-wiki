"use strict";

const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.join(__dirname, "..");
const postgresDir = path.join(rootDir, "storage/postgres");

test("postgres store modules are limited to fifteen top-level store files without legacy whole-state sync", () => {
  const storeFiles = readdirSync(postgresDir)
    .filter((file) => /store.*\.js$/.test(file))
    .sort();

  assert.ok(storeFiles.length <= 15, `expected at most fifteen top-level stores, got ${storeFiles.length}`);
  assert.equal(storeFiles.includes("postgres-state-sync-store.js"), false);
  assert.equal(storeFiles.includes("postgres-core-data-store.js"), true);
  assert.equal(storeFiles.includes("postgres-us-company-funding-store.js"), true);
  assert.equal(storeFiles.includes("postgres-app-state-store.js"), false);
  assert.equal(storeFiles.includes("postgres-audit-store.js"), false);
  assert.equal(storeFiles.includes("postgres-source-store.js"), false);
  assert.equal(storeFiles.includes("postgres-draft-store.js"), false);
  assert.equal(storeFiles.includes("postgres-entry-read-store.js"), false);
});

test("at least five postgres store factories use BasePostgresStore template methods", () => {
  const files = readdirSync(postgresDir).filter((file) => file.endsWith(".js"));
  const usages = files.flatMap((file) => {
    const source = readFileSync(path.join(postgresDir, file), "utf8");
    return Array.from(source.matchAll(/new BasePostgresStore/g), () => file);
  });

  assert.ok(usages.length >= 5, `expected at least five BasePostgresStore usages, got ${usages.length}`);
  assert.ok(usages.includes("postgres-app-state-access.js"));
  assert.ok(usages.includes("postgres-entry-read-access.js"));
  assert.ok(usages.includes("postgres-job-store.js"));
});
