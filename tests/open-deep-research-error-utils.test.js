"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { sanitizeErrorMessage, stripHtml } = require("../ai/open-deep-research/error-utils.js");

test("ODR error sanitizer handles empty, plain and HTML error responses", () => {
  assert.equal(sanitizeErrorMessage(""), "");
  assert.equal(sanitizeErrorMessage("  plain   failure  ", 20), "plain failure");
  assert.match(sanitizeErrorMessage("<!doctype html><title>502 Bad Gateway</title>"), /检查 Open Deep Research/);
  assert.equal(sanitizeErrorMessage("<html><h1>Service unavailable</h1></html>", 7), "远端服务返回 HTML 错误页：Service");
  assert.match(sanitizeErrorMessage("<html><body></body></html>"), /HTML 错误页/);
});

test("ODR HTML stripper removes active/style markup and decodes common entities", () => {
  assert.equal(stripHtml("<script>bad()</script><style>x{}</style><p>A&nbsp;&amp;&lt;&gt;&quot;&#39;</p>"), "A &<>\"'");
  assert.equal(stripHtml(null), "");
});
