"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  batchPages,
  createMeetingSumMaterialDigestService,
  dedupeItems,
  normalizeItems,
  normalizePages
} = require("../meeting-sum/meeting-sum-material-digest-service.js");
const { Result } = require("../shared/result.js");

const NOW = "2026-07-29T00:00:00.000Z";

test("meeting-sum material digest preserves first-pass and audit details by PDF page", async () => {
  const calls = [];
  const service = createMeetingSumMaterialDigestService({
    structuredJsonModelService: {
      generateJson: async ({ operation }) => {
        calls.push(operation);
        if (operation === "meeting_sum_material_digest") {
          return Result.ok({
            value: {
              items: [
                {
                  page: 1,
                  topic: "技术",
                  kind: "discussion",
                  text: "讨论 IPL 的前向参数更新机制。"
                },
                {
                  page: 2,
                  topic: "融资",
                  kind: "plan",
                  text: "第二轮计划募集 2000-3000 万美元。"
                }
              ]
            }
          });
        }
        return Result.ok({
          value: {
            items: [{
              page: 1,
              topic: "技术",
              kind: "question",
              speaker: "投资人",
              text: "追问 0.3 秒更新指标的测试条件。"
            }]
          }
        });
      }
    },
    now: () => NOW
  });

  const result = await service.extract({
    request: { requestId: "req", requestedCompanyName: "无涯智远" },
    document: {
      id: "pdf",
      pages: [
        { page: 1, text: "IPL 技术讨论和性能指标。" },
        { page: 2, text: "融资计划和估值讨论。" }
      ]
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    "meeting_sum_material_digest",
    "meeting_sum_material_digest_audit"
  ]);
  assert.equal(result.digest.items.length, 3);
  assert.equal(result.digest.items[2].page, 2);
  assert.equal(result.digest.items.find((item) => item.kind === "question").speaker, "投资人");
  assert.deepEqual(result.digest.coverage.coveredPages, [1, 2]);
  assert.deepEqual(result.digest.coverage.fallbackPages, []);
  assert.equal(result.digest.extraction.auditedBatches, 1);
});

test("meeting-sum material digest retains original excerpts when AI misses or fails pages", async () => {
  let call = 0;
  const service = createMeetingSumMaterialDigestService({
    structuredJsonModelService: {
      generateJson: async () => {
        call += 1;
        if (call === 1) {
          return Result.ok({
            value: {
              items: [{ page: 1, topic: "团队", kind: "fact", text: "团队有四名核心成员。" }]
            }
          });
        }
        return Result.fail("audit unavailable");
      }
    },
    now: () => NOW
  });

  const result = await service.extract({
    request: { requestId: "req" },
    document: {
      id: "pdf",
      pages: [
        { page: 1, text: "团队信息。" },
        { page: 2, text: "客户、商业模式和行动计划的完整原文。" }
      ]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.digest.items.length, 2);
  assert.equal(result.digest.items[1].page, 2);
  assert.equal(result.digest.items[1].fallback, true);
  assert.match(result.digest.items[1].text, /客户、商业模式和行动计划/);
  assert.deepEqual(result.digest.coverage.fallbackPages, [2]);
  assert.equal(result.digest.extraction.failures[0].pass, "audit");
});

test("meeting-sum material digest stops cleanly when cancellation aborts model work", async () => {
  const signal = { aborted: true };
  const service = createMeetingSumMaterialDigestService({
    structuredJsonModelService: {
      generateJson: async () => Result.fail("aborted")
    }
  });
  const result = await service.extract({
    document: { id: "pdf", pages: [{ page: 1, text: "正文" }] }
  }, { signal });

  assert.equal(result.ok, false);
  assert.match(result.error, /取消|aborted/);
});

test("meeting-sum material digest propagates cancellation during the second pass", async () => {
  const signal = { aborted: false };
  let calls = 0;
  const service = createMeetingSumMaterialDigestService({
    structuredJsonModelService: {
      generateJson: async () => {
        calls += 1;
        if (calls === 1) return Result.ok({ value: { items: [] } });
        signal.aborted = true;
        return Result.fail("audit aborted");
      }
    }
  });
  const result = await service.extract({
    document: { id: "pdf", pages: [{ page: 1, text: "正文" }] }
  }, { signal });

  assert.equal(result.ok, false);
  assert.match(result.error, /audit aborted/);
});

test("meeting-sum material digest validates its model dependency and handles an empty PDF", async () => {
  assert.throws(
    () => createMeetingSumMaterialDigestService(),
    /structuredJsonModelService.generateJson is required/
  );
  const service = createMeetingSumMaterialDigestService({
    structuredJsonModelService: { generateJson: async () => Result.ok({ value: {} }) },
    now: () => NOW
  });
  const result = await service.extract({ document: { id: "pdf", pages: [] } });

  assert.equal(result.ok, true);
  assert.deepEqual(result.digest.items, []);
  assert.equal(result.digest.coverage.ratio, 0);
  assert.match(result.digest.extraction.failures[0].error, /没有可整理正文/);
});

test("meeting-sum material digest falls back to every page when both AI passes fail", async () => {
  const progress = [];
  const service = createMeetingSumMaterialDigestService({
    structuredJsonModelService: {
      generateJson: async () => Result.fail("model unavailable")
    },
    now: () => NOW
  });
  const result = await service.extract({
    request: { requestId: "req" },
    document: {
      id: "pdf",
      pages: [
        { page: 1, text: "第一页完整原文" },
        { page: 2, text: "第二页完整原文" }
      ]
    }
  }, {
    reportProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.digest.coverage.fallbackPages, [1, 2]);
  assert.equal(result.digest.items.every((item) => item.fallback), true);
  assert.equal(result.digest.extraction.completedBatches, 0);
  assert.equal(result.digest.extraction.failures.length, 2);
  assert.match(progress[0].message, /1\/1/);
});

test("meeting-sum material digest helpers normalize, split and deduplicate defensive inputs", () => {
  assert.deepEqual(normalizePages([
    { page: 2, title: " 标题 ", rawText: " 正文 " },
    { num: 3, markdown: "Markdown" },
    null,
    { page: 0, text: "" }
  ]), [
    { page: 2, title: "标题", text: "正文" },
    { page: 3, title: "", text: "Markdown" }
  ]);
  assert.equal(batchPages([
    { page: 1, text: "1234" },
    { page: 2, text: "5678" }
  ], 5).length, 2);

  const items = normalizeItems([
    { page: 1, summary: " 同一内容 ", kind: "unknown" },
    { page: 1, detail: "同一内容", kind: "discussion" },
    { page: 0, text: "无效" },
    null
  ], { id: "pdf" }, () => NOW);
  assert.equal(items.length, 2);
  assert.equal(items[0].kind, "discussion");
  assert.equal(items[0].sourceRef, "pdf");
  assert.equal(dedupeItems(items).length, 1);
});
