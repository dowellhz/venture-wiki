"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { decodeReferences, markupToText } = require("../shared/markup-text.js");
const { escapeTableCell } = require("../shared/markdown-table-cell.js");
const { extractOfficeParagraphText } = require("../ingest/material/office-open-xml-package.js");

test("markup text keeps literal references and skips non-visible content", () => {
  assert.equal(decodeReferences("&amp;lt; &lt; &#x41; &#66; &#x110000;"), "&lt; < A B &#x110000;");
  assert.equal(markupToText("<head><title>metadata</title></head><body><p>Company</p><script type='module'>hidden</script ><style>hidden</style><b>A&amp;B</b></body>"), "Company A&B");
  assert.equal(markupToText("<p>one</p><template>hidden</template><p>two &amp;lt;</p>"), "one two &lt;");
  assert.equal(markupToText("1 < 2 and 4 > 3"), "1 < 2 and 4 > 3");
});

test("Markdown table cells escape preceding backslashes as well as column boundaries", () => {
  assert.equal(escapeTableCell("a\\|b|c"), "a\\\\\\|b\\|c");
});

test("Office paragraph extraction preserves literal text and ignores non-text element metadata", () => {
  assert.equal(extractOfficeParagraphText("<w:t>&lt;one&gt;</w:t><w:tab/><w:meta>hidden</w:meta><w:t>two</w:t>", "w"), "<one>\ttwo");
  assert.equal(extractOfficeParagraphText('<a:t xml:space="preserve">line</a:t><a:br/><a:t>A&amp;B</a:t>', "a"), "line\nA&B");
});

test("public page cleanup preserves address labels without a comment delimiter", () => {
  const { cleanPublicPageText } = require("../text/text-cleaning.js");
  assert.equal(cleanPublicPageText("这段企业资料主要用于说明公司地址"), "这段企业资料主要用于说明公司地址");
  assert.equal(cleanPublicPageText("已登录 --> 未登录 --> 公司地址 --> 示例内容"), "示例内容");
});
