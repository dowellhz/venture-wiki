"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  VC_PRESENTATION_DESIGN_PLAYBOOK,
  VC_PRESENTATION_DESIGN_VERSION,
  buildVcDesignPrompt
} = require("../report/pptx/presentation-vc-design-playbook.js");

test("VC design playbook is versioned, immutable and machine readable", () => {
  assert.equal(VC_PRESENTATION_DESIGN_VERSION, "vc-engineer-notebook-8");
  assert.equal(VC_PRESENTATION_DESIGN_PLAYBOOK.version, VC_PRESENTATION_DESIGN_VERSION);
  assert.equal(Object.isFrozen(VC_PRESENTATION_DESIGN_PLAYBOOK), true);
  assert.equal(Object.isFrozen(VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.sections), true);
  assert.equal(VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.sections.length, 3);
  assert.equal(VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumSlides, 30);
  assert.equal(VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumTableColumns, 5);
  assert.equal(VC_PRESENTATION_DESIGN_PLAYBOOK.density.targetImplicationSlides, 4);
  assert.equal(VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumRiskSlides, 1);
  assert.equal(VC_PRESENTATION_DESIGN_PLAYBOOK.visualSystem.palette.china, "#E9852D");
  assert.equal(VC_PRESENTATION_DESIGN_PLAYBOOK.visualSystem.palette.overseas, "#2F6FAE");
  assert.match(VC_PRESENTATION_DESIGN_PLAYBOOK.visualSystem.base, /工程方格纸/);
});

test("VC design prompt teaches editorial decisions instead of slide coordinates", () => {
  const prompt = buildVcDesignPrompt();

  assert.match(prompt, /先审计事实和证据/);
  assert.match(prompt, /数字比较优先图表/);
  assert.match(prompt, /多字段比较优先表格/);
  assert.match(prompt, /只保留会改变投资判断的信息/);
  assert.match(prompt, /AI 判断页以 8 至 12 页为目标/);
  assert.match(prompt, /只决定核心判断、页面角色、内容取舍/);
  assert.doesNotMatch(prompt, /x:\s*\d|y:\s*\d/);
});
