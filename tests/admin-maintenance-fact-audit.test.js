"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const { renderWikiLintFinding } = require("../frontend/admin-maintenance-view.js");
const escapeHtml = value => String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
test("audit status has no research buttons and review controls carry the displayed version", () => {
  const status = new JSDOM(renderWikiLintFinding({ id: "status", category: "fact_audit_status", candidates: [{ kind: "web_research" }] }, escapeHtml));
  assert.equal(status.window.document.querySelectorAll("button").length, 0);
  status.window.close();
  const audit = new JSDOM(renderWikiLintFinding({ id: "lint_fact_audit_e", detail: { auditProjection: { jobId: "job", inputRevision: "input", reviewVersion: 3 } } }, escapeHtml));
  const buttons = audit.window.document.querySelectorAll("[data-fact-audit-review]");
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].dataset.reviewVersion, "3");
  assert.equal(buttons[0].dataset.jobId, "job");
  assert.equal(audit.window.document.querySelector("textarea").maxLength, 2000);
  audit.window.close();
});

test("audit task panel shows failure and historical completion separately with bounded pagination", () => {
  const { renderFactAuditStatus } = require("../frontend/admin-maintenance-view.js");
  const dom = new JSDOM(renderFactAuditStatus({ observedAt: "2026-09-29T00:00:00Z", hasMore: true, nextCursor: 'entry<&"', items: [
    { title: "失败公司", status: "failed", error: "预算不足", attempt: 2, retryLimit: 3 },
    { title: "历史结果", status: "completed", reason: "submitted_input_only" },
    { title: "旧审计", status: "waiting", reason: "review_design_changed" }
  ] }, escapeHtml));
  assert.match(dom.window.document.body.textContent, /执行失败.*预算不足/s);
  assert.match(dom.window.document.body.textContent, /不证明当前正文已通过/);
  assert.match(dom.window.document.body.textContent, /审计范围已更新，历史结果需要复核/);
  assert.equal(dom.window.document.querySelectorAll("[data-fact-audit-page]")[1].dataset.factAuditPage, 'entry<&"');
  assert.equal(dom.window.document.querySelectorAll("[data-wiki-lint-research]").length, 0);
  dom.window.close();
});

test("repair panel distinguishes saved content from solved findings and escapes task errors", () => {
  const { renderRemediationStatus } = require("../frontend/admin-maintenance-view.js");
  const dom = new JSDOM(renderRemediationStatus({ observedAt: "now", enabled: true, hasMore: true, nextCursor: 'f<&"',
    items: [{ title: "公司", tasks: [{ status: "saved", reason: "reaudit_required", nextAction: "inspect_result", targetField: "sections.创始团队",
      error: "<script>bad()</script>", attempt: 2, retryLimit: 3 }] }] }, escapeHtml));
  assert.match(dom.window.document.body.textContent, /内容已保存.*原问题尚未完成复检/s);
  assert.match(dom.window.document.body.textContent, /第 2 \/ 3 次尝试/);
  assert.equal(dom.window.document.querySelector("script"), null);
  assert.equal(dom.window.document.querySelectorAll("[data-remediation-page]")[1].dataset.remediationPage, 'f<&"');
  dom.window.close();
});
