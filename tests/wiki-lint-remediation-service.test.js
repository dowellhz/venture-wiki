const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createWikiLintRemediationService,
  buildRemediationContext
} = require("../quality/wiki-lint-remediation-service.js");

test("lint remediation queues high-risk findings for manual review", async () => {
  const audits = [];
  const service = createWikiLintRemediationService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.remediateFindings({
    actor: "test",
    findings: [{
      id: "finding1",
      status: "open",
      category: "cross_page_contradiction",
      targetType: "entry",
      targetId: "entry1",
      title: "测试公司"
    }]
  });

  assert.equal(result.plans[0].strategy, "manual_review");
  assert.deepEqual(result.executions.map((item) => item.stage), ["planned", "queued"]);
  assert.equal(result.summary.queuedReview, 1);
  assert.equal(audits[0].type, "wiki.lint.remediation");
});

test("lint remediation stops when research fails", async () => {
  const service = createWikiLintRemediationService({
    researchService: {
      researchPlan: async () => ({ ok: false, error: "search failed", bundle: { sources: [] } })
    },
    id: (prefix) => `${prefix}_2`,
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.remediateFindings({
    findings: [{
      id: "finding1",
      status: "open",
      category: "company_field_gap",
      detail: { missingFields: ["CEO"] },
      targetType: "entry",
      targetId: "entry1",
      title: "测试公司"
    }]
  });

  assert.deepEqual(result.executions.map((item) => item.stage), ["planned", "researched"]);
  assert.equal(result.executions[1].status, "failed");
  assert.equal(result.summary.failed, 1);
});

test("lint remediation queues generated patches when apply is not configured", async () => {
  const service = createWikiLintRemediationService({
    researchService: {
      researchPlan: async () => ({
        ok: true,
        bundle: { sources: [{ sourceId: "src1" }], text: "CEO 张三拥有多年经验。" }
      })
    },
    patchGeneratorService: {
      generatePatch: async () => ({
        ok: true,
        candidate: { status: "candidate", field: "sections.CEO", after: "张三，拥有多年经验。" },
        patch: { operations: [{ path: "sections.CEO", after: "张三，拥有多年经验。" }] },
        quality: { decision: "auto_apply", passed: true, failures: [] }
      })
    },
    id: (prefix) => `${prefix}_3`,
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.remediateFindings({
    allowMediumRiskAutoApply: true,
    findings: [{
      id: "finding1",
      status: "open",
      category: "company_field_gap",
      detail: { missingFields: ["CEO"] },
      targetType: "entry",
      targetId: "entry1",
      title: "测试公司"
    }],
    state: { entries: [{ id: "entry1", sections: { CEO: "张三" } }] }
  });

  assert.deepEqual(result.executions.map((item) => item.stage), ["planned", "researched", "generated", "gated", "queued"]);
  assert.equal(result.executions[2].targetField, "sections.CEO");
  assert.equal(result.executions[2].originalValue, "张三");
  assert.equal(result.executions[2].generatedCandidate.after, "张三，拥有多年经验。");
  assert.equal(result.summary.patchGenerated, 1);
  assert.equal(result.summary.qualityPassed, 1);
  assert.equal(result.summary.autoApplied, 0);
  assert.equal(result.summary.queuedReview, 1);
});

test("lint remediation applies patches only through injected applyPatch", async () => {
  const applied = [];
  const audits = [];
  const state = {
    entries: [{ id: "entry1", sections: { CEO: "" } }]
  };
  const service = createWikiLintRemediationService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    researchService: {
      researchPlan: async () => ({ ok: true, bundle: { sources: [{ sourceId: "src1" }] } })
    },
    patchGeneratorService: {
      generatePatch: async () => ({
        ok: true,
        patch: { targetId: "entry1", operations: [{ path: "sections.CEO", after: "张三" }] },
        quality: { decision: "auto_apply", passed: true, failures: [] }
      })
    },
    applyPatch: async (patch, context) => {
      applied.push(patch);
      const before = context.state.entries[0].sections.CEO;
      context.state.entries[0].sections.CEO = patch.operations[0].after;
      return {
        ok: true,
        changed: before !== patch.operations[0].after,
        bytesWritten: 12,
        effects: [{
          path: "sections.CEO",
          storagePath: "sections.CEO",
          op: "set",
          before,
          after: patch.operations[0].after,
          patchValue: patch.operations[0].after,
          changed: true
        }]
      };
    },
    id: (prefix) => `${prefix}_4`,
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.remediateFindings({
    allowMediumRiskAutoApply: true,
    state,
    findings: [{
      id: "finding1",
      status: "open",
      category: "company_field_gap",
      detail: { missingFields: ["CEO"] },
      targetType: "entry",
      targetId: "entry1",
      title: "测试公司"
    }]
  });

  assert.equal(applied.length, 1);
  assert.equal(result.executions.at(-1).stage, "applied");
  assert.equal(result.executions.at(-1).applyResult.bytesWritten, 12);
  assert.equal(result.executions.at(-1).effects[0].storagePath, "sections.CEO");
  assert.equal(audits[0].detail.applied[0].storagePath, "sections.CEO");
  assert.equal(audits[0].detail.applied[0].after, "张三");
  assert.equal(result.summary.autoApplied, 1);
  assert.equal(state.entries[0].sections.CEO, "张三");
});

test("buildRemediationContext limits sources to the target entry", () => {
  const context = buildRemediationContext({
    targetId: "entry1"
  }, {
    entries: [{ id: "entry1", sourceIds: ["src1"] }],
    sources: [
      { id: "src1", parsedText: "关联来源" },
      { id: "src2", parsedText: "无关来源" }
    ]
  }, "actor");

  assert.equal(context.actor, "actor");
  assert.equal(context.entry.id, "entry1");
  assert.deepEqual(context.sources.map((source) => source.id), ["src1"]);
});

test("remediation researches an isolated authoritative target and stops if it was deleted", async () => {
  const finding = { id: "f", status: "open", category: "company_field_gap", detail: { missingFields: ["CEO"] },
    targetType: "entry", targetId: "e", title: "公司" };
  const target = { entries: [{ id: "e", summary: "current", sourceIds: ["s"] }], sources: [{ id: "s", parsedText: "evidence" }] };
  let reads = 0;
  let research = 0;
  const service = createWikiLintRemediationService({
    readLintApplyTarget: async ({ finding: requested }) => {
      assert.equal(requested.targetId, "e"); reads++; return target;
    },
    researchService: { researchPlan: async (_plan, context) => {
      research++;
      assert.equal(context.entry.summary, "current");
      target.entries[0].summary = "later";
      target.sources[0].parsedText = "changed";
      assert.equal(context.entry.summary, "current");
      assert.equal(context.sources[0].parsedText, "evidence");
      return { ok: false, error: "no useful sources" };
    } }
  });
  await service.remediateFindings({ findings: [finding], state: { entries: [{ id: "e", summary: "stale scan" }] } });
  target.entries = [];
  const missing = await service.remediateFindings({ findings: [finding] });
  assert.equal(reads, 2);
  assert.equal(research, 1);
  assert.match(missing.executions.at(-1).error, /目标已不存在/);
});

test("a target with no linked sources cannot use unrelated library evidence", () => {
  const context = buildRemediationContext({ targetId: "e" }, { entries: [{ id: "e", sourceIds: [] }], sources: [{ id: "other" }] });
  assert.deepEqual(context.sources, []);
});

test("budgeted remediation preserves runtime capabilities and stops cancelled or cross-target plans", async () => {
  const finding = { id: "f", status: "open", category: "company_field_gap", detail: { missingFields: ["CEO"] },
    targetType: "entry", targetId: "e", title: "公司" };
  const state = { entries: [{ id: "e", sections: { CEO: "" } }] };
  const controller = new AbortController();
  const checkpoint = async () => ({ ok: true });
  const budget = { reserve: async () => ({ ok: true }) };
  const executionContext = { radarBusinessTaskId: "business", remediationTargetId: "e", modelCallBudget: budget,
    modelCallOutputTokenLimit: 128, checkpoint, checkpointData: {}, signal: controller.signal, executionLease: { jobId: "j", leaseId: "l" } };
  let researchCalls = 0;
  let generationCalls = 0;
  let cancelAfterResearch = false;
  const service = createWikiLintRemediationService({
    researchService: { researchPlan: async (_plan, context) => {
      researchCalls++;
      assert.equal(context.modelCallBudget, budget);
      assert.equal(context.checkpoint, checkpoint);
      assert.equal(context.signal, controller.signal);
      assert.equal(context.radarBusinessTaskId, "business");
      context.checkpointData = { research: "confirmed" };
      if (cancelAfterResearch) controller.abort();
      return { ok: true, bundle: { sources: [] } };
    } },
    patchGeneratorService: { generatePatch: async (_plan, _bundle, context) => {
      generationCalls++;
      assert.equal(context.checkpointData.research, "confirmed");
      assert.equal(context.modelCallOutputTokenLimit, 128);
      return { ok: false, error: "no supported patch" };
    } }
  });
  await service.remediateFindings({ findings: [finding], state, executionContext });
  assert.equal(generationCalls, 1);
  await assert.rejects(service.remediateFindings({ findings: [finding], state,
    executionContext: { ...executionContext, remediationTargetId: "other" } }), /单个计划/);
  await assert.rejects(service.remediateFindings({ findings: [finding, { ...finding, id: "other", targetId: "other" }], state, executionContext }), /单个计划/);
  assert.equal(researchCalls, 1);
  cancelAfterResearch = true;
  await assert.rejects(service.remediateFindings({ findings: [finding], state, executionContext }));
  assert.equal(researchCalls, 2);
  assert.equal(generationCalls, 1);
});
