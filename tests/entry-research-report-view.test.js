"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("industry report renders planning, coverage and non-blocking warnings", () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../frontend/entry-research-report-view.js"), "utf8"),
    context
  );
  const view = context.window.WikiEntryResearchReportView.create({
    escapeHtml: (value) => String(value || "")
  });
  const html = view.renderResearchExecutionSection({
    researchPlan: {
      engine: "open_deep_research",
      planningMode: "generated",
      planning: {
        status: "generated",
        objective: "研究国产算力下的 Token 效率",
        questionCount: 8,
        sectionCount: 12,
        queryGroupCount: 10
      },
      queryCoverage: { planned: 10, completed: 8, observable: true },
      sectionCoverage: { total: 12, covered: 9 },
      warnings: ["创业案例只有单一来源"],
      blockingReasons: []
    }
  });

  assert.match(html, /研究执行/);
  assert.match(html, /AI 规划/);
  assert.match(html, /研究问题 8/);
  assert.match(html, /研究调用 8/);
  assert.match(html, /来源覆盖 9\/12/);
  assert.match(html, /已发布并保留提示/);
  assert.match(html, /创业案例只有单一来源/);
});

test("industry report execution section stays hidden for legacy reports", () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../frontend/entry-research-report-view.js"), "utf8"),
    context
  );
  const view = context.window.WikiEntryResearchReportView.create({
    escapeHtml: (value) => String(value || "")
  });

  assert.equal(view.renderResearchExecutionSection({ researchPlan: null }), "");
});
