"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildFieldSpecificModelInput,
  buildCompanyFieldQualityInstruction,
  buildGroupSpecificModelInput,
  clipEvidenceLine,
  collectFieldEvidence,
  normalizeTargetSections,
  progressiveCompanyFields
} = require("../company/ai/company-profile-prompt-service.js");

test("company product evidence is promoted ahead of a long generic model input", () => {
  const fields = progressiveCompanyFields();
  const group = {
    name: "团队与业务",
    fields: fields.filter((field) => ["核心业务", "产品与服务"].includes(field.name))
  };
  const productEvidence = [
    "产品介绍",
    "货运自动驾驶整合平台整合双目摄像头 ADAS 和 SLAM 技术。",
    "智能物流机器人导航系统支持避障、地图构建和精确定位。",
    "智能服务机器人面向货运、物流和仓储场景。"
  ].join("\n");
  const input = buildGroupSpecificModelInput(group, {
    text: `${"当前正文只有一句泛化概括。".repeat(5000)}\n${productEvidence}`
  }, "截断后的通用 RAG 正文");

  assert.match(input, /^字段强证据片段：/);
  assert.match(input, /【产品与服务】/);
  assert.match(input, /货运自动驾驶整合平台/);
  assert.match(input, /智能物流机器人导航系统/);
  assert.match(input, /通用 RAG 正文/);
});

test("domestic moat and competition evidence keeps matched context within bounded windows", () => {
  const group = {
    name: "壁垒与竞争",
    fields: progressiveCompanyFields().filter((field) => (
      ["技术与产品壁垒", "竞争格局与差异化"].includes(field.name)
    ))
  };
  const input = buildGroupSpecificModelInput(group, {
    text: [
      "背景：公司面向工业客户。",
      `${"前置说明".repeat(160)}核心技术采用专有评测数据闭环。${"后置说明".repeat(160)}`,
      "直接竞品提供公有云版本，客户也可选择自建，公司的差异化是私有化交付。"
    ].join("\n")
  }, "通用正文");
  const rules = buildCompanyFieldQualityInstruction(group.fields);

  assert.match(input, /【技术与产品壁垒】/);
  assert.match(input, /【竞争格局与差异化】/);
  assert.match(input, /核心技术/);
  assert.match(input, /直接竞品/);
  assert.match(rules, /专利数量.*不能单独证明可持续壁垒/);
  assert.match(rules, /直接竞品、间接替代和客户自建方案/);
  assert.match(rules, /StartupResearch 公开公司样本/);
  assert.match(rules, /evidenceQuotes/);
  assert.match(group.fields[0].instruction, /1-3 条/);
});

test("StartupResearch evidence routing bounds the group and single-field model inputs", () => {
  const fields = progressiveCompanyFields({
    targetSections: ["技术与产品壁垒", "竞争格局与差异化"]
  });
  const material = {
    text: [
      "核心技术采用专有工艺并通过客户验证。",
      "直接竞品提供标准化产品，客户也可选择自建。",
      "普通材料".repeat(30000)
    ].join("\n")
  };
  const generic = "通用正文".repeat(30000);
  const groupInput = buildGroupSpecificModelInput({ name: "壁垒与竞争", fields }, material, generic);
  const fieldInput = buildFieldSpecificModelInput(fields[0], material, generic);

  assert.match(groupInput, /核心技术/);
  assert.match(groupInput, /直接竞品/);
  assert.ok(groupInput.length < 30000);
  assert.ok(fieldInput.length < 26000);
});

test("company evidence routing handles empty, clipped and scalar targeting inputs", () => {
  assert.equal(collectFieldEvidence("", ["壁垒"]), "");
  assert.equal(collectFieldEvidence("普通正文", []), "");
  assert.equal(collectFieldEvidence("普通正文", "壁垒"), "");
  assert.equal(collectFieldEvidence("普通正文", ["壁垒"]), "");
  assert.equal(clipEvidenceLine("", { maxChars: 8 }), "");
  assert.equal(clipEvidenceLine("短文本", { maxChars: 8 }), "短文本");
  assert.equal(clipEvidenceLine("abcdefghijk", { keywords: [], maxChars: 5 }), "abcde…");
  assert.equal(
    clipEvidenceLine(`${"a".repeat(20)}壁垒${"b".repeat(20)}`, {
      keywords: ["壁垒"],
      maxChars: 12
    }),
    `…${"a".repeat(3)}壁垒${"b".repeat(7)}…`
  );
  assert.equal(
    clipEvidenceLine(`${"a".repeat(20)}壁垒`, {
      keywords: ["壁垒"],
      maxChars: 12
    }),
    `…${"a".repeat(3)}壁垒`
  );
  assert.equal(
    clipEvidenceLine(`${"a".repeat(20)}壁垒`, {
      keywords: [null],
      maxChars: 12
    }),
    `${"a".repeat(12)}…`
  );
  assert.deepEqual(normalizeTargetSections("sections.技术与产品壁垒"), ["技术与产品壁垒"]);
  assert.deepEqual(normalizeTargetSections(["", null, "竞争格局与差异化"]), ["竞争格局与差异化"]);
  assert.match(buildCompanyFieldQualityInstruction("invalid"), /字段正文不得包含其它 Wiki 栏目标题/);
});

test("company moat evidence routing covers bounded overlap and no-evidence fallbacks", () => {
  const field = progressiveCompanyFields({ targetSections: ["技术与产品壁垒"] })[0];
  const evidence = collectFieldEvidence([
    "上下文说明",
    "核心技术采用专有数据闭环。",
    "技术壁垒仍需独立测评验证。",
    "尾部说明"
  ].join("\n"), ["", "核心技术", "技术壁垒"], {
    maxChars: 20,
    windowSize: 1,
    maxMatchedLineChars: 18,
    maxContextLineChars: 6
  });

  assert.match(evidence, /核心技术/);
  assert.ok(evidence.length <= 20);
  assert.match(
    buildFieldSpecificModelInput(field, { text: "核心技术采用专有数据闭环。" }, "通用正文"),
    /^字段强证据片段：/
  );
  assert.equal(buildFieldSpecificModelInput(field, {}, "通用正文"), "通用正文");
  assert.equal(buildFieldSpecificModelInput({}, null, "通用正文"), "通用正文");
  assert.equal(buildGroupSpecificModelInput({ fields: [] }, {}, "通用正文"), "通用正文");
});
