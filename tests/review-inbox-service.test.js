"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createReviewInboxService
} = require("../review-inbox/review-inbox-service.js");

test("review inbox aggregates domain review items into one stable contract", async () => {
  const service = createReviewInboxService({
    readDrafts: async () => [{
      id: "draft_1",
      title: "公司草稿",
      quality: {
        status: "blocked",
        findings: [{ severity: "error", category: "entity_identity_unresolved", message: "主体身份冲突" }]
      },
      createdAt: "2026-07-18T01:00:00.000Z"
    }],
    readPersonDuplicateReviews: async () => [{
      id: "person_1|person_2",
      left: { id: "person_1", title: "陈东坡" },
      right: { id: "person_2", title: "陈东坡" },
      decision: { confidence: 0.9, reason: "同名且公司相同" }
    }],
    readCompanyIdentityReviews: async () => {
      throw new Error("company identity has no actionable inbox route");
    },
    readRelationCandidates: async () => {
      throw new Error("non-actionable relation source must not be read");
    },
    readLintFindings: async () => {
      throw new Error("non-actionable lint source must not be read");
    },
    now: () => "2026-07-20T00:00:00.000Z"
  });

  const result = await service.query();

  assert.equal(result.ok, true);
  assert.equal(result.summary.total, 2);
  assert.deepEqual(result.summary.byKind, {
    draft: 1,
    person_duplicate: 1
  });
  assert.equal(result.items[0].severity, "high");
  assert.ok(result.items.every((item) => item.target.refId));
  assert.ok(result.items.every((item) => item.actions.length === 1));
  assert.deepEqual(result.warnings, []);
});

test("review inbox filters and reports a failed source without hiding other items", async () => {
  const service = createReviewInboxService({
    readDrafts: async () => [{ id: "draft_1", title: "Alpha", reviewStatus: "manual_review" }],
    readPersonDuplicateReviews: async () => {
      throw new Error("person review unavailable");
    },
    readCompanyIdentityReviews: async () => []
  });

  const result = await service.query({ kind: "draft", query: "alpha", limit: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].kind, "draft");
  assert.equal(result.page.total, 1);
  assert.deepEqual(result.warnings, [{
    kind: "person_duplicate",
    error: "person review unavailable"
  }]);
});

test("review inbox omits terminal drafts from items and summary", async () => {
  const service = createReviewInboxService({
    readDrafts: async () => [
      { id: "draft_open", title: "待审核", lifecycleStatus: "草稿" },
      {
        id: "draft_blocked",
        title: "阻断草稿",
        lifecycleStatus: "草稿",
        quality: {
          status: "blocked",
          findings: [{ severity: "error", category: "entity_identity_unresolved", message: "主体身份冲突" }]
        }
      },
      { id: "draft_published", title: "已发布", lifecycleStatus: "已发布" },
      { id: "draft_rejected", title: "已退回", lifecycleStatus: "已退回" },
      { id: "draft_archived", title: "已归档", status: "archived" }
    ]
  });

  const result = await service.query();

  assert.equal(result.summary.total, 1);
  assert.deepEqual(result.items.map((item) => item.id), ["draft:draft_blocked"]);
});

test("review inbox omits an expired financing draft before archival persistence catches up", async () => {
  const service = createReviewInboxService({
    readDrafts: async () => [{
      id: "draft_expired",
      title: "过期融资草稿",
      qualityProfile: "financing_radar",
      createdAt: "2026-08-01T00:00:00.000Z",
      quality: {
        status: "blocked",
        findings: [{ severity: "error", category: "entity_identity_unresolved", message: "主体身份冲突" }]
      }
    }],
    now: () => "2026-08-14T00:00:00.000Z"
  });

  const result = await service.query();

  assert.equal(result.summary.total, 0);
  assert.equal(result.summary.triage.discarded, 1);
});

test("review inbox uses the configured retention period for every draft type", async () => {
  const service = createReviewInboxService({
    readDrafts: async () => [{
      id: "draft_company",
      title: "临界公司草稿",
      type: "公司",
      createdAt: "2026-08-06T00:00:00.000Z",
      reviewStatus: "manual_review"
    }],
    getDraftReviewRetentionConfig: () => ({ maxAgeDays: "10" }),
    now: () => "2026-08-14T00:00:00.000Z"
  });

  const result = await service.query();

  assert.equal(result.summary.total, 1);
  assert.equal(result.items[0].target.refId, "draft_company");
});

test("review inbox assigns repairable quality drafts to automation instead of people", async () => {
  const service = createReviewInboxService({
    readDrafts: async () => [
      {
        id: "draft_timeout",
        title: "自动恢复草稿",
        quality: {
          status: "blocked",
          findings: [{ severity: "error", category: "company_generation_incomplete", message: "模型请求超时" }]
        }
      },
      { id: "draft_stale", title: "普通草稿", quality: { status: "ready" } }
    ]
  });

  const result = await service.query();

  assert.equal(result.summary.total, 0);
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.summary.triage, {
    autoManaged: 1,
    discarded: 1,
    collapsed: 0
  });
});

test("review inbox keeps only the latest manual draft for the same company target", async () => {
  const manualFinding = {
    severity: "error",
    category: "entity_identity_unresolved",
    message: "主体身份冲突"
  };
  const service = createReviewInboxService({
    readDrafts: async () => [
      {
        id: "draft_old",
        title: "星环科技有限公司",
        type: "公司",
        updatedAt: "2026-07-18T01:00:00.000Z",
        quality: { status: "blocked", findings: [manualFinding] }
      },
      {
        id: "draft_latest",
        title: "星环科技",
        type: "公司",
        updatedAt: "2026-07-19T01:00:00.000Z",
        quality: { status: "blocked", findings: [manualFinding] }
      }
    ]
  });

  const result = await service.query();

  assert.deepEqual(result.items.map((item) => item.id), ["draft:draft_latest"]);
  assert.equal(result.summary.triage.collapsed, 1);
});

test("review inbox discards malformed person review records without an exact pair", async () => {
  const service = createReviewInboxService({
    readPersonDuplicateReviews: async () => [{
      id: "person_1|person_2",
      left: { id: "person_1", title: "陈东坡" },
      right: { title: "陈东坡" }
    }]
  });

  const result = await service.query();

  assert.equal(result.summary.total, 0);
  assert.equal(result.summary.triage.discarded, 1);
});
