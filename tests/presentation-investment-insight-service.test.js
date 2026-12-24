"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildInvestmentInsightExtractionPrompt,
  createPresentationInvestmentInsightService,
  normalizeInvestmentInsightDossier
} = require("../report/pptx/presentation-investment-insight-service.js");

function sourceDocument() {
  return {
    title: "医疗行业周报",
    sourceText: [
      "章节：摘要",
      "本周唯一融资事件聚焦生物制药上游耗材。",
      "章节：行业分析",
      "国产替代和供应链安全推动一次性解决方案获得关注。[S1]",
      "章节：投资启示",
      "产品稳定性、客户验证和团队背景将决定项目能否建立壁垒。[S2]",
      "章节：风险与待核验信息",
      "融资金额仅披露为数千万元，精确金额仍待核验。[S3]"
    ].join("\n"),
    references: {
      citationCodes: ["[S1]", "[S2]", "[S3]"],
      sourceIds: ["source-1"]
    }
  };
}

function rawDossier() {
  return {
    centralThesis: {
      kind: "inference",
      claim: "资本关注正在向生物制药上游耗材延伸",
      investorMeaning: "供应链能力可能成为新的价值沉淀位置",
      evidenceSnippets: ["国产替代和供应链安全推动一次性解决方案获得关注。[S1]"],
      evidenceRefs: ["[S1]"]
    },
    drivers: [{
      kind: "context",
      claim: "国产替代和供应链安全构成主要驱动",
      investorMeaning: "项目需要证明本地交付与质量能力",
      evidenceSnippets: ["国产替代和供应链安全推动一次性解决方案获得关注。[S1]"],
      evidenceRefs: ["[S1]", "unknown"]
    }],
    implications: [{
      kind: "inference",
      claim: "客户验证应成为投资判断的前置条件",
      investorMeaning: "没有药企验证就不能把赛道逻辑等同于公司壁垒",
      evidenceSnippets: ["产品稳定性、客户验证和团队背景将决定项目能否建立壁垒。[S2]"],
      evidenceRefs: ["[S2]"]
    }],
    counterSignals: [{
      kind: "fact",
      claim: "融资金额仅披露为数千万元",
      investorMeaning: "交易规模不能用于精确横向比较",
      evidenceSnippets: ["融资金额仅披露为数千万元，精确金额仍待核验。[S3]"],
      evidenceRefs: ["[S3]"]
    }],
    verificationQuestions: [{
      kind: "question",
      claim: "客户验证是否已经完成",
      investorMeaning: "这将决定产品壁垒是否成立",
      evidenceSnippets: ["产品稳定性、客户验证和团队背景将决定项目能否建立壁垒。[S2]"],
      evidenceRefs: ["[S2]"]
    }, {
      kind: "question",
      claim: "虚构的225个客户是否存在",
      investorMeaning: "输入材料没有这项数据",
      evidenceSnippets: ["材料里不存在的证据"]
    }]
  };
}

test("investment insight dossier keeps evidence-bound investor concepts", () => {
  const dossier = normalizeInvestmentInsightDossier(rawDossier(), sourceDocument());

  assert.equal(dossier.insightCount, 5);
  assert.deepEqual(dossier.bucketCoverage, [
    "centralThesis",
    "drivers",
    "implications",
    "counterSignals",
    "verificationQuestions"
  ]);
  assert.deepEqual(dossier.drivers[0].evidenceRefs, ["[S1]"]);
  assert.equal(dossier.verificationQuestions.length, 1);
  assert.doesNotMatch(JSON.stringify(dossier), /225/);
});

test("investment insight extraction prompt separates facts, inference and verification", () => {
  const prompt = buildInvestmentInsightExtractionPrompt(sourceDocument());

  assert.match(prompt, /核心论点、Why now、因果机制、价值链位置/);
  assert.match(prompt, /verificationQuestions/);
  assert.match(prompt, /不得把推断升级为事实/);
  assert.match(prompt, /逐字复制/);
});

test("investment insight service returns normalized dossier and audit metadata", async () => {
  const requests = [];
  const events = [];
  const service = createPresentationInvestmentInsightService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        requests.push(request);
        return { ok: true, model: "mock", value: rawDossier() };
      }
    },
    appendAuditEvent: async (type, payload) => events.push({ type, payload })
  });

  const result = await service.extract({
    entry: { id: "weekly-1", title: "医疗行业周报" },
    sourceDocument: sourceDocument()
  });

  assert.equal(result.ok, true);
  assert.equal(result.dossier.insightCount, 5);
  assert.equal(requests[0].operation, "entry_presentation_investment_insight_extraction");
  assert.ok(events.some((event) => event.type === "entry.presentation.insight_extraction_completed"));
});
