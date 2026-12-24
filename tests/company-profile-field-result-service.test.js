"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applyCompanyFieldResult,
  classifyCompanyFieldResultStatus,
  normalizeFieldText,
  normalizeGeneratedCompanyFieldText,
  normalizeGeneratedSummaryText,
  shouldPreserveExistingField
} = require("../company/ai/company-profile-field-result-service.js");

function apply(field, result, fallback = {}) {
  const sections = {};
  const formattedSections = {};
  const applied = applyCompanyFieldResult({
    field,
    result,
    fallback: { summary: "fallback summary", sections: {}, ...fallback },
    sections,
    formattedSections,
    currentSummary: "current summary"
  });
  return { applied, sections, formattedSections };
}

test("company field result cleans summaries and falls back when evidence is empty", () => {
  const clean = apply({ name: "摘要", kind: "summary" }, { text: "Acme 是一家企业服务公司。" });
  const empty = apply({ name: "摘要", kind: "summary" }, { text: "暂无相关信息。" });
  const polluted = apply({ name: "摘要", kind: "summary" }, { text: "来源地址：browser-local://memo.pdf" });

  assert.equal(clean.applied.summary, "Acme 是一家企业服务公司。");
  assert.equal(empty.applied.summary, "fallback summary");
  assert.equal(polluted.applied.value, "");
  assert.equal(classifyCompanyFieldResultStatus(empty.applied), "failed_no_evidence");
});

test("company field result rejects radar headers and truncated search snippets", () => {
  assert.equal(normalizeGeneratedSummaryText("公司名称：Acme 融资日期：2026年 融资金额：1亿元 新闻摘要：完成融资"), "");
  assert.equal(normalizeGeneratedSummaryText("Acme develops enterprise software..."), "");
  assert.equal(normalizeGeneratedCompanyFieldText({ name: "公司简介", kind: "section" }, "Acme 是一家企业服务公司..."), "");
  assert.equal(normalizeGeneratedCompanyFieldText({ name: "CEO", kind: "section" }, "当前来源未找到与「CEO」相关的可确认信息"), "");
});

test("company field result writes normal sections and status", () => {
  const output = apply({ name: "核心业务", kind: "section" }, { text: "提供企业软件服务。" });
  assert.equal(output.sections.核心业务, "提供企业软件服务。");
  assert.equal(output.applied.preservedExisting, false);
  assert.equal(classifyCompanyFieldResultStatus(output.applied), "done");
});

test("company field result normalizes investment analysis source wording", () => {
  const output = apply(
    { name: "竞争格局与差异化", kind: "section" },
    { text: "公司自述成本更低，但没有独立测评。" }
  );

  assert.equal(output.sections.竞争格局与差异化, "公开来源中的单方信息成本更低，但没有独立测评。");
});

test("company field result preserves a revenue table over weaker financial output", () => {
  const existing = "| 指标 | 2025年 |\n| --- | --- |\n| 营收 | 1亿元 |";
  const output = apply(
    { name: "财务与经营数据", kind: "section" },
    { text: "客户数达到100家。" },
    { sections: { 财务与经营数据: existing } }
  );
  assert.equal(output.applied.finalValue, existing);
  assert.equal(output.applied.preservedExisting, true);
  assert.equal(output.sections.财务与经营数据, existing);
  assert.equal(classifyCompanyFieldResultStatus(output.applied), "kept_existing");
  assert.equal(shouldPreserveExistingField("核心业务", existing, "新内容"), false);
  assert.equal(shouldPreserveExistingField("财务与经营数据", "", "新内容"), false);
  assert.equal(shouldPreserveExistingField("财务与经营数据", existing, ""), true);
});

test("company field result clears invalid legacy financial content", () => {
  const existing = "Mirendil 宣布完成 2 亿美元种子轮融资，估值 10 亿美元。";
  const output = apply(
    { name: "财务与经营数据", kind: "section" },
    {
      text: "",
      fieldValidation: {
        action: "clear",
        accepted: false,
        reason: "财务与经营数据没有可验证的经营或财务指标"
      }
    },
    {
      sections: { 财务与经营数据: existing },
      formattedSections: {
        财务与经营数据: {
          kind: "financialData",
          tables: [{ headers: ["指标", "数值"], rows: [["融资额", "2 亿美元"]] }]
        }
      }
    }
  );

  assert.equal(output.applied.finalValue, "");
  assert.equal(output.applied.preservedExisting, false);
  assert.equal(output.applied.clearedExisting, true);
  assert.equal(output.sections.财务与经营数据, "");
  assert.equal(output.formattedSections.财务与经营数据, null);
  assert.equal(classifyCompanyFieldResultStatus(output.applied), "cleared_invalid");
  assert.equal(shouldPreserveExistingField("财务与经营数据", existing, ""), false);
});

test("company field result clears polluted financial fallback when the model returns empty", () => {
  const output = apply(
    { name: "财务与经营数据", kind: "section" },
    { text: "" },
    {
      sections: {
        财务与经营数据: "Mirendil 完成 2 亿美元融资，估值 10 亿美元。"
      }
    }
  );

  assert.equal(output.applied.clearedExisting, true);
  assert.equal(output.sections.财务与经营数据, "");
  assert.equal(output.formattedSections.财务与经营数据, null);
});

test("company field result stores structured financing and financial sections", () => {
  const financing = apply({ name: "本轮融资", kind: "section" }, {
    text: "",
    formatted: { rounds: [{ date: "2026年6月", round: "A轮", amount: "1亿元", investors: "甲基金" }] }
  });
  const financial = apply({ name: "财务与经营数据", kind: "section" }, {
    text: "",
    formatted: {
      kind: "financialData",
      tables: [{ title: "收入", tableType: "income_statement", headers: ["指标", "2025年"], rows: [["营收", "1亿元"]] }]
    }
  });

  assert.ok(financing.formattedSections.本轮融资);
  assert.match(financing.sections.本轮融资, /A轮/);
  assert.ok(financial.formattedSections.财务与经营数据);
  assert.match(financial.sections.财务与经营数据, /营收/);
});

test("field text normalization repairs whitespace and compact tables", () => {
  assert.equal(normalizeFieldText("a\r\n\n\n\nb"), "a\n\nb");
  assert.match(normalizeFieldText("| 指标 | 2025年 | | --- | --- | | 营收 | 1亿元 |"), /\n/);
});
