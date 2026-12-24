"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { cleanInlineMarkdown } = require("../report/entry-pdf-markdown.js");

test("entry PDF markdown removes unsupported bear and bull emoji without losing labels", () => {
  assert.equal(cleanInlineMarkdown("**🐻 Bear情景** / **🐂 Bull情景**"), "Bear情景 / Bull情景");
});

test("entry PDF markdown removes leaked blockquote markers from metadata", () => {
  assert.equal(cleanInlineMarkdown("> 类型：公司\n> 市场：港股"), "类型：公司\n市场：港股");
});
