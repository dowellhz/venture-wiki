"use strict";

const { SECTION_KEYS, buildMeetingBriefId } = require("./meeting-prep-contract.js");
const { normalizeKeyJudgments } = require("./meeting-prep-key-judgment-normalizer.js");
const {
  buildSupplementalMaterialTrace
} = require("./meeting-prep-material-analysis-service.js");

function createMeetingPrepBriefBuilderService({ now = () => new Date().toISOString() } = {}) {
  async function buildBrief(context = {}, synthesizer = null) {
    const base = buildDeterministicBrief(context, now());
    if (typeof synthesizer?.synthesize !== "function") return base;
    try {
      const generated = await synthesizer.synthesize({
        request: context.request,
        company: context.internalKnowledge.company,
        research: context.research,
        evidence: context.evidence,
        gaps: context.gaps
      }, context);
      return mergeGeneratedBrief(base, generated);
    } catch (error) {
      if (context.signal?.aborted) throw error;
      return retainDeterministicBrief(base, error);
    }
  }
  async function repairBrief(context = {}, brief = {}, synthesizer = null, repairFindings = []) {
    if (typeof synthesizer?.synthesize !== "function") return brief;
    if (brief.researchTrace?.synthesis?.degraded) return brief;
    const generated = await synthesizer.synthesize({
      request: context.request,
      company: context.internalKnowledge.company,
      research: context.research,
      evidence: context.evidence,
      gaps: context.gaps,
      currentBrief: brief,
      repairFindings
    }, context);
    return mergeGeneratedBrief(brief, generated);
  }
  return { buildBrief, repairBrief };
}

function retainDeterministicBrief(brief, error) {
  const warning = {
    domain: "briefSynthesis",
    severity: "warn",
    reason: error?.message || String(error || "结构化摘要生成失败")
  };
  return {
    ...brief,
    gaps: [...asArray(brief.gaps), warning],
    researchTrace: {
      ...brief.researchTrace,
      synthesis: {
        degraded: true,
        contentRetained: Boolean(brief.researchReportMarkdown),
        error: warning.reason
      }
    }
  };
}

function buildDeterministicBrief(context, generatedAt) {
  const { request, internalKnowledge = {}, research = {}, evidence = {}, gaps = [] } = context;
  const company = research.company || internalKnowledge.company || {};
  const people = asArray(research.leadership || internalKnowledge.leadership);
  const industry = research.industry || internalKnowledge.industry || {};
  const papers = asArray(research.papers || internalKnowledge.papers);
  const recent = asArray(research.recentDevelopments || internalKnowledge.recentDevelopments);
  const sections = {
    executiveSummary: compact([company.summary, company.positioning, company.latestFinancing]),
    company,
    leadership: people,
    industry,
    papers,
    recentDevelopments: recent,
    materialAnalysis: {},
    keyJudgments: buildJudgments(evidence.claims, gaps),
    questions: buildQuestions(request, gaps),
    sources: evidence.sources || []
  };
  return {
    id: buildMeetingBriefId(request),
    generationId: request.generationId || "",
    companyId: request.companyId || company.id || "",
    companyName: request.companyName || "",
    subjectName: request.subjectName || request.companyName || company.title || company.name || "",
    meetingAt: request.meetingAt,
    purpose: request.purpose,
    attendeeNames: request.attendeeNames,
    focusTopics: request.focusTopics,
    status: "draft",
    generatedAt,
    personEvidence: context.resourceBundle?.personEvidence || {
      enabled: false,
      attempted: false,
      people: [],
      rounds: []
    },
    researchReportMarkdown: String(research.deepResearch?.report || "").trim(),
    researchTrace: {
      mode: context.researchMode || "",
      threadId: research.deepResearch?.threadId || "",
      assistantId: research.deepResearch?.assistantId || "",
      queryCount: context.resourceBundle?.queries?.length || 0,
      resourceCount: context.resourceBundle?.resources?.length || 0,
      resourceCoverage: context.resourceBundle?.coverage || {
        seeds: [],
        coveredSeeds: [],
        uncoveredSeeds: []
      },
      deepResearchProgress: research.deepResearch?.researchProgress || {
        researchNotes: 0,
        discoveredSources: 0,
        reportChars: 0
      },
      completion: research.deepResearch?.completion || {},
      priorResearchCount: context.priorResearch?.length || 0,
      supplementalMaterials: buildSupplementalMaterialTrace(request.supplementalMaterials)
    },
    sections: ensureSections(sections),
    gaps,
    claims: evidence.claims || [],
    sourceIds: (evidence.sources || []).map((source) => source.id),
    updateSuggestions: collectUpdateSuggestions(research)
  };
}

function mergeGeneratedBrief(base, generated = {}) {
  const generatedSections = generated.sections || generated;
  const sections = ensureSections({
    ...base.sections,
    ...generatedSections,
    executiveSummary: selectExecutiveSummary(base, generatedSections.executiveSummary),
    sources: base.sections.sources
  });
  const claims = mergeClaims(base.claims, generated.claims, base.sections.sources);
  return {
    ...base,
    sections,
    claims,
    updateSuggestions: [...base.updateSuggestions, ...asArray(generated.updateSuggestions)]
  };
}

function mergeClaims(baseClaims = [], generatedClaims = [], sources = []) {
  const sourceIdByUrl = new Map(sources.map((source) => [String(source.url || "").trim(), source.id]));
  const allowedIds = new Set(sources.map((source) => source.id).filter(Boolean));
  const normalizedGenerated = asArray(generatedClaims).map((claim) => {
    const sourceIds = [
      ...asArray(claim?.sourceIds).filter((id) => allowedIds.has(id)),
      ...asArray(claim?.sourceUrls).map((url) => sourceIdByUrl.get(String(url || "").trim())).filter(Boolean)
    ];
    return {
      text: String(claim?.text || claim?.claim || "").trim(),
      domain: String(claim?.domain || claim?.section || "").trim(),
      confidence: normalizeConfidence(claim?.confidence),
      sourceIds: [...new Set(sourceIds)],
      inference: Boolean(claim?.inference)
    };
  }).filter((claim) => claim.text);
  return [...new Map([...asArray(baseClaims), ...normalizedGenerated]
    .map((claim) => [`${claim.domain || ""}:${claim.text || ""}`, claim])).values()];
}

function normalizeConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0.5;
}

function buildJudgments(claims = [], gaps = []) {
  return {
    facts: claims.filter((item) => !item.inference && item.confidence >= 0.7),
    inferences: claims.filter((item) => item.inference),
    unknowns: gaps
  };
}

function buildQuestions(request = {}, gaps = []) {
  const mustAsk = gaps.filter((item) => item.severity === "warn")
    .map((item) => `请确认${item.domain}：${item.reason}`);
  const explore = (request.focusTopics || []).map((topic) => `请展开说明${topic}的现状和未来计划。`);
  return { mustAsk, explore, optional: [] };
}

function collectUpdateSuggestions(research = {}) {
  return Object.entries(research).flatMap(([domain, value]) => asArray(value?.updateSuggestions)
    .map((suggestion) => ({ domain, ...suggestion, status: "proposed" })));
}

function ensureSections(sections = {}) {
  return Object.fromEntries(SECTION_KEYS.map((key) => [
    key,
    normalizeSectionValue(key, sections[key])
  ]));
}

function normalizeSectionValue(key, value) {
  if (["leadership", "papers", "recentDevelopments", "sources"].includes(key)) {
    return asArray(value);
  }
  if (key === "executiveSummary") {
    return normalizeExecutiveSummary(value);
  }
  if (key === "questions") {
    const questions = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return {
      mustAsk: stringArray(questions.mustAsk),
      explore: stringArray(questions.explore),
      optional: stringArray(questions.optional)
    };
  }
  if (key === "keyJudgments") {
    return normalizeKeyJudgments(value);
  }
  return value ?? emptySectionValue(key);
}

function selectExecutiveSummary(base = {}, generatedSummary) {
  const fallback = normalizeExecutiveSummary(base.sections?.executiveSummary);
  const value = normalizeExecutiveSummary(generatedSummary) || fallback;
  if (!isPredominantlyEnglish(value)) return value;
  return extractChineseExecutiveSummary(base.researchReportMarkdown)
    || fallback
    || "摘要生成结果存在语言异常，请直接阅读完整行业研究正文。";
}

function normalizeExecutiveSummary(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (["number", "boolean"].includes(typeof value)) return String(value);
  if (Array.isArray(value)) {
    return value.map(normalizeExecutiveSummary).filter(Boolean).join("\n");
  }
  if (typeof value !== "object") return "";
  const preferred = ["text", "summary", "conclusion", "overview", "keyTakeaway"]
    .map((key) => normalizeExecutiveSummary(value[key]))
    .filter(Boolean);
  if (preferred.length) return [...new Set(preferred)].join("\n");
  return Object.values(value).map(normalizeExecutiveSummary).filter(Boolean).join("\n");
}

function isPredominantlyEnglish(value) {
  const text = String(value || "");
  const chineseCharacters = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const englishWords = (text.match(/[A-Za-z]{2,}/g) || []).length;
  return englishWords >= 12 && chineseCharacters < englishWords;
}

function extractChineseExecutiveSummary(markdown = "") {
  const lines = String(markdown || "").split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{1,6}\s+.*执行摘要/.test(line.trim()));
  if (start < 0) return "";
  const content = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (/^#{1,6}\s+/.test(line)) break;
    if (line) content.push(line);
  }
  return content.join("\n").slice(0, 1800);
}

function emptySectionValue(key) {
  if (["leadership", "papers", "recentDevelopments", "sources"].includes(key)) return [];
  if (key === "questions") return { mustAsk: [], explore: [], optional: [] };
  if (key === "keyJudgments") return { facts: [], inferences: [], unknowns: [] };
  return {};
}

function compact(values = []) {
  return values.map((value) => String(value || "").trim()).filter(Boolean).join("\n");
}

function asArray(value) {
  return Array.isArray(value) ? value : value ? [value] : [];
}

function stringArray(value) {
  return asArray(value).map((item) => String(item || "").trim()).filter(Boolean);
}

module.exports = {
  createMeetingPrepBriefBuilderService,
  ensureSections,
  mergeGeneratedBrief,
  __private: {
    extractChineseExecutiveSummary,
    isPredominantlyEnglish,
    selectExecutiveSummary
  }
};
