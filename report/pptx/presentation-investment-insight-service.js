"use strict";

const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const {
  comparablePresentationText,
  extractPresentationNumericTokens
} = require("./presentation-grounding-tokens.js");

const INSIGHT_BUCKET_LIMITS = Object.freeze({
  drivers: 4,
  mechanisms: 4,
  valueChain: 4,
  comparisons: 4,
  implications: 6,
  counterSignals: 4,
  verificationQuestions: 6,
  representativeDeals: 4
});
const ALLOWED_INSIGHT_KINDS = new Set(["fact", "inference", "context", "question"]);

function createPresentationInvestmentInsightService({
  structuredJsonModelService = null,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function extract({ entry = {}, sourceDocument = {} } = {}, context = {}) {
    if (!structuredJsonModelService?.generateJson) {
      return Result.fail("PPT 投资信息抽取模型未配置");
    }
    const sourceText = String(sourceDocument.sourceText || "").trim();
    if (!sourceText) return Result.fail("PPT 投资信息抽取输入为空");
    await audit.record("entry.presentation.insight_extraction_started", {
      actor: "PPT 投资信息抽取",
      entryId: entry.id || "",
      title: entry.title || "",
      sourceChars: sourceText.length
    }).catch(() => {});
    const generated = await structuredJsonModelService.generateJson({
      label: "VC 投资信息结构化抽取",
      operation: "entry_presentation_investment_insight_extraction",
      checkpointVersion: "entry-presentation-investment-insight-v1",
      prompt: buildInvestmentInsightExtractionPrompt(sourceDocument),
      timeoutMs: 120_000,
      maxTokens: 6_000,
      maxAttempts: 2,
      temperature: 0,
      usageType: "PPT 生成",
      auditMeta: {
        entryId: entry.id || "",
        title: String(entry.title || "").slice(0, 240),
        sourceChars: sourceText.length
      }
    }, context);
    if (!generated.ok) {
      await recordFailure(audit, entry, generated.error || "模型调用失败");
      return Result.fail(generated.error || "PPT 投资信息抽取失败");
    }
    const dossier = normalizeInvestmentInsightDossier(generated.value, sourceDocument);
    if (dossier.insightCount < 3) {
      await recordFailure(audit, entry, "有效投资信息不足");
      return Result.fail("PPT 投资信息抽取有效内容不足");
    }
    await audit.record("entry.presentation.insight_extraction_completed", {
      actor: "PPT 投资信息抽取",
      entryId: entry.id || "",
      insightCount: dossier.insightCount,
      bucketCoverage: dossier.bucketCoverage,
      model: generated.model || ""
    }).catch(() => {});
    return Result.ok({
      dossier,
      model: generated.model || "",
      usage: generated.usage || {}
    });
  }

  return { extract };
}

function buildInvestmentInsightExtractionPrompt(sourceDocument = {}) {
  const itemShape = {
    kind: "fact|inference|context|question",
    claim: "面向投资人的判断或问题",
    investorMeaning: "为什么会改变投资判断",
    evidenceSnippets: ["从输入材料逐字复制的证据"],
    evidenceRefs: ["输入已有的 [S1]、[R1] 或 sourceId"]
  };
  return [
    "你是 VC 周报的投资信息抽取编辑。只输出 JSON，不输出 Markdown、演示页或解释。",
    "任务是把输入报告整理成可追踪的投资信息档案，不是摘要全文，也不是生成新事实。",
    "区分四类信息：fact 是报告明示事实；inference 是报告基于事实给出的推断；context 是有来源的行业背景；question 是报告明确提出的待核验或证伪问题。",
    "每项 claim 和 investorMeaning 必须由本项 evidenceSnippets 支持；evidenceSnippets 必须从输入材料逐字复制，不得改写。",
    "允许整理报告已有的推断，但不得把推断升级为事实，不得新增市场规模、收入、估值、客户、轮次、金额或投资方。",
    "优先提取会改变投资判断的信息：核心论点、Why now、因果机制、价值链位置、中外差异、赢家画像、投资含义、反向信号和证伪条件。",
    "verificationQuestions 只保留具有项目区分度的问题，不要输出通用尽调清单。",
    "representativeDeals 只保留能够证明、反驳或限定核心论点的交易，不要机械搬运全量公司。",
    "输出 JSON 结构如下：",
    JSON.stringify({
      centralThesis: itemShape,
      drivers: [itemShape],
      mechanisms: [itemShape],
      valueChain: [itemShape],
      comparisons: [itemShape],
      implications: [itemShape],
      counterSignals: [itemShape],
      verificationQuestions: [itemShape],
      representativeDeals: [itemShape]
    }),
    "允许引用的来源标识：",
    JSON.stringify({
      citationCodes: sourceDocument.references?.citationCodes || [],
      sourceIds: sourceDocument.references?.sourceIds || []
    }),
    "输入材料开始：",
    String(sourceDocument.sourceText || ""),
    "输入材料结束。"
  ].join("\n\n");
}

function normalizeInvestmentInsightDossier(raw = {}, sourceDocument = {}) {
  const sourceText = String(sourceDocument.sourceText || "");
  const references = sourceDocument.references || {};
  const centralThesis = normalizeInsightItem(raw.centralThesis, sourceText, references);
  const dossier = { schemaVersion: 1, centralThesis };
  for (const [bucket, maximum] of Object.entries(INSIGHT_BUCKET_LIMITS)) {
    dossier[bucket] = uniqueInsights(raw[bucket], sourceText, references).slice(0, maximum);
  }
  const bucketCoverage = Object.entries(dossier)
    .filter(([key, value]) => key !== "schemaVersion" && (Array.isArray(value) ? value.length : Boolean(value)))
    .map(([key]) => key);
  const insightCount = (centralThesis ? 1 : 0)
    + Object.keys(INSIGHT_BUCKET_LIMITS).reduce((total, key) => total + dossier[key].length, 0);
  return { ...dossier, insightCount, bucketCoverage };
}

function uniqueInsights(values, sourceText, references) {
  const seen = new Set();
  return (Array.isArray(values) ? values : []).map((item) => (
    normalizeInsightItem(item, sourceText, references)
  )).filter((item) => {
    if (!item) return false;
    const key = comparablePresentationText(item.claim);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeInsightItem(raw, sourceText, references) {
  if (!raw || typeof raw !== "object") return null;
  const evidenceSnippets = normalizeEvidenceSnippets(raw.evidenceSnippets, sourceText);
  if (!evidenceSnippets.length) return null;
  const claim = cleanText(raw.claim, 180);
  const investorMeaning = cleanText(raw.investorMeaning, 180);
  if (!claim || !numericClaimsSupported([claim, investorMeaning], evidenceSnippets)) return null;
  return {
    kind: ALLOWED_INSIGHT_KINDS.has(String(raw.kind || "")) ? String(raw.kind) : "inference",
    claim,
    investorMeaning,
    evidenceSnippets,
    evidenceRefs: normalizeEvidenceRefs(raw.evidenceRefs, references)
  };
}

function normalizeEvidenceSnippets(values, sourceText) {
  const comparableSource = comparablePresentationText(sourceText);
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => (
    cleanText(value, 320)
  )).filter((value) => (
    comparablePresentationText(value).length >= 8
      && comparableSource.includes(comparablePresentationText(value))
  )))).slice(0, 5);
}

function normalizeEvidenceRefs(values, references) {
  const allowed = new Set([
    ...(references.citationCodes || []),
    ...(references.sourceIds || [])
  ].map(String));
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => (
    String(value || "").trim()
  )))).filter((value) => allowed.has(value)).slice(0, 8);
}

function numericClaimsSupported(values, evidenceSnippets) {
  const evidenceNumbers = new Set(extractPresentationNumericTokens(evidenceSnippets.join(" ")));
  return extractPresentationNumericTokens(JSON.stringify(values || []))
    .every((token) => evidenceNumbers.has(token));
}

function cleanText(value, maximum) {
  const text = String(value || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > maximum ? `${text.slice(0, maximum - 1)}…` : text;
}

async function recordFailure(audit, entry, reason) {
  await audit.record("entry.presentation.insight_extraction_failed", {
    actor: "PPT 投资信息抽取",
    entryId: entry.id || "",
    reason
  }).catch(() => {});
}

module.exports = {
  INSIGHT_BUCKET_LIMITS,
  buildInvestmentInsightExtractionPrompt,
  createPresentationInvestmentInsightService,
  normalizeInvestmentInsightDossier
};
