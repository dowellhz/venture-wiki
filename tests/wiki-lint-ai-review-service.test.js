const test = require("node:test");
const assert = require("node:assert/strict");
const { buildReviewMessages, normalizeReviews } = require("../quality/wiki-lint-ai-review-service.js");

test("wiki lint AI review prompt forbids regex-style semantic extraction", () => {
  const messages = buildReviewMessages([{
    entryId: "entry1",
    title: "测试公司",
    entryText: "测试公司创始人为张三。",
    sources: [{ sourceId: "src1", title: "来源", text: "测试公司创始人为张三。" }]
  }]);

  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /严禁输出正则抽取结果/);
  assert.match(messages[0].content, /无法确认时 hasConflict=false/);
});

test("normalizeReviews keeps only complete AI-confirmed conflicts", () => {
  const reviews = normalizeReviews({
    reviews: [{
      entryId: "entry1",
      hasConflict: true,
      conflicts: [{
        field: "CEO/创始人",
        entryFact: "CEO 为张三",
        sourceFact: "CEO 为李四",
        sourceId: "src1",
        reason: "同一字段明确不同",
        severity: "error"
      }, {
        field: "成立时间",
        entryFact: "",
        sourceFact: "2021年"
      }]
    }, {
      entryId: "",
      hasConflict: true,
      conflicts: []
    }]
  });

  assert.deepEqual(reviews, [{
    entryId: "entry1",
    hasConflict: true,
    conflicts: [{
      field: "CEO/创始人",
      entryFact: "CEO 为张三",
      sourceFact: "CEO 为李四",
      sourceId: "src1",
      reason: "同一字段明确不同",
      severity: "error"
    }]
  }]);
});

test("fact review validates complete coverage and evidence instead of accepting a missing decision", () => {
  const { validateReviewCoverage } = require("../quality/wiki-lint-ai-review-service.js");
  const input = [{ entryId: "e", sources: [{ sourceId: "s" }] }];
  assert.doesNotThrow(() => validateReviewCoverage([{ entryId: "e", hasConflict: false, conflicts: [] }], input));
  for (const value of [undefined, [], [{ entryId: "other", hasConflict: false, conflicts: [] }],
    [{ entryId: "e", conflicts: [] }], [{ entryId: "e", hasConflict: true, conflicts: [] }],
    [{ entryId: "e", hasConflict: true, conflicts: [{ field: "CEO", entryFact: "A", sourceFact: "B", sourceId: "unknown" }] }]]) {
    assert.throws(() => validateReviewCoverage(value, input), /事实审计/);
  }
});

test("budgeted fact review restores confirmed results across instances and refuses multi-entry charging", async () => {
  const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");
  let checkpoint = {};
  let requests = 0;
  let acknowledge = true;
  let config = { apiKey: "key", model: "model", provider: "deepseek" };
  const items = [{ entryId: "e", title: "公司", entryText: "CEO A", sources: [{ sourceId: "s", text: "CEO A" }] }];
  const context = () => ({ radarBusinessTaskId: "business", modelCallOutputTokenLimit: 128,
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
    checkpointData: structuredClone(checkpoint), checkpoint: async patch => {
      if (!acknowledge) return { ok: false, error: "checkpoint unavailable" };
      checkpoint = structuredClone({ ...checkpoint, ...patch }); return { ok: true };
    } });
  const service = () => createWikiLintAiReviewService({ getModelConfig: () => config,
    fetchImpl: async () => { requests++; return { ok: true, json: async () => ({ choices: [{ message: {
      content: JSON.stringify({ reviews: [{ entryId: "e", hasConflict: false, conflicts: [] }] })
    } }] }) }; } });
  const first = await service().reviewCompanyFactConflicts(items, context());
  config = { ...config, apiKey: "rotated" };
  assert.deepEqual(await service().reviewCompanyFactConflicts(items, context()), first);
  assert.equal(requests, 1);
  config = { ...config, model: "changed" };
  await service().reviewCompanyFactConflicts(items, context());
  assert.equal(requests, 2);
  acknowledge = false;
  await assert.rejects(service().reviewCompanyFactConflicts([{ ...items[0], entryText: "new evidence" }], context()), /checkpoint/);
  assert.equal(requests, 3, "checkpoint failure cannot replay a successful model call");
  await service().reviewCompanyFactConflicts(items, context());
  assert.equal(requests, 3, "failed save preserves previous compatible result");
  await assert.rejects(service().reviewCompanyFactConflicts([...items, { ...items[0], entryId: "other" }], context()), /逐条目/);
  await assert.rejects(service().reviewCompanyFactConflicts(items, { ...context(), checkpoint: undefined }), /checkpoint/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(service().reviewCompanyFactConflicts(items, { ...context(), signal: controller.signal }));
  assert.equal(requests, 3);
  acknowledge = true;
  checkpoint.wikiLintFactReview.designVersion = "wiki-lint-fact-review-v2";
  await service().reviewCompanyFactConflicts(items, context());
  assert.equal(requests, 4, "old text-only design cannot satisfy the structured review");
  assert.equal(checkpoint.wikiLintFactReview.designVersion, "wiki-lint-fact-review-v4");
});

test("fact audit includes tail facts and refuses oversized input before model spending", async () => {
  const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");
  let requests = 0;
  const entryTail = "CEO is Alice", sourceTail = "CEO is Bob";
  const service = createWikiLintAiReviewService({ getModelConfig: () => ({ apiKey: "key", model: "test" }),
    fetchImpl: async (_url, request) => {
      requests++;
      const input = JSON.parse(JSON.parse(request.body).messages[1].content).entries[0];
      assert.ok(input.entryText.endsWith(entryTail)); assert.ok(input.sources[0].text.endsWith(sourceTail));
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reviews: [
        { entryId: "e", hasConflict: false, conflicts: [] }
      ] }) } }] }) };
    } });
  const item = { entryId: "e", entryText: "a".repeat(3000) + entryTail, sources: [{ sourceId: "s", text: "b".repeat(3000) + sourceTail }] };
  await service.reviewCompanyFactConflicts([item]);
  await assert.rejects(service.reviewCompanyFactConflicts([{ ...item, entryText: "x".repeat(300000) }], {
    radarBusinessTaskId: "original", checkpoint: async () => assert.fail("oversize must not change checkpoint"),
    modelCallBudget: { reserve: async () => assert.fail("oversize must not reserve model budget") }
  }), error => error.code === "FACT_AUDIT_INPUT_TOO_LARGE");
  assert.equal(requests, 1);
});


test("fact review sends canonical fields unchanged and binds checkpoint reuse to their content", async () => {
  const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");
  let checkpoint = {}, calls = 0, reservations = 0;
  const structured = { basicInfo: { CEO: "Alice", 成立时间: "2026年" },
    foundingTeam: { content: "Alice 创办公司", sourceRefs: ["s"] },
    financing: { rounds: [{ amount: 100, currency: "USD", date: "2026-06-01", investors: ["Fund A"] }] } };
  const item = { entry: { id: "e", title: "公司", summary: "已发布摘要", sections: {}, companyIntroData: structured },
    sources: [{ id: "s", parsedText: "CEO 是 Bob，成立时间为 2025年。" }] };
  const context = () => ({ radarBusinessTaskId: "original", modelCallOutputTokenLimit: 128,
    modelCallBudget: { reserve: async () => { reservations++; return { ok: true, reservationId: "r" }; }, settle: async () => ({ ok: true }) },
    checkpointData: structuredClone(checkpoint), checkpoint: async patch => { checkpoint = { ...checkpoint, ...structuredClone(patch) }; return { ok: true }; } });
  const service = createWikiLintAiReviewService({ getModelConfig: () => ({ apiKey: "key", model: "test" }),
    fetchImpl: async (_url, request) => {
      calls++;
      const submitted = JSON.parse(JSON.parse(request.body).messages[1].content).entries[0];
      assert.deepEqual(submitted.companyIntroData, item.entry.companyIntroData);
      assert.equal(submitted.entryText, "已发布摘要");
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reviews: [
        { entryId: "e", hasConflict: true, conflicts: [{ field: "companyIntroData.basicInfo.CEO", entryFact: "Alice", sourceFact: "Bob", sourceId: "s" }] }
      ] }) } }] }) };
    } });
  assert.equal((await service.reviewCompanyFactConflicts([item], context()))[0].hasConflict, true);
  await service.reviewCompanyFactConflicts([item], context());
  assert.equal(calls, 1);
  item.entry.companyIntroData.basicInfo.成立时间 = "2025年";
  await service.reviewCompanyFactConflicts([item], context());
  assert.equal(calls, 2, "canonical-only edits invalidate old review results");
  assert.equal(reservations, 2);
  item.entry.companyIntroData.foundingTeam.content = "中".repeat(100000);
  await assert.rejects(service.reviewCompanyFactConflicts([item], context()), error => error.code === "FACT_AUDIT_INPUT_TOO_LARGE");
  assert.equal(calls, 2, "oversized structured input must not be silently clipped");
  assert.equal(reservations, 2);
});
