"use strict";

const { createHash } = require("node:crypto");

const SEARCH_DOCUMENT_MAX_CHARS = 6000;
const REPORT_INPUT_MAX_CHARS = 60000;

function attachEntrySearchDocument(entry = {}, options = {}) {
  if (!entry?.id) return entry;
  const sourceHash = buildSearchDocumentSourceHash(entry);
  if (
    String(entry.searchDocument || "").trim()
    && entry.searchDocumentMeta?.sourceHash === sourceHash
  ) {
    return entry;
  }
  const searchDocument = buildEntrySearchDocument(entry);
  if (!searchDocument) return entry;
  return {
    ...entry,
    searchDocument,
    searchDocumentMeta: {
      version: 1,
      method: "structured",
      sourceHash,
      generatedAt: options.now?.() || new Date().toISOString()
    }
  };
}

function attachDistilledSearchDocument(entry = {}, artifact = {}, options = {}) {
  const searchDocument = buildDistilledSearchDocument(entry, artifact);
  if (!searchDocument) return attachEntrySearchDocument(entry, options);
  return {
    ...entry,
    searchDocument,
    searchDocumentMeta: {
      version: 1,
      method: "ai",
      provider: String(options.provider || ""),
      model: String(options.model || ""),
      promptVersion: Number(options.promptVersion || 1),
      sourceHash: buildSearchDocumentSourceHash(entry),
      generatedAt: options.now?.() || new Date().toISOString()
    }
  };
}

function buildEntrySearchDocument(entry = {}) {
  const common = [
    fieldLine("标题", entry.title),
    fieldLine("类型", entry.type),
    fieldLine("别名", uniqueText(entry.aliases || entry.companyAliases).join("；")),
    fieldLine("摘要", entry.summary),
    fieldLine("标签", uniqueText(entry.tags).join("；"))
  ];
  let fields = [];
  if (entry.type === "公司") fields = buildCompanySearchFields(entry);
  else if (entry.type === "人物") fields = buildPersonSearchFields(entry);
  else fields = buildReportSearchFields(entry);
  return compactSearchDocument([...common, ...fields].filter(Boolean).join("\n"));
}

function buildDistilledSearchDocument(entry = {}, artifact = {}) {
  return compactSearchDocument([
    fieldLine("标题", entry.title),
    fieldLine("类型", entry.type),
    fieldLine("检索定位", artifact.oneLinePositioning),
    fieldLine("关键结论", uniqueText(artifact.keyConclusions).join("；")),
    fieldLine("关键实体", uniqueText(artifact.entities).join("；")),
    fieldLine("技术与产品", uniqueText(artifact.productsAndTechnologies).join("；")),
    fieldLine("行业关键词", uniqueText(artifact.keywords).join("；")),
    fieldLine("摘要", entry.summary)
  ].filter(Boolean).join("\n"));
}

function buildCompanySearchFields(entry = {}) {
  const data = entry.companyIntroData || {};
  const basic = data.basicInfo || data.basic || {};
  const financing = data.financing || data.funding || {};
  return [
    fieldLine("一句话定位", data.oneLine || data.oneLiner || basic.一句话定位 || entry.summary),
    fieldLine("投资领域", basic.投资领域 || basic.所属行业 || entry.sections?.投资领域),
    fieldLine("核心产品", collectText(data.products, entry.sections?.核心业务, entry.sections?.产品与服务)),
    fieldLine("关键技术", collectText(data.technology, entry.sections?.技术能力)),
    fieldLine("市场与客户", collectText(data.market, entry.sections?.商业模式)),
    fieldLine("融资阶段", collectFinancingText(financing, entry.sections?.本轮融资, entry.sections?.融资历史)),
    fieldLine("经营进展", collectText(data.progress, entry.sections?.经营进展))
  ];
}

function buildPersonSearchFields(entry = {}) {
  const profile = entry.personProfile || {};
  const facts = Array.isArray(entry.personFacts) ? entry.personFacts : [];
  return [
    fieldLine("当前职位", profile.currentTitle || profile.title),
    fieldLine("关联公司", uniqueText([
      ...(profile.currentCompanies || []),
      ...(profile.companyRelations || []).flatMap((relation) => [
        relation.companyName,
        ...(relation.companyNames || [])
      ])
    ]).join("；")),
    fieldLine("行业领域", collectText(profile.industryCategories, entry.sections?.行业分类)),
    fieldLine("人物事实", collectText(facts)),
    fieldLine("人物简介", entry.sections?.人物简介)
  ];
}

function buildReportSearchFields(entry = {}) {
  const sections = entry.sections && typeof entry.sections === "object"
    ? Object.entries(entry.sections).slice(0, 20)
    : [];
  const sectionText = sections
    .map(([title, value]) => `${title}：${plainText(value).slice(0, 600)}`)
    .join("\n");
  const reportBody = plainText(
    entry.companyIntro
    || entry.reportBody
    || entry.companyIntroPreview
    || ""
  ).slice(0, 3000);
  return [
    fieldLine("研究模板", entry.researchTemplate || entry.researchPlan?.template),
    fieldLine("核心内容", sectionText || reportBody),
    fieldLine("涉及实体", collectText(entry.researchPlan?.companies, entry.researchPlan?.technologies))
  ];
}

function buildSearchDocumentSourceHash(entry = {}) {
  const payload = {
    id: entry.id || "",
    title: entry.title || "",
    type: entry.type || "",
    summary: entry.summary || "",
    aliases: entry.aliases || entry.companyAliases || [],
    tags: entry.tags || [],
    companyIntroData: entry.companyIntroData || null,
    sections: entry.sections || {},
    personProfile: entry.personProfile || null,
    personFacts: entry.personFacts || [],
    researchTemplate: entry.researchTemplate || "",
    researchPlan: entry.researchPlan || null,
    companyIntro: String(entry.companyIntro || entry.companyIntroPreview || "").slice(0, REPORT_INPUT_MAX_CHARS)
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function shouldAiDistillSearchDocument(entry = {}) {
  if (!["行业", "速递"].includes(String(entry.type || ""))) return false;
  return plainText(entry.companyIntro || entry.reportBody || "").length >= 4000;
}

function buildDistillationInput(entry = {}) {
  return [
    `标题：${plainText(entry.title)}`,
    `类型：${plainText(entry.type)}`,
    entry.summary ? `已有摘要：${plainText(entry.summary)}` : "",
    "",
    plainText(entry.companyIntro || entry.reportBody || entry.companyIntroPreview || "")
  ].filter(Boolean).join("\n").slice(0, REPORT_INPUT_MAX_CHARS);
}

function collectFinancingText(financing, ...fallbacks) {
  const rounds = Array.isArray(financing?.rounds)
    ? financing.rounds.map((round) => collectText(round)).join("；")
    : "";
  return collectText(
    financing?.currentRound,
    financing?.stage,
    rounds,
    ...fallbacks
  );
}

function collectText(...values) {
  return uniqueText(values.flatMap(flattenText)).join("；");
}

function flattenText(value) {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) return value.flatMap(flattenText);
  if (typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => {
      const text = plainText(item);
      return text ? [`${key} ${text}`] : [];
    });
  }
  return [plainText(value)];
}

function uniqueText(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [values])
    .map(plainText)
    .filter(Boolean)));
}

function fieldLine(label, value) {
  const text = plainText(value);
  return text ? `${label}：${text}` : "";
}

function plainText(value) {
  return String(value || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`|[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactSearchDocument(value) {
  return String(value || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, SEARCH_DOCUMENT_MAX_CHARS)
    .trim();
}

module.exports = {
  SEARCH_DOCUMENT_MAX_CHARS,
  attachDistilledSearchDocument,
  attachEntrySearchDocument,
  buildDistillationInput,
  buildDistilledSearchDocument,
  buildEntrySearchDocument,
  buildSearchDocumentSourceHash,
  shouldAiDistillSearchDocument
};
