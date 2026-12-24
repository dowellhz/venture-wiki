"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { looksLikeTruncatedCompanySnippet } = require("../shared-company/company-summary-quality.js");

test("company summary quality detects bounded trailing truncation markers", () => {
  assert.equal(looksLikeTruncatedCompanySnippet("Chai Discovery是一家AI药物发现公司..."), true);
  assert.equal(looksLikeTruncatedCompanySnippet("Chai Discovery是一家AI药物发现公司…"), true);
  assert.equal(looksLikeTruncatedCompanySnippet("Chai Discovery是一家AI药物发现公司。"), false);
  assert.equal(looksLikeTruncatedCompanySnippet(`${"完整内容".repeat(80)}...`), false);
});
