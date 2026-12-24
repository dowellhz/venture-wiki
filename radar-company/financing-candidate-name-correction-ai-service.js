"use strict";

const { Result } = require("../shared/result.js");

function createFinancingCandidateNameCorrectionAiService({ structuredModelService } = {}) {
  async function correctCandidateName(candidate = {}, context = {}) {
    if (!structuredModelService?.generateJson) return Result.fail("融资候选名称纠错模型不可用");
    const material = buildNameCorrectionMaterial(candidate);
    if (!material) return Result.fail("融资候选名称纠错材料为空");
    const generation = await structuredModelService.generateJson({
      label: "融资候选公司名称纠错",
      operation: "financing_candidate_name_correction",
      checkpointVersion: "financing-name-correction-v1",
      usageType: "公司研究",
      timeoutMs: Number(context.timeoutMs || 30000),
      maxTokens: 1200,
      temperature: 0,
      auditMeta: {
        candidateId: candidate.id || "",
        companyName: candidate.companyName || ""
      },
      messages: buildNameCorrectionMessages(material)
    }, context);
    if (!generation?.ok) return generation || Result.fail("融资候选名称纠错失败");
    const decision = normalizeNameCorrectionDecision(generation.value, material);
    return generation.modelCallWarnings?.length ? { ...decision, modelCallWarnings: structuredClone(generation.modelCallWarnings) } : decision;
  }

  return { correctCandidateName };
}

function buildNameCorrectionMaterial(candidate = {}) {
  const values = {
    currentName: cleanText(candidate.companyName),
    sourceTitle: cleanText(candidate.sourceTitle),
    sourceText: cleanText(candidate.sourceText).slice(0, 5000),
    summary: cleanText(candidate.summary).slice(0, 1800),
    round: cleanText(candidate.round),
    amount: cleanText(candidate.amount),
    investors: cleanText(candidate.investors),
    sourceUrl: cleanText(candidate.sourceUrl)
  };
  return Object.values(values).some(Boolean) ? values : null;
}

function buildNameCorrectionMessages(material) {
  return [
    {
      role: "system",
      content: [
        "你负责核验融资雷达候选中的公司主体名称，不负责补写公司事实。",
        "判断 currentName 是准确公司名、被融资新闻谓语污染，还是证据不足。",
        "例如标题中的‘已经完成融资’里，‘已经’通常是谓语的一部分，不应进入公司名；但只有材料能明确支持时才能纠正。",
        "禁止依据常识猜测公司名，禁止把产品、投资机构、人物或新闻标题当作公司名。",
        "输出 JSON：{\"decision\":\"correct|unchanged|uncertain\",\"canonicalName\":\"\",\"confidence\":0,\"reason\":\"\",\"evidence\":[{\"field\":\"sourceTitle|sourceText|summary\",\"quote\":\"材料中的原文短句\"}]}。",
        "correct 仅用于高置信度改名；unchanged 表示 currentName 已正确；uncertain 表示不能可靠判断。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify(material)
    }
  ];
}

function normalizeNameCorrectionDecision(value = {}, material = {}) {
  const decision = cleanText(value.decision).toLowerCase();
  if (!["correct", "unchanged", "uncertain"].includes(decision)) {
    return Result.fail("名称纠错模型返回了无效 decision");
  }
  const canonicalName = cleanCompanyName(value.canonicalName);
  const confidence = normalizeConfidence(value.confidence);
  const evidence = normalizeEvidence(value.evidence, material);
  if (decision === "correct") {
    if (!canonicalName || canonicalName === cleanText(material.currentName)) {
      return Result.fail("名称纠错模型未返回不同的规范公司名");
    }
    if (confidence < 0.9) return Result.fail("名称纠错置信度不足");
    if (!evidence.length) return Result.fail("名称纠错缺少可核验原文证据");
  }
  return Result.ok({
    decision,
    canonicalName: decision === "correct" ? canonicalName : cleanText(material.currentName),
    confidence,
    reason: cleanText(value.reason),
    evidence
  });
}

function normalizeEvidence(value, material) {
  const rows = Array.isArray(value) ? value : [];
  const allowedFields = new Set(["sourceTitle", "sourceText", "summary"]);
  return rows.map((item) => ({
    field: cleanText(item?.field),
    quote: cleanText(item?.quote)
  })).filter((item) => (
    allowedFields.has(item.field)
      && item.quote.length >= 4
      && cleanText(material[item.field]).includes(item.quote)
  )).slice(0, 4);
}

function normalizeConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

function cleanCompanyName(value) {
  return cleanText(value).replace(/^[“”"'‘’]+|[“”"'‘’]+$/g, "").slice(0, 80);
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  buildNameCorrectionMaterial,
  buildNameCorrectionMessages,
  createFinancingCandidateNameCorrectionAiService,
  normalizeNameCorrectionDecision
};
