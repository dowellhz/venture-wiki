const { createPatchInputBinding } = require("../quality/wiki-lint-patch-input-binding.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintRemediationTargetApplyService } = require("../quality/wiki-lint-remediation-target-apply-service.js");

test("wiki lint remediation target apply writes targeted entry and mirrors lint state", async () => {
  const targetState = {
    entries: [{
      id: "entry1", entryRevision: 4,
      type: "公司",
      title: "测试公司",
      sections: {},
      companyIntroData: { basicInfo: { 公司名称: "测试公司" } }
    }]
  };
  const lintState = {
    entries: [{
      id: "entry1", entryRevision: 4,
      type: "公司",
      title: "测试公司",
      sections: {},
      companyIntroData: { basicInfo: { 公司名称: "测试公司" } }
    }]
  };
  const writes = [];
  const applyPatch = createWikiLintRemediationTargetApplyService({
    readLintApplyTarget: async () => targetState,
    writeLintApplyTarget: async (payload) => { writes.push(payload); return { ok: true, entryRevision: 5 }; },
    now: () => "2026-07-06T00:00:00.000Z"
  });

  const result = await applyPatch({
    inputBinding: createPatchInputBinding(targetState.entries[0]),
    targetId: "entry1",
    targetType: "entry",
    operations: [{ op: "set", path: "sections.总部/所在地", after: "上海市" }]
  }, {
    state: lintState,
    plan: { findingId: "finding1", targetType: "entry", targetId: "entry1", category: "company_field_gap" },
    actor: "test"
  });

  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  assert.equal(targetState.entries[0].companyIntroData.basicInfo.总部地址, undefined);
  assert.equal(writes[0].state.entries[0].companyIntroData.basicInfo.总部地址, "上海市");
  assert.equal(writes[0].expectedRevision, 4);
  assert.equal(lintState.entries[0].entryRevision, 5);
  assert.equal(lintState.entries[0].companyIntroData.basicInfo.总部地址, "上海市");
  assert.equal(Object.hasOwn(targetState.entries[0].sections, "总部/所在地"), false);
  assert.equal(writes[0].finding.id, "finding1");
});

test("target repair does not mirror failed or unacknowledged writes and requires an authoritative version", async () => {
  for (const saved of [undefined, { ok: false, code: "LINT_REPAIR_INPUT_CONFLICT", error: "changed" }]) {
    const observed = { entries: [{ id: "e", entryRevision: 2, summary: "original" }] };
    const state = structuredClone(observed);
    const apply = createWikiLintRemediationTargetApplyService({ readLintApplyTarget: async () => observed, writeLintApplyTarget: async () => saved });
    const result = await apply({ inputBinding: createPatchInputBinding(observed.entries[0]), targetId: "e", targetType: "entry", operations: [{ op: "set", path: "summary", after: "new" }] }, { state });
    assert.equal(result.ok, false);
    assert.equal(state.entries[0].summary, "original");
    assert.equal(observed.entries[0].summary, "original");
  }
  const apply = createWikiLintRemediationTargetApplyService({ readLintApplyTarget: async () => ({ entries: [{ id: "e" }] }), writeLintApplyTarget: async () => assert.fail("must not write without version") });
  assert.equal((await apply({ targetId: "e", targetType: "entry", operations: [] })).code, "LINT_REPAIR_VERSION_REQUIRED");
});

test("automatic repair rejects generation conflicts and legacy patches before persistence", async () => {
  const current = { id: "e", entryRevision: 9, summary: "current" };
  const apply = createWikiLintRemediationTargetApplyService({
    readLintApplyTarget: async () => ({ entries: [current] }),
    writeLintApplyTarget: async () => assert.fail("stale generation must not reach persistence")
  });
  for (const [binding, code] of [[undefined, "LINT_REPAIR_BINDING_REQUIRED"],
    [createPatchInputBinding({ ...current, summary: "old" }), "LINT_REPAIR_GENERATION_CONFLICT"]]) {
    const result = await apply({ targetId: "e", targetType: "entry", inputBinding: binding,
      operations: [{ op: "set", path: "summary", after: "stale model output" }] });
    assert.equal(result.code, code);
    assert.equal(current.summary, "current");
  }
});
