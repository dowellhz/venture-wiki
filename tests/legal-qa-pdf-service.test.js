"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { renderLegalQaPdf, __private } = require("../legal-document/legal-qa-pdf-service.js");

test("legal qa pdf service renders a pdf buffer", async () => {
  const buffer = await renderLegalQaPdf({
    title: "法律问答",
    question: "美元基金投资美国 AI 公司需要通知吗？",
    answer: "需要结合 CFIUS 规则判断。[L1]",
    citations: [{ id: "L1", title: "FIRRMA.pdf", quote: "covered investment" }],
    retrievalTrace: { status: "grounded", indexedFileCount: 1, hitCount: 1 }
  });

  assert.equal(Buffer.isBuffer(buffer), true);
  assert.equal(buffer.subarray(0, 4).toString(), "%PDF");
  const pdfSource = buffer.toString("latin1");
  assert.match(pdfSource, /SourceHanSansSC-(?:Regular|Bold)/);
  assert.match(pdfSource, /SourceHanSerifSC-Regular/);
  assert.equal(countPdfPages(buffer), 1);
});

test("legal qa pdf service formats trace labels", () => {
  assert.equal(__private.formatTraceStatus({ status: "grounded" }), "已引用材料");
  assert.equal(__private.cleanInlineMarkdown("**结论** [CITATION:L1]"), "结论");
});

function countPdfPages(buffer) {
  return (buffer.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length;
}
