const assert = require("node:assert/strict");
const test = require("node:test");

const {
  US_COMPANY_TRACE_SECTION_KEYS,
  buildCompanyFieldGroups,
  buildFieldSpecificModelInput,
  collectFieldEvidence,
  normalizeFieldGroupResult,
  progressiveCompanyFields
} = require("../us-company/profile-prompt-service.js");

test("US profile prompt service includes core positioning and product fields", () => {
  const fields = progressiveCompanyFields();
  const names = fields.map((field) => field.name);

  for (const section of US_COMPANY_TRACE_SECTION_KEYS) {
    assert.equal(names.includes(section), true, `${section} must stay addressable by prompts`);
  }
  assert.equal(names.includes("公司定位"), true);
  assert.equal(names.includes("产品与服务"), true);
  assert.equal(names.includes("竞争格局与差异化"), true);
  assert.equal(names.includes("技术与产品壁垒"), true);
  assert.match(fields.find((field) => field.name === "公司定位").instruction, /business positioning|自然中文/);
  assert.match(fields.find((field) => field.name === "公司定位").instruction, /融资新闻标题|占位文本/);
});

test("US profile prompt service supports targeted investment analysis", () => {
  const fields = progressiveCompanyFields({
    targetSections: ["sections.竞争格局与差异化", "技术与产品壁垒"]
  });
  const groups = buildCompanyFieldGroups(fields);

  assert.deepEqual(fields.map((field) => field.name), ["竞争格局与差异化", "技术与产品壁垒"]);
  assert.deepEqual(groups.map((group) => group.name), ["投资分析"]);
  assert.match(fields[0].instruction, /直接竞品|替代/);
  assert.match(fields[1].instruction, /壁垒机制|可复制/);
});

test("US profile prompt groups request positioning and product sections", () => {
  const groups = buildCompanyFieldGroups(progressiveCompanyFields());
  const overview = groups.find((group) => group.name === "概览与定位");
  const business = groups.find((group) => group.name === "团队与业务");

  assert.deepEqual(overview.fields.map((field) => field.name), ["摘要", "公司简介", "公司定位", "投资领域"]);
  assert.equal(business.fields.map((field) => field.name).includes("产品与服务"), true);
});

test("US profile prompt service normalizes grouped model output", () => {
  const [group] = buildCompanyFieldGroups(progressiveCompanyFields());
  const normalized = normalizeFieldGroupResult({
    摘要: "Acme 是一家企业 AI 公司。",
    公司定位: { content: "Acme 面向企业客户提供 AI 工作流平台。" },
    公司简介: { text: "Acme 提供知识管理产品。" }
  }, group);

  assert.equal(normalized.摘要.text, "Acme 是一家企业 AI 公司。");
  assert.equal(normalized.公司定位.text, "Acme 面向企业客户提供 AI 工作流平台。");
  assert.equal(normalized.投资领域.text, "");
});

test("US profile prompt service accepts the legacy direct response for one-field groups", () => {
  const group = buildCompanyFieldGroups(progressiveCompanyFields()).find((item) => item.name === "本轮融资");
  const normalized = normalizeFieldGroupResult({
    text: "2026年完成C轮融资。",
    formatted: { events: [{ type: "financing_round", round: "C轮" }] }
  }, group);

  assert.equal(normalized.本轮融资.text, "2026年完成C轮融资。");
  assert.equal(normalized.本轮融资.formatted.events[0].round, "C轮");
});

test("US profile prompt service extracts English financing evidence case-insensitively", () => {
  const field = progressiveCompanyFields().find((item) => item.name === "融资历史");
  const evidence = collectFieldEvidence(
    "Acme RAISED $40M in a Series C led by Index Ventures at a $3B valuation.",
    field.evidenceKeywords
  );

  assert.match(evidence, /RAISED \$40M/);
});

test("US profile prompt service injects field evidence windows", () => {
  const field = progressiveCompanyFields().find((item) => item.name === "风险与问题");
  const input = buildFieldSpecificModelInput(field, {
    text: [
      "普通介绍。",
      "The company faces customer concentration risk from two large clients.",
      "It also has platform dependency concerns."
    ].join("\n")
  }, "RAG 正文");

  assert.match(input, /字段强证据片段/);
  assert.match(input, /customer concentration risk/);
  assert.match(input, /platform dependency concerns/);
  assert.match(input, /通用 RAG 正文/);
});
