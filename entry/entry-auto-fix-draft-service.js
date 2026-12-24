"use strict";

const {
  buildDraftAutoFixStatePatch,
  compactEntryWorkflowResult
} = require("./entry-workflow-state-patch.js");

const { Result } = require("../shared/result.js");
const { computeDraftQuality } = require("../quality/public.js");
const {
  buildRegenerationMaterialText,
  sortSourcesByTrustPriority
} = require("./entry-source-material.js");
const { EntryCommandExecutor } = require("./commands/entry-command.js");
const { AutoFixDraftCommand } = require("./commands/entry-action-commands.js");

function createEntryAutoFixDraftService({
  cleanDraftSources,
  cleanPublicPageText,
  minParsedTextLength,
  cleanText,
  isUsableSourcePage,
  normalizeWikiText,
  normalizeType,
  normalizeCompanyIntroText,
  ensureDetailedCompanyIntro,
  normalizeSections,
  syncCompanyIntroSection,
  draftNormalizer,
  now,
  appendAuditEvent,
  isStructuredCompanyIntro,
  buildCompanyIntroFromDraftSections,
  companyQualityPolicy = null,
  canUseAutoFixDraftRepository = () => false,
  workflowRepository = null,
  readWorkflowResponseState = null,
  legacyStateAdapter = null
} = {}) {
  const commandExecutor = new EntryCommandExecutor({ appendAuditEvent });

  function applyAutoFixDraftRecords(draft, sources, payload = {}) {
    const beforeDraft = clonePlainObject(draft);
    const beforeSources = clonePlainObject(sources);
    const before = serializeAutoFixComparableRecords(draft, sources);
    const fixed = [];
    const qualityProfile = resolveAutoFixQualityProfile({ draft, sources, payload });
    const baselineDraft = {
      ...draft,
      title: normalizeWikiText(draft.title || "", { singleLine: true }) || draft.title,
      type: normalizeType(draft.type) || draft.type,
      ...(qualityProfile ? { qualityProfile } : {})
    };
    const previousQuality = computeDraftQuality({
      draft: baselineDraft,
      sources,
      material: { text: buildRegenerationMaterialText(sortSourcesByTrustPriority(sources), { cleanText, isUsableSourcePage }) },
      minParsedTextLength,
      qualityProfile,
      companyQualityPolicy
    });

    const sourceResult = cleanDraftSources(sources, { cleanPublicPageText, minParsedTextLength });
    if (sourceResult.changed) fixed.push("清洗来源正文");

    const sourceText = buildRegenerationMaterialText(sortSourcesByTrustPriority(sources), {
      cleanText,
      isUsableSourcePage
    });
    const originalIntro = draft.companyIntro || draft.summary || "";
    draft.title = normalizeWikiText(draft.title || "", { singleLine: true }) || draft.title;
    draft.type = normalizeType(draft.type) || draft.type;
    draft.summary = normalizeWikiText(draft.summary || "", { singleLine: true }) || draft.summary;
    if (draft.type === "公司") {
      const rebuiltIntro = ensureDetailedCompanyIntro(originalIntro, sourceText, draft.title, draft.type, draft.summary);
      let normalizedIntro = normalizeCompanyIntroText(rebuiltIntro || originalIntro || draft.summary, draft.title);
      if (!isStructuredCompanyIntro(normalizedIntro)) {
        normalizedIntro = normalizeCompanyIntroText(buildCompanyIntroFromDraftSections({
          ...draft,
          companyIntro: normalizedIntro
        }), draft.title) || normalizedIntro;
      }
      if (normalizedIntro && normalizedIntro !== draft.companyIntro) {
        draft.companyIntro = normalizedIntro;
        fixed.push("整理公司介绍");
      }
    } else if (draft.companyIntro) {
      const normalizedIntro = normalizeWikiText(draft.companyIntro, { keepParagraphs: true });
      if (normalizedIntro !== draft.companyIntro) {
        draft.companyIntro = normalizedIntro;
        fixed.push("整理正文排版");
      }
    }

    const normalizedSections = normalizeSections(draft.type, draft.sections || {});
    const syncedSections = syncCompanyIntroSection(draft.type, normalizedSections, draft.companyIntro || draft.summary);
    if (JSON.stringify(syncedSections) !== JSON.stringify(draft.sections || {})) {
      draft.sections = syncedSections;
      fixed.push("整理字段内容");
    }
    Object.assign(draft, draftNormalizer.normalizeDraft(draft));
    if (qualityProfile) draft.qualityProfile = qualityProfile;
    if (repairCompanySummaryFromDraft(draft, normalizeWikiText, sourceText)) fixed.push("修正顶部摘要");

    draft.quality = computeDraftQuality({
      draft,
      sources,
      material: { text: sourceText },
      minParsedTextLength,
      qualityProfile,
      companyQualityPolicy
    });
    if (isRadarQualityProfile(qualityProfile) && hasNewQualityErrors(previousQuality, draft.quality)) {
      restoreRecord(draft, beforeDraft);
      restoreRecordArray(sources, beforeSources);
      return {
        changed: false,
        fixed: [],
        skippedReason: "quality-score-regression"
      };
    }
    const after = serializeAutoFixComparableRecords(draft, sources);
    const changed = before !== after;
    if (changed) {
      draft.updatedAt = now();
    } else {
      restoreRecord(draft, beforeDraft);
      restoreRecordArray(sources, beforeSources);
    }
    return {
      changed,
      fixed: changed ? Array.from(new Set(fixed)) : [],
      skippedReason: ""
    };
  }

  async function appendAutoFixAudit(payload = {}, draft = {}, fixed = []) {
    await appendAuditEvent("draft.auto_fix", {
      actor: payload.actor || "自动修复",
      draftId: draft.id,
      title: draft.title,
      fixed: Array.from(new Set(fixed)),
      ...(payload.repairPlan ? { repairPlan: payload.repairPlan } : {}),
      qualityScore: draft.quality?.score || 0,
      qualityStatus: draft.quality?.status || ""
    });
  }

  async function autoFixDraft(payload = {}) {
    return commandExecutor.execute(new AutoFixDraftCommand(payload, {
      autoFixDraft: autoFixDraftOperation
    }));
  }

  async function autoFixDraftOperation(payload = {}) {
    if (canUseAutoFixDraftRepository()) return autoFixDraftWithRepository(payload);
    if (!legacyStateAdapter?.autoFixDraft) {
      return Result.fail("Draft auto-fix repository unavailable", { state: await readWorkflowResponseState({ drafts: [], sources: [] }) });
    }
    const result = await legacyStateAdapter.autoFixDraft(payload, { applyAutoFixDraftRecords });
    if (!result?.ok) return result;
    if (result.changed) await appendAutoFixAudit(payload, result.draft || {}, result.fixed);
    if (payload.responseMode !== "compact") return result;
    const state = result.state || {};
    const draft = result.draft || (state.drafts || []).find((item) => item.id === payload.draftId);
    return compactEntryWorkflowResult(result, buildDraftAutoFixStatePatch(draft, state.sources || []));
  }

  async function autoFixDraftWithRepository(payload = {}) {
    const draft = await workflowRepository.drafts.getById(payload.draftId);
    if (!draft) return payload.responseMode === "compact"
      ? Result.fail("Draft not found")
      : Result.fail("Draft not found", { state: await readWorkflowResponseState({ drafts: [], sources: [] }) });
    const sources = await workflowRepository.sources.getByIds(draft.sourceIds || []);
    const result = applyAutoFixDraftRecords(draft, sources, payload);
    if (result.changed) {
      await workflowRepository.drafts.upsert(draft);
      for (const source of sources) await workflowRepository.sources.upsert(source);
      await appendAutoFixAudit(payload, draft, result.fixed);
    }
    const response = {
      ok: true,
      changed: result.changed,
      fixed: result.fixed,
      draftId: draft.id,
      quality: draft.quality
    };
    if (payload.responseMode === "compact") {
      return { ...response, statePatch: buildDraftAutoFixStatePatch(draft, sources) };
    }
    return { ...response, state: await readWorkflowResponseState({ drafts: [draft], sources }) };
  }

  return {
    autoFixDraft,
    autoFixDraftWithRepository,
    applyAutoFixDraftRecords,
    appendAutoFixAudit
  };
}

module.exports = {
  createEntryAutoFixDraftService
};

function resolveAutoFixQualityProfile({ draft = {}, sources = [], payload = {} } = {}) {
  const explicit = String(payload.qualityProfile || draft.qualityProfile || "").trim();
  if (isRadarQualityProfile(explicit)) return explicit;
  const values = [payload, draft, ...(Array.isArray(sources) ? sources : [])];
  if (values.some(isFinancingRadarSignal)) return "financing_radar";
  if (values.some(isUsCompanyRadarSignal)) return "us_company_radar";
  return "";
}

function isRadarQualityProfile(value = "") {
  return ["financing_radar", "us_company_radar"].includes(String(value || "").trim());
}

function serializeAutoFixComparableRecords(draft = {}, sources = []) {
  const comparableDraft = clonePlainObject(draft);
  delete comparableDraft.updatedAt;
  if (comparableDraft.quality && typeof comparableDraft.quality === "object") {
    delete comparableDraft.quality.updatedAt;
  }
  return JSON.stringify({ draft: comparableDraft, sources });
}

function isFinancingRadarSignal(value = {}) {
  const text = [
    value.uploader,
    value.channel,
    value.sourceType,
    value.jobOrigin,
    value.origin,
    value.jobId,
    value.id,
    value.title,
    value.path
  ].map((item) => String(item || "")).join("\n");
  return /融资雷达|financing_radar|job_financing_radar_/i.test(text);
}

function isUsCompanyRadarSignal(value = {}) {
  const text = [
    value.uploader,
    value.channel,
    value.sourceType,
    value.jobOrigin,
    value.origin,
    value.title,
    value.path
  ].map((item) => String(item || "")).join("\n");
  return /US公司雷达|US雷达|US radar|us_company_radar/i.test(text);
}

function repairCompanySummaryFromDraft(draft = {}, normalizeWikiText = null, sourceText = "") {
  if (draft.type !== "公司") return false;
  const current = cleanSummaryText(draft.summary, normalizeWikiText);
  if (current && !needsCompanySummaryRepair(current)) return false;
  const replacement = pickCompanyDefinitionSummary(draft, normalizeWikiText, sourceText);
  if (!replacement || replacement === current) return false;
  draft.summary = replacement;
  return true;
}

function needsCompanySummaryRepair(value = "") {
  const text = cleanSummaryText(value);
  if (!text) return true;
  return looksLikeRadarMaterialHeaderText(text)
    || looksLikeTruncatedSnippet(text)
    || !looksLikeCompanyDefinition(text);
}

function pickCompanyDefinitionSummary(draft = {}, normalizeWikiText = null, sourceText = "") {
  const candidates = [
    sourceText,
    draft.companyIntroData?.oneLine?.content,
    draft.companyIntroData?.positioning?.content,
    draft.companyIntroData?.products?.content,
    draft.sections?.公司定位,
    draft.sections?.核心业务,
    draft.sections?.主营业务,
    draft.sections?.产品与服务,
    draft.sections?.公司简介,
    extractCompanyIntroOneLine(draft.companyIntro),
    draft.companyIntro
  ];
  for (const candidate of candidates) {
    const sentence = firstCompanyDefinitionSentence(candidate, normalizeWikiText, draft.title);
    if (sentence) return sentence;
  }
  return "";
}

function firstCompanyDefinitionSentence(value = "", normalizeWikiText = null, title = "") {
  const rawLines = String(value || "")
    .split(/\n+/)
    .map((line) => cleanCompanyDefinitionCandidateLine(line, normalizeWikiText))
    .filter(Boolean);
  const cleaned = cleanCompanyDefinitionCandidateLine(value, normalizeWikiText)
    .replace(/^\d+\.\s*(?:一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)\s*/g, "")
    .replace(/^(?:一句话简介|公司定位|产品与服务|核心业务|主营业务)[:：\s]*/, "");
  const sentences = [rawLines.join("\n"), cleaned].join("\n")
    .split(/(?<=[。.!！？?；;])\s*|\n+/)
    .map((item) => cleanSummaryText(item, normalizeWikiText))
    .filter(Boolean);
  for (const sentence of sentences) {
    if (needsCompanySummaryRepair(sentence)) continue;
    const withSubject = ensureSummarySubject(sentence, title);
    return withSubject.length > 220 ? `${withSubject.slice(0, 220)}。` : withSubject;
  }
  return "";
}

function cleanCompanyDefinitionCandidateLine(value = "", normalizeWikiText = null) {
  return cleanSummaryText(value, normalizeWikiText)
    .replace(/^(?:来源新闻正文|新闻正文|新闻摘要)[:：\s]*/, "")
    .replace(/^(?:公司名称|融资日期|融资轮次|融资金额|投资方|所属行业|来源链接|来源标题)[:：].*$/, "");
}

function ensureSummarySubject(sentence = "", title = "") {
  const text = cleanSummaryText(sentence);
  const companyName = cleanSummaryText(title);
  if (!companyName || text.includes(companyName)) return text;
  if (/^(核心产品|主要产品|产品|服务|解决方案|业务)/.test(text)) return `${companyName}的${text}`;
  return `${companyName}${text}`;
}

function extractCompanyIntroOneLine(value = "") {
  const text = String(value || "");
  const match = text.match(/(?:^|\n)\s*1\.\s*一句话简介\s*\n+([\s\S]*?)(?=\n\s*\d+\.\s*(?:公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)|$)/);
  return match ? match[1] : "";
}

function looksLikeCompanyDefinition(value = "") {
  const text = cleanSummaryText(value);
  if (!text || text.length < 18) return false;
  if (/融资日期|融资轮次|融资金额|投资方|来源新闻正文|新闻摘要/.test(text)) return false;
  return /(是一家|是国内|是全球|为一家|专注于|聚焦于|从事|提供|面向).{0,120}(公司|企业|平台|服务商|供应商|研发商|制造商|解决方案|产品|技术|机器人|医疗器械|材料)/.test(text);
}

function looksLikeRadarMaterialHeaderText(value = "") {
  const text = cleanSummaryText(value);
  const labels = ["公司名称", "融资日期", "融资轮次", "融资金额", "投资方", "所属行业", "新闻摘要", "来源新闻正文"];
  return labels.filter((label) => text.includes(`${label}：`) || text.includes(`${label}:`)).length >= 3;
}

function looksLikeTruncatedSnippet(value = "") {
  const text = cleanSummaryText(value);
  return /(?:\.\.\.|…)$/.test(text) || /大份\.\.\.|天然\.\.\.|持续大份/.test(text);
}

function cleanSummaryText(value = "", normalizeWikiText = null) {
  const plain = String(value || "").replace(/\[[A-Z]?\d+\]/g, " ").replace(/\s+/g, " ").trim();
  return normalizeWikiText ? normalizeWikiText(plain, { singleLine: true }) : plain;
}

function hasNewQualityErrors(previousQuality = {}, nextQuality = {}) {
  const previousErrors = new Set((previousQuality.findings || [])
    .filter((finding) => finding?.severity === "error")
    .map((finding) => finding.category));
  return (nextQuality.findings || []).some((finding) =>
    finding?.severity === "error" && !previousErrors.has(finding.category)
  );
}

function restoreRecord(target, snapshot) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, clonePlainObject(snapshot));
}

function restoreRecordArray(targets = [], snapshots = []) {
  targets.splice(0, targets.length, ...clonePlainObject(snapshots));
}

function clonePlainObject(value) {
  return JSON.parse(JSON.stringify(value || (Array.isArray(value) ? [] : {})));
}
