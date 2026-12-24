"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");

const runtimeStoreFiles = [
  "storage/postgres/postgres-wiki-pool-lifecycle.js",
  "storage/postgres/postgres-vector-store.js",
  "storage/postgres/legal-document/postgres-legal-document-store.js"
];

test("PostgreSQL runtime stores validate migration readiness instead of executing schema files", async () => {
  for (const relativePath of runtimeStoreFiles) {
    const source = await readFile(path.resolve(relativePath), "utf8");
    assert.doesNotMatch(source, /readFile\(schemaPath/);
    assert.doesNotMatch(source, /postgres-(?:wiki-core|us-company|vector-index|legal-document)\.sql/);
  }
});
