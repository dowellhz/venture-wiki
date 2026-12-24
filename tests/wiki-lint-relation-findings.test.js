"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { computeRelationFindings } = require("../quality/wiki-lint-scan-service.js");

const OPTIONS = {
  id: (prefix) => `${prefix}_1`,
  now: () => "2026-07-31T00:00:00.000Z"
};

test("relation lint trusts formal assertions instead of body keywords", () => {
  const entries = [{
    id: "company_1",
    title: "已有关系公司",
    type: "公司",
    status: "已发布",
    summary: "正文没有行业、融资或创始人关键词。"
  }, {
    id: "report_1",
    title: "孤立报告",
    type: "行业",
    status: "已发布",
    summary: "正文碰巧提到已有关系公司。"
  }];
  const findings = computeRelationFindings(entries, {
    ...OPTIONS,
    relationSnapshot: {
      available: true,
      revision: "relation_revision_1",
      byEntryId: {
        company_1: {
          activeRelationCount: 1,
          factCount: 1,
          editorialCount: 0,
          broken: [],
          stale: [],
          strongCandidates: []
        },
        report_1: {
          activeRelationCount: 0,
          factCount: 0,
          editorialCount: 0,
          broken: [],
          stale: [],
          strongCandidates: []
        }
      }
    }
  });

  assert.equal(findings.some((item) => item.targetId === "company_1"), false);
  assert.equal(findings.some((item) => (
    item.targetId === "report_1" && item.category === "orphan_content"
  )), true);
  assert.equal(findings.find((item) => item.targetId === "report_1").candidates[0].kind, "add_content_connection");
});

test("relation lint reports lifecycle findings from structured relation state", () => {
  const findings = computeRelationFindings([{
    id: "report_1",
    title: "更新后的报告",
    type: "行业",
    status: "已发布"
  }], {
    ...OPTIONS,
    relationSnapshot: {
      available: true,
      revision: "relation_revision_2",
      byEntryId: {
        report_1: {
          activeRelationCount: 1,
          factCount: 0,
          editorialCount: 1,
          strongCandidates: [],
          broken: [{ relationId: "broken_1" }],
          stale: [{ relationId: "stale_1" }]
        }
      }
    }
  });

  assert.deepEqual(findings.map((item) => item.category), [
    "broken_connection",
    "stale_connection"
  ]);
  assert.equal(findings[0].candidates[0].kind, "repair_content_relations");
});
