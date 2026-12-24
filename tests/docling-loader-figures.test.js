"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readFile } = require("node:fs/promises");
const path = require("node:path");

test("Docling loader exports picture page and caption metadata", async () => {
  const source = await readFile(path.join(__dirname, "..", "document-loaders", "docling-loader.js"), "utf8");
  assert.match(source, /document, 'pictures'/);
  assert.match(source, /page_no/);
  assert.match(source, /caption_text/);
  assert.match(source, /figures: Array\.isArray/);
  assert.match(source, /page_range/);
  assert.match(source, /options\.pageRange/);
});
