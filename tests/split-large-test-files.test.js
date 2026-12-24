"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("large test splitter refuses to duplicate an oversized fixture preamble", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "scripts", "split-large-test-files.mjs"), "utf8");
  assert.match(source, /const maxSupportLines = 80/);
  assert.match(source, /extract fixtures into tests\/helpers before splitting/);
  assert.match(source, /supportLines > maxSupportLines/);
});
