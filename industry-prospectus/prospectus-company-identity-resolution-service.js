"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  clipDocumentText,
  normalizeDocumentText,
  singleLine
} = require("../shared/document-analysis-utils.js");
const { toSimplifiedChinese } = require("../shared/chinese-text-normalizer.js");
const {
  extractProspectusCompanyIdentity,
  isUsableProspectusCompanyName,
  toChineseBrandName,
  toEnglishBrandName
} = require("./prospectus-company-identity-service.js");

function createProspectusCompanyIdentityResolutionService({
  structuredJsonModelService = null,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function resolveIdentity(input = {}, context = {}) {
    const pages = Array.isArray(input.pages) ? input.pages : [];
    const deterministic = extractProspectusCompanyIdentity(
      pages,
      input.submittedName,
      input.contentFallbackName
    );
    if (deterministic.source.startsWith("submitted-name") || !structuredJsonModelService?.generateJson) {
      return Result.ok({ identity: withResolution(deterministic, "deterministic", "") });
    }
    const coverText = coverPagesText(pages);
    try {
      const generated = await structuredJsonModelService.generateJson({
        label: "招股书发行人身份识别",
        operation: "prospectus_company_identity_resolution",
        checkpointVersion: "prospectus-company-identity-v1",
        prompt: buildProspectusCompanyIdentityPrompt({
          coverText,
          candidates: deterministic.identityCandidates
        }),
        timeoutMs: 60000,
        maxTokens: 1800,
        maxAttempts: 2,
        usageType: "入库生成",
        auditMeta: {
          prospectusId: input.prospectusId || "",
          candidateCount: deterministic.identityCandidates?.length || 0
        }
      }, context);
      if (!generated.ok) throw new Error(generated.error || "发行人身份模型不可用");
      const resolved = normalizeModelIdentity(generated.value, coverText, deterministic);
      if (!resolved.companyName) throw new Error("模型没有返回可落回封面原文的发行人名称");
      return Result.ok({
        identity: withResolution(resolved, "structured_model_verified", generated.model || "")
      });
    } catch (error) {
      await audit.record("industry.prospectus.identity.fallback", {
        prospectusId: input.prospectusId || "",
        deterministicCompanyName: deterministic.companyName || "",
        reason: error.message || String(error)
      });
      return Result.ok({
        identity: withResolution(deterministic, "deterministic_fallback", ""),
        warning: error.message || String(error)
      });
    }
  }

  return { resolveIdentity };
}

function buildProspectusCompanyIdentityPrompt({ coverText = "", candidates = [] } = {}) {
  return [
    "你是 IPO 招股书发行人身份解析器。只输出 JSON。",
    "任务：从封面原文识别本次申请上市的发行人，不得选择交易所、证监会、保荐人、注册处、子公司或注册地法律描述。",
    "companyName 应优先采用封面明确展示的中文发行人名称；没有中文名称时采用英文法定名称。",
    "selectedQuote 必须逐字复制包含 companyName 的封面连续原文。不得翻译、补写或从常识猜测名称。",
    "“於開曼群島註冊成立的有限公司”“an exempted company incorporated in...”等只是法律描述，不是公司名。",
    "输出字段：companyName、chineseLegalName、englishLegalName、companyAliases、selectedQuote、confidence、reason。",
    "confidence 只能是 high、medium、low；不能可靠识别时 companyName 留空。",
    `确定性候选：${JSON.stringify(candidates || [])}`,
    "封面前四页：",
    clipDocumentText(coverText, 12000)
  ].join("\n");
}

function normalizeModelIdentity(value = {}, coverText = "", deterministic = {}) {
  const selectedQuote = verifiedCoverText(value.selectedQuote, coverText);
  const companyName = selectedQuote
    ? verifiedCoverName(value.companyName, selectedQuote)
    : "";
  if (!companyName) return {};
  const chineseLegalName = verifiedCoverName(value.chineseLegalName, coverText);
  const englishLegalName = verifiedCoverName(value.englishLegalName, coverText)
    || deterministic.englishLegalName
    || "";
  const companyAliases = uniqueNames([
    companyName,
    chineseLegalName,
    englishLegalName,
    ...(Array.isArray(value.companyAliases) ? value.companyAliases.map((name) => verifiedCoverName(name, coverText)) : []),
    ...(deterministic.identityCandidates || []).map((candidate) => candidate.name)
  ]);
  const companySearchName = /[\u3400-\u9fff]/u.test(companyName)
    ? toChineseBrandName(companyName)
    : toEnglishBrandName(companyName);
  return {
    ...deterministic,
    companyName,
    companySearchName: companySearchName || companyName,
    companyAliases,
    chineseLegalName,
    englishLegalName,
    identityConfidence: normalizeConfidence(value.confidence),
    identityQuote: selectedQuote,
    source: "ai-verified-prospectus-cover"
  };
}

function verifiedCoverName(value = "", coverText = "") {
  const name = singleLine(value);
  if (!isUsableProspectusCompanyName(name)) return "";
  return normalizeIdentityText(coverText).includes(normalizeIdentityText(name)) ? name : "";
}

function verifiedCoverText(value = "", coverText = "") {
  const quote = singleLine(value);
  if (!quote || quote.length > 500) return "";
  return normalizeIdentityText(coverText).includes(normalizeIdentityText(quote)) ? quote : "";
}

function normalizeConfidence(value = "") {
  const confidence = String(value || "").trim().toLowerCase();
  return confidence === "high" ? "high" : "medium";
}

function coverPagesText(pages = []) {
  return normalizeDocumentText((pages || []).slice(0, 4).map((page) => page?.text || "").join("\n"));
}

function normalizeIdentityText(value = "") {
  return toSimplifiedChinese(String(value || "")).normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function uniqueNames(values = []) {
  return Array.from(new Set(values.map(singleLine).filter(Boolean)));
}

function withResolution(identity = {}, method = "", model = "") {
  return {
    ...identity,
    identityResolution: {
      method,
      model,
      confidence: identity.identityConfidence || "unresolved",
      candidateCount: identity.identityCandidates?.length || 0,
      selectedQuote: identity.identityQuote || ""
    }
  };
}

module.exports = {
  buildProspectusCompanyIdentityPrompt,
  createProspectusCompanyIdentityResolutionService,
  normalizeModelIdentity
};
