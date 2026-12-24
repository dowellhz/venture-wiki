const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createWikiLintPatchGeneratorService,
  evaluatePatchQuality,
  filterPatchByQuality,
  rawOperationCount
} = require("../quality/wiki-lint-patch-generator-service.js");
test("patch quality rejects unsupported and placeholder remediation", () => {
  const quality = evaluatePatchQuality({
    confidence: 0.95,
    operations: [{
      op: "replace",
      path: "sections.CEO",
      before: "张三",
      after: "待补充",
      sourceRefs: ["missing"]
    }]
  }, {
    targetFields: ["sections.CEO"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "medium"
  }, {
    sources: [{ sourceId: "src1", url: "https://example.com" }]
  });

  assert.equal(quality.decision, "reject");
  assert.equal(quality.passed, false);
  assert.equal(quality.failures.includes("placeholder:sections.CEO"), true);
  assert.equal(quality.failures.includes("unknown-source-ref:sections.CEO"), true);
});

test("patch quality auto-applies only when policy allows quality gate", () => {
  const patch = {
    confidence: 0.88,
    operations: [{
      op: "replace",
      path: "sections.CEO",
      before: "",
      after: "张三担任CEO，曾任某公司研发负责人。",
      sourceRefs: ["src1"]
    }]
  };
  const researchBundle = { sources: [{ sourceId: "src1", url: "https://example.com", text: "张三担任CEO，曾任某公司研发负责人。" }] };

  assert.equal(evaluatePatchQuality(patch, {
    targetFields: ["sections.CEO"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "medium"
  }, researchBundle, { sections: { CEO: "" } }).decision, "auto_apply");

  assert.equal(evaluatePatchQuality(patch, {
    targetFields: ["sections.CEO"],
    autoApplyPolicy: "review_first",
    riskLevel: "medium"
  }, researchBundle, { sections: { CEO: "" } }).decision, "review_required");
});

test("patch quality accepts improved operations without rejecting the whole patch", () => {
  const patch = {
    confidence: 0.92,
    operations: [{
      op: "replace",
      path: "summary",
      before: "云翔科技是一家低空安防智能一体化解决方案提供商，核心产品包括固定式无人机防御系统、便携式无人机防御系统、北斗授时安全隔离防护装置及低空管控指挥平台。",
      after: "云翔科技是一家低空安防智能一体化解决方案提供商。",
      sourceRefs: ["https://example.com/news"]
    }, {
      op: "set",
      path: "sections.产品与服务",
      before: "",
      after: "云翔科技的核心硬件产品覆盖固定式无人机防御系统、便携式无人机防御系统、北斗授时安全隔离防护装置及低空管控指挥平台。",
      sourceRefs: ["https://www.example.com/news?utm=1"]
    }]
  };
  const plan = {
    category: "thin_company_intro",
    targetFields: ["summary", "sections.产品与服务"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "medium"
  };
  const researchBundle = {
    sources: [{
      url: "https://example.com/news",
      text: "云翔科技的核心硬件产品覆盖固定式无人机防御系统、便携式无人机防御系统、北斗授时安全隔离防护装置及低空管控指挥平台。"
    }]
  };
  const quality = evaluatePatchQuality(patch, plan, researchBundle, {
    summary: patch.operations[0].before,
    sections: { 产品与服务: "" }
  });
  const filtered = filterPatchByQuality(patch, quality);

  assert.equal(quality.decision, "auto_apply");
  assert.deepEqual(quality.acceptedOperationPaths, ["sections.产品与服务"]);
  assert.deepEqual(filtered.operations.map((operation) => operation.path), ["sections.产品与服务"]);
});

test("patch quality keeps non-core improvements in review instead of auto apply", () => {
  const patch = {
    confidence: 0.92,
    operations: [{
      op: "set",
      path: "sections.行业地位",
      before: "",
      after: "测试公司在细分领域具备行业领先地位。",
      sourceRefs: ["src1"]
    }]
  };
  const quality = evaluatePatchQuality(patch, {
    category: "company_field_gap",
    targetFields: ["sections.行业地位"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "medium"
  }, {
    sources: [{ sourceId: "src1", text: "测试公司在细分领域具备行业领先地位。" }]
  }, {
    sections: { 行业地位: "" }
  });

  assert.equal(quality.decision, "review_required");
  assert.deepEqual(quality.acceptedOperationPaths, ["sections.行业地位"]);
  assert.equal(quality.comparison.operationQuality[0].decision, "review_required");
});

test("patch quality auto-applies sourced scalar empty date fields", () => {
  const patch = {
    confidence: 0.95,
    operations: [{
      op: "set",
      path: "sections.成立时间",
      before: "",
      after: "2026年6月",
      sourceRefs: ["src1"]
    }]
  };
  const quality = evaluatePatchQuality(patch, {
    category: "company_field_gap",
    targetFields: ["sections.成立时间"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "medium"
  }, {
    sources: [{ sourceId: "src1", text: "广东宇闻科技有限公司注册设立于 2026 年 6 月。" }]
  }, {
    sections: { 成立时间: "" }
  });

  assert.equal(quality.decision, "auto_apply");
  assert.deepEqual(quality.acceptedOperationPaths, ["sections.成立时间"]);
  assert.equal(quality.comparison.operationQuality[0].decision, "auto_apply");
  assert.equal(quality.comparison.operationQuality[0].generatedScore >= 0.7, true);
});

test("patch quality auto-applies sourced scalar empty location fields", () => {
  const patch = {
    confidence: 0.95,
    operations: [{
      op: "set",
      path: "sections.总部/所在地",
      before: "",
      after: "广东省珠海市香洲区前山岱山路278号之二",
      sourceRefs: ["src1"]
    }]
  };
  const quality = evaluatePatchQuality(patch, {
    category: "company_field_gap",
    targetFields: ["sections.总部/所在地"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "medium"
  }, {
    sources: [{ sourceId: "src1", text: "住所为广东省珠海市香洲区前山岱山路278号之二。" }]
  }, {
    sections: { "总部/所在地": "" }
  });

  assert.equal(quality.decision, "auto_apply");
  assert.deepEqual(quality.acceptedOperationPaths, ["sections.总部/所在地"]);
  assert.equal(quality.comparison.operationQuality[0].decision, "auto_apply");
});

test("patch quality auto-applies core field improvements when score delta reaches 0.1", () => {
  const patch = {
    confidence: 0.92,
    operations: [{
      op: "replace",
      path: "sections.CEO",
      before: "唐沐",
      after: "唐沐，影智科技创始人兼CEO，曾任职于腾讯和小米，参与过QQ表情、QQ空间、小爱音箱、小米路由器等产品的研发。",
      sourceRefs: ["src1"]
    }]
  };
  const quality = evaluatePatchQuality(patch, {
    category: "thin_ceo_profile",
    targetFields: ["sections.CEO"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "medium"
  }, {
    sources: [{
      sourceId: "src1",
      text: "唐沐，影智科技创始人兼CEO，曾任职于腾讯和小米，参与过QQ表情、QQ空间、小爱音箱、小米路由器等产品的研发。"
    }]
  }, {
    sections: { CEO: "唐沐" }
  });

  assert.equal(quality.decision, "auto_apply");
  assert.equal(quality.comparison.operationQuality[0].decision, "auto_apply");
  assert.equal(Number(quality.comparison.operationQuality[0].delta.toFixed(2)), 0.1);
});

test("patch quality scores placeholder originals as empty content", () => {
  const patch = {
    confidence: 0.9,
    operations: [{
      op: "replace",
      path: "sections.创始团队",
      before: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      after: "陈明为宇闻科技创始人，王博韬为管理团队成员。",
      sourceRefs: ["src1"]
    }]
  };
  const quality = evaluatePatchQuality(patch, {
    category: "company_field_gap",
    targetFields: ["sections.创始团队"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "medium"
  }, {
    sources: [{ sourceId: "src1", text: "宇闻科技创始人为陈明，王博韬为其管理团队成员。" }]
  }, {
    sections: { 创始团队: "当前来源未找到相关可确认信息，需补充材料或人工核验。" }
  });

  assert.equal(quality.decision, "auto_apply");
  assert.equal(quality.failures.includes("not-improved"), false);
  assert.equal(quality.comparison.operationQuality[0].originalScore, 0);
  assert.equal(quality.comparison.operationQuality[0].generatedScore >= 0.9, true);
});

test("patch quality rejects low confidence or no-change patches", () => {
  const researchBundle = { sources: [{ sourceId: "src1" }] };

  assert.equal(evaluatePatchQuality({
    confidence: 0.5,
    operations: [{ op: "replace", path: "summary", before: "A", after: "B", sourceRefs: ["src1"] }]
  }, {
    targetFields: ["summary"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "low"
  }, researchBundle).decision, "reject");

  const noChangeQuality = evaluatePatchQuality({
    confidence: 0.95,
    operations: [{ op: "replace", path: "summary", before: "A", after: " A ", sourceRefs: ["src1"] }]
  }, {
    targetFields: ["summary"],
    autoApplyPolicy: "quality_gate",
    riskLevel: "low"
  }, researchBundle);
  assert.equal(noChangeQuality.failures.includes("no-change:summary"), true);
});

test("patch generator audits rejected raw model output", async () => {
  const audits = [];
  const service = createWikiLintPatchGeneratorService({
    getModelConfig: () => ({ provider: "mock", model: "mock", apiKey: "key", baseUrl: "https://model.test" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ fieldCandidate: { status: "no_patch", reason: "证据不足" } }) } }],
        usage: {}
      })
    }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
  });

  const result = await service.generatePatch({
    findingId: "finding1",
    strategy: "web_research",
    targetFields: ["sections.CEO"]
  }, {
    sources: [{ sourceId: "src1", text: "CEO 张三" }]
  }, {
    entry: { sections: { CEO: "" } }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "empty-patch");
  assert.equal(rawOperationCount({ fieldCandidate: { status: "candidate", after: "CEO 张三" } }), 1);
  assert.equal(audits.some((item) => item.type === "wiki.lint.patch.rejected" && item.detail.rawOperationCount === 0), true);
});
