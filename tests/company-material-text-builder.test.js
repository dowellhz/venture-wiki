"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  rebuildCompanyMaterialText
} = require("../company/company-material-text-builder.js");

test("company material text contains uploaded text and confirmed page bodies but no URLs or search snippets", () => {
  const result = rebuildCompanyMaterialText({
    companyName: "超导智能",
    uploadedText: "武汉超导智能装备科技有限公司提供超导磁体装备。",
    pages: [{
      title: "武汉超导智能完成融资",
      url: "https://example.com/company?t=0",
      rawText: "武汉超导智能装备科技有限公司完成新一轮融资。",
      searchSummary: "不应混入的搜索摘要",
      entityRelevance: { decision: "accepted", confidence: 0.95 }
    }]
  });

  assert.match(result.text, /武汉超导智能装备科技有限公司提供超导磁体装备/);
  assert.match(result.text, /武汉超导智能装备科技有限公司完成新一轮融资/);
  assert.doesNotMatch(result.text, /https?:|t=0|不应混入的搜索摘要/);
  assert.equal(result.requireSourceVerification, false);
});

test("company material text preserves a visible draft marker when no page identity is confirmed", () => {
  const result = rebuildCompanyMaterialText({
    companyName: "超导智能",
    pages: [{
      title: "深圳市超导智能有限公司",
      searchSummary: "深圳同名公司",
      entityRelevance: { decision: "unknown", confidence: 0 }
    }]
  });

  assert.match(result.text, /公开资料的公司主体尚未可靠确认/);
  assert.doesNotMatch(result.text, /深圳同名公司/);
  assert.equal(result.requireSourceVerification, true);
});
