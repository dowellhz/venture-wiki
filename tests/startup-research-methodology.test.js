"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  STARTUP_RESEARCH_METHODOLOGY,
  buildStartupResearchFieldInstruction,
  buildStartupResearchPlanningInstruction,
  isStartupResearchTargetField,
  startupResearchMethodologySnapshot
} = require("../shared-company/research/startup-research-methodology.js");

test("StartupResearch methodology is versioned and distinguishes method from evidence", () => {
  const snapshot = startupResearchMethodologySnapshot();

  assert.equal(snapshot.id, "startupresearch_highlights");
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.referenceUrl, "https://startupresearch.co.kr/eng/");
  assert.deepEqual(snapshot.targetFields, ["技术与产品壁垒", "竞争格局与差异化"]);
  assert.notEqual(snapshot.targetFields, STARTUP_RESEARCH_METHODOLOGY.targetFields);
  assert.match(buildStartupResearchPlanningInstruction(), /分析结构参考，不是目标公司的事实来源/);
  assert.match(buildStartupResearchPlanningInstruction(), /禁止使用“公司自述”/);
});

test("StartupResearch field instructions preserve evidence boundaries", () => {
  const moat = buildStartupResearchFieldInstruction("技术与产品壁垒");
  const competition = buildStartupResearchFieldInstruction("竞争格局与差异化");

  assert.match(moat, /1-3 条/);
  assert.match(moat, /当前产品优势/);
  assert.match(competition, /直接竞品、间接替代或客户自建方案/);
  assert.match(competition, /没有可核验比较依据时留空/);
  assert.equal(buildStartupResearchFieldInstruction("核心业务"), "");
  assert.equal(isStartupResearchTargetField("技术与产品壁垒"), true);
  assert.equal(isStartupResearchTargetField("核心业务"), false);
});
