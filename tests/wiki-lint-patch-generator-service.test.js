const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildPatchMessages,
  normalizePatch,
  normalizeFieldCandidate,
  normalizeRetrievedMaterialsForPrompt,
  normalizePatchPath
} = require("../quality/wiki-lint-patch-generator-service.js");

test("wiki lint patch prompt constrains AI remediation to planned fields and sourced content", () => {
  const messages = buildPatchMessages({
    findingId: "finding1",
    category: "thin_ceo_profile",
    targetId: "entry1",
    title: "测试公司",
    targetField: "sections.CEO",
    targetFields: ["sections.CEO"],
    riskLevel: "medium",
    autoApplyPolicy: "review_first"
  }, {
    sources: [{ sourceId: "src1", title: "官网", url: "https://example.com", text: "CEO 张三。" }]
  }, {
    id: "entry1",
    title: "测试公司",
    sections: { CEO: "张三" }
  });

  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /一次只修一个字段/);
  assert.match(messages[0].content, /fieldCandidate/);
  assert.match(messages[0].content, /append 只写新增片段/);
  assert.match(messages[0].content, /fieldCandidate\.confidence/);
  assert.match(messages[0].content, /工商身份、股东、高管/);
  assert.match(messages[0].content, /qualitySelfCheck/);
  assert.match(messages[1].content, /sections\.CEO/);
  assert.match(messages[1].content, /fieldRequirement/);
  assert.match(messages[1].content, /retrievedMaterials/);
  assert.doesNotMatch(messages[1].content, /minScoreDelta/);
});

test("patch prompt includes one target field requirement and current field value", () => {
  const messages = buildPatchMessages({
    findingId: "finding1",
    category: "thin_ceo_profile",
    targetId: "entry1",
    title: "测试公司",
    targetField: "sections.创始团队",
    targetFields: ["sections.创始团队"]
  }, {
    sources: [{ sourceId: "src1", title: "官网", text: "创始人张三。" }]
  }, {
    id: "entry1",
    title: "测试公司",
    sections: { 创始团队: "核心团队来自腾讯。" }
  });
  const body = JSON.parse(messages[1].content);

  assert.equal(body.plan.targetField, "sections.创始团队");
  assert.equal(body.currentField.value, "核心团队来自腾讯。");
  assert.match(body.fieldRequirement.evidenceRequirement, /创始人|联合创始人|核心团队/);
  assert.equal(body.retrievedMaterials[0].sourceRef, "src1");
});

test("normalizePatch keeps only valid operations inside target fields", () => {
  const patch = normalizePatch({
    patch: {
      summary: "补全 CEO 信息",
      confidence: 0.91,
      operations: [
        {
          op: "replace",
          path: "sections.CEO",
          before: "张三",
          after: "张三，曾任某公司研发负责人。",
          sourceRefs: ["src1"],
          rationale: "来源支持"
        },
        {
          op: "replace",
          path: "sections.融资历史",
          before: "",
          after: "计划外字段",
          sourceRefs: ["src1"]
        },
        {
          op: "delete",
          path: "sections.CEO",
          after: "非法操作"
        }
      ]
    }
  }, {
    findingId: "finding1",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    targetFields: ["sections.CEO"]
  });

  assert.equal(patch.operations.length, 1);
  assert.deepEqual(patch.operations[0], {
    op: "replace",
    path: "sections.CEO",
    before: "张三",
    after: "张三，曾任某公司研发负责人。",
    sourceRefs: ["src1"],
    rationale: "来源支持"
  });
  assert.equal(patch.confidence, 0.91);
});

test("normalizePatch accepts JSON pointer style section paths", () => {
  const patch = normalizePatch({
    patch: {
      confidence: 0.9,
      operations: [{
        op: "set",
        path: "/sections/创始团队",
        after: "熊坤带队创立。",
        sourceRefs: ["https://example.com"]
      }]
    }
  }, {
    targetFields: ["sections.创始团队"]
  });

  assert.equal(normalizePatchPath("/sections/创始团队"), "sections.创始团队");
  assert.equal(patch.operations[0].path, "sections.创始团队");
});

test("normalizePatch accepts fieldCandidate output and converts it to a single operation", () => {
  const candidate = normalizeFieldCandidate({
    fieldCandidate: {
      status: "candidate",
      field: "sections.创始团队",
      operation: "append",
      confidence: 0.91,
      after: "创始人张三，曾任腾讯产品负责人。",
      claims: [{ text: "张三为创始人", sourceRef: "src1", quote: "创始人张三" }],
      sourceRefs: ["src1"],
      reason: "来源直接披露创始人"
    }
  }, {
    targetField: "sections.创始团队"
  });
  const patch = normalizePatch({
    fieldCandidate: candidate
  }, {
    findingId: "finding1",
    targetId: "entry1",
    targetField: "sections.创始团队",
    targetFields: ["sections.创始团队"]
  });

  assert.equal(candidate.status, "candidate");
  assert.equal(patch.confidence, 0.91);
  assert.equal(patch.operations.length, 1);
  assert.deepEqual(patch.operations[0], {
    op: "append",
    path: "sections.创始团队",
    before: "",
    after: "创始人张三，曾任腾讯产品负责人。",
    sourceRefs: ["src1"],
    rationale: "来源直接披露创始人"
  });
});

test("normalize field candidate derives source refs from claims when top-level refs are missing", () => {
  const patch = normalizePatch({
    fieldCandidate: {
      status: "candidate",
      field: "sections.CEO",
      operation: "set",
      after: "李四担任公司 CEO。",
      claims: [{ text: "李四为 CEO", sourceRef: "src1", quote: "李四担任公司 CEO" }],
      reason: "来源直接披露 CEO"
    }
  }, {
    targetField: "sections.CEO",
    targetFields: ["sections.CEO"]
  });

  assert.deepEqual(patch.operations[0].sourceRefs, ["src1"]);
});

test("normalize retrieved materials uses source refs and snippets for prompt input", () => {
  const materials = normalizeRetrievedMaterialsForPrompt({
    category: "thin_ceo_profile",
    sources: [{ sourceId: "", url: "https://example.com/a", title: "官网", text: "A".repeat(1300), query: "测试公司 创始人" }]
  });

  assert.equal(materials.length, 1);
  assert.equal(materials[0].sourceRef, "https://example.com/a");
  assert.equal(materials[0].snippet.length, 1200);
  assert.equal(materials[0].fieldRelevance, "测试公司 创始人");
});

test("patch generation binds pre-request content and evidence despite mutations while the model runs", async () => {
  const { createWikiLintPatchGeneratorService } = require("../quality/wiki-lint-patch-generator-service.js");
  const { createPatchInputBinding } = require("../quality/wiki-lint-patch-input-binding.js");
  const { applyLintPatchToState } = require("../quality/wiki-lint-patch-applier.js");
  const entry = { id: "e", sections: { 成立时间: "" } };
  const plan = { targetId: "e", targetType: "entry", targetField: "sections.成立时间",
    targetFields: ["sections.成立时间"], category: "company_field_gap", autoApplyPolicy: "quality_gate", riskLevel: "medium" };
  const bundle = { sources: [{ sourceId: "src1", text: "公司注册设立于 2026 年 6 月。" }] };
  const expectedBinding = createPatchInputBinding(entry, bundle);
  const service = createWikiLintPatchGeneratorService({ getModelConfig: () => ({ apiKey: "test", model: "test" }),
    fetchImpl: async (_url, request) => {
      assert.match(JSON.parse(request.body).messages[1].content, /公司注册设立/);
      entry.sections.成立时间 = "2020年";
      bundle.sources[0].text = "不再包含原证据";
      plan.targetId = "another";
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ patch: {
        inputBinding: { version: 999, entryFingerprint: "model-forgery" }, confidence: 0.95,
        operations: [{ op: "set", path: "sections.成立时间", after: "2026年6月", sourceRefs: ["src1"] }]
      } }) } }] }) };
    } });
  const result = await service.generatePatch(plan, bundle, { entry });
  assert.equal(result.ok, true);
  assert.equal(result.patch.targetId, "e");
  assert.deepEqual(result.patch.inputBinding, expectedBinding);
  assert.equal(applyLintPatchToState({ entries: [entry] }, result.patch).code, "LINT_REPAIR_GENERATION_CONFLICT");
  assert.equal(entry.sections.成立时间, "2020年");
});

test("patch generation refuses existing-source evidence without its captured source record", async () => {
  const { createWikiLintPatchGeneratorService } = require("../quality/wiki-lint-patch-generator-service.js");
  const service = createWikiLintPatchGeneratorService({ getModelConfig: () => ({ apiKey: "test" }),
    fetchImpl: async () => assert.fail("missing source identity must not spend a model call") });
  const result = await service.generatePatch({}, { sources: [{ kind: "existing_source", sourceId: "missing", text: "quote" }] },
    { entry: { id: "e", sourceIds: ["missing"] }, sources: [] });
  assert.equal(result.code, "LINT_SOURCE_VERSION_REQUIRED");
});

test("budgeted patch generation restores a confirmed result and invalidates only changed inputs or model", async () => {
  const { createWikiLintPatchGeneratorService } = require("../quality/wiki-lint-patch-generator-service.js");
  let persisted = {};
  let requests = 0;
  let reservations = 0;
  let settlements = 0;
  let acknowledgment = { ok: true };
  let config = { apiKey: "key", model: "model", provider: "deepseek" };
  const plan = { targetId: "e", targetType: "entry", targetField: "sections.成立时间", targetFields: ["sections.成立时间"],
    category: "company_field_gap", autoApplyPolicy: "quality_gate", riskLevel: "medium" };
  const entry = { id: "e", sections: { 成立时间: "" }, sourceIds: ["s"] };
  const source = { id: "s", parsedText: "公司注册设立于 2026 年 6 月。" };
  const bundle = { sources: [{ kind: "existing_source", sourceId: "s", text: source.parsedText }] };
  const context = () => ({ entry, sources: [source], radarBusinessTaskId: "business", modelCallOutputTokenLimit: 128,
    checkpointData: structuredClone(persisted), checkpoint: async update => {
      if (acknowledgment?.ok) persisted = structuredClone({ ...persisted, ...update });
      return acknowledgment;
    }, modelCallBudget: { reserve: async () => { reservations++; return { ok: true, reservationId: "r" }; },
      settle: async () => { settlements++; return { ok: true }; } } });
  const service = () => createWikiLintPatchGeneratorService({ getModelConfig: () => config, fetchImpl: async () => {
    requests++;
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ patch: { confidence: 0.95,
      operations: [{ op: "set", path: "sections.成立时间", after: "2026年6月", sourceRefs: ["s"] }] } }) } }] }) };
  } });
  const first = await service().generatePatch(plan, bundle, context());
  assert.equal(first.ok, true);
  config = { ...config, apiKey: "rotated" };
  assert.deepEqual(await service().generatePatch(plan, bundle, context()), first);
  assert.equal(requests, 1);
  source.parsedText += "完整证据版本变化，研究片段保持原样。";
  await service().generatePatch(plan, bundle, context());
  assert.equal(requests, 2);
  config = { ...config, model: "new-model" };
  const valid = await service().generatePatch(plan, bundle, context());
  assert.equal(requests, 3);
  const confirmed = structuredClone(persisted);
  for (const ack of [undefined, { ok: false, error: "checkpoint failed" }]) {
    acknowledgment = ack;
    await assert.rejects(service().generatePatch({ ...plan, title: "changed prompt" }, bundle, context()), /checkpoint/);
    assert.deepEqual(persisted, confirmed);
  }
  assert.equal(requests, 5, "a failed checkpoint cannot replay the successful request inside the model retry loop");
  acknowledgment = { ok: true };
  assert.deepEqual(await service().generatePatch(plan, bundle, context()), valid);
  assert.equal(requests, 5);
  assert.equal(reservations, requests);
  assert.equal(settlements, requests);
  await assert.rejects(service().generatePatch(plan, bundle, { ...context(), checkpoint: undefined }), /checkpoint/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(service().generatePatch(plan, bundle, { ...context(), signal: controller.signal }));
  assert.equal(requests, 5);
});

test("a rejected field candidate is checkpointed so unchanged evidence does not trigger another model call", async () => {
  const { createWikiLintPatchGeneratorService } = require("../quality/wiki-lint-patch-generator-service.js");
  let calls = 0;
  const context = { entry: { id: "e", sections: {} }, radarBusinessTaskId: "business", modelCallOutputTokenLimit: 128,
    checkpointData: {}, checkpoint: async () => ({ ok: true }),
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) } };
  const service = createWikiLintPatchGeneratorService({ getModelConfig: () => ({ apiKey: "test", model: "m" }),
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ choices: [{ message: {
      content: JSON.stringify({ fieldCandidate: { status: "no_patch", reason: "证据不足" } })
    } }] }) }; } });
  const first = await service.generatePatch({ targetId: "e", targetFields: ["sections.CEO"] }, {}, context);
  assert.equal(first.ok, false);
  assert.deepEqual(await service.generatePatch({ targetId: "e", targetFields: ["sections.CEO"] }, {}, context), first);
  assert.equal(calls, 1);
});
