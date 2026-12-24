"use strict";

const { Result } = require("../shared/result.js");
const { resolveIndustryResearchTemplate } = require("./industry-research-templates.js");

const PLAN_VERSION = 1;
const DEFAULT_LIMITS = Object.freeze({
  maxDefinitions: 8,
  maxQuestions: 16,
  maxSections: 18,
  maxQueryGroups: 16,
  maxQueriesPerGroup: 4,
  maxEntities: 20,
  maxListItems: 12
});
const IMPORTANCE_LEVELS = new Set(["critical", "high", "medium", "low"]);
const ENTITY_TYPES = new Set(["company", "technology", "product", "institution", "market", "other"]);

function normalizeIndustryResearchPlan(value, options = {}) {
  const input = value?.planning && typeof value.planning === "object"
    ? value.planning
    : (value?.plan && typeof value.plan === "object" ? value.plan : value);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return Result.fail("行业研究规划模型未返回对象");
  }
  const template = resolveIndustryResearchTemplate(options.template || input.template);
  const limits = { ...DEFAULT_LIMITS, ...(options.limits || {}) };
  const title = clip(options.title || input.title, 300);
  const questions = normalizeQuestions(input.questions, limits);
  const sections = normalizeSections(input.sections, {
    title,
    template,
    questionIds: new Set(questions.map((item) => item.id)),
    limits
  });
  const sectionIds = new Set(sections.map((item) => item.id));
  const queryGroups = normalizeQueryGroups(input.queryGroups, {
    title,
    sections,
    sectionIds,
    limits
  });
  const plan = {
    version: PLAN_VERSION,
    status: options.status === "fallback" ? "fallback" : "generated",
    template: template.key,
    objective: clip(input.objective, 800) || `围绕「${title}」形成结构完整、证据可追踪的${template.label}报告。`,
    decisionSummary: clip(input.decisionSummary, 800),
    scope: normalizeScope(input.scope, limits),
    definitions: normalizeDefinitions(input.definitions, limits),
    questions,
    sections,
    queryGroups,
    entities: normalizeEntities(input.entities, sectionIds, limits),
    templateCoverage: {
      required: [...template.sections],
      covered: template.sections.filter((name) => sections.some((section) => section.title === name)),
      complete: template.sections.every((name) => sections.some((section) => section.title === name))
    },
    generatedAt: clip(options.generatedAt, 80),
    model: clip(options.model, 160),
    fallbackReason: options.status === "fallback" ? clip(options.fallbackReason, 800) : ""
  };
  if (!plan.templateCoverage.complete) return Result.fail("行业研究规划未覆盖固定模板核心栏目");
  return Result.ok({ plan });
}

function buildFallbackIndustryResearchPlan({
  title = "",
  template = "industry_overview",
  requirements = [],
  reason = "",
  generatedAt = ""
} = {}) {
  const resolved = resolveIndustryResearchTemplate(template);
  const normalizedTitle = clip(title, 300);
  const input = {
    objective: `围绕「${normalizedTitle}」完成${resolved.label}，覆盖固定模板全部核心栏目。`,
    decisionSummary: "结构化规划不可用，已使用固定模板和用户要求构造可继续执行的研究计划。",
    scope: {
      included: normalizeStringList(requirements, DEFAULT_LIMITS.maxListItems, 240),
      excluded: [],
      geography: [],
      timeHorizon: ""
    },
    questions: resolved.sections.map((section, index) => ({
      id: `q${index + 1}`,
      question: `「${normalizedTitle}」的${section}有哪些可核验事实、主要判断和不确定性？`,
      importance: priorityForTemplateSection(section),
      evidenceTypes: []
    })),
    sections: resolved.sections.map((section, index) => ({
      id: `s${index + 1}`,
      title: section,
      templateSection: section,
      questionIds: [`q${index + 1}`],
      requiredEvidence: [],
      claimRisk: priorityForTemplateSection(section)
    })),
    queryGroups: resolved.sections.map((section, index) => ({
      id: `search_s${index + 1}`,
      sectionIds: [`s${index + 1}`],
      queries: [`${normalizedTitle} ${section}`],
      preferredSourceTypes: preferredSourcesForSection(section)
    })),
    definitions: [],
    entities: []
  };
  return normalizeIndustryResearchPlan(input, {
    title: normalizedTitle,
    template: resolved.key,
    status: "fallback",
    fallbackReason: reason,
    generatedAt
  }).plan;
}

function normalizeQuestions(values, limits) {
  const used = new Set();
  const questions = [];
  for (const item of array(values).slice(0, limits.maxQuestions)) {
    const question = clip(typeof item === "string" ? item : item?.question, 500);
    if (!question) continue;
    const id = uniqueId(item?.id, "q", used, questions.length + 1);
    questions.push({
      id,
      question,
      importance: normalizeImportance(item?.importance),
      evidenceTypes: normalizeStringList(item?.evidenceTypes, 8, 120)
    });
  }
  return questions;
}

function normalizeSections(values, { title, template, questionIds, limits }) {
  const candidates = array(values).map((item) => ({
    rawId: item?.id,
    title: clip(typeof item === "string" ? item : item?.title, 160),
    templateSection: clip(item?.templateSection, 160),
    questionIds: normalizeStringList(item?.questionIds, 8, 80).filter((id) => questionIds.has(id)),
    requiredEvidence: normalizeStringList(item?.requiredEvidence, 8, 160),
    claimRisk: normalizeImportance(item?.claimRisk)
  })).filter((item) => item.title);
  const core = template.sections.map((name) => {
    const matched = candidates.find((item) => item.title === name);
    return matched || {
      rawId: "",
      title: name,
      templateSection: name,
      questionIds: [],
      requiredEvidence: [],
      claimRisk: priorityForTemplateSection(name)
    };
  });
  const customLimit = Math.max(0, limits.maxSections - core.length);
  const custom = candidates.filter((item) => !template.sections.includes(item.title)).slice(0, customLimit);
  const used = new Set();
  return [...core, ...custom].map((item, index) => ({
    id: uniqueId(item.rawId, "s", used, index + 1),
    title: item.title,
    templateSection: template.sections.includes(item.templateSection)
      ? item.templateSection
      : (template.sections.includes(item.title) ? item.title : ""),
    questionIds: item.questionIds,
    requiredEvidence: item.requiredEvidence,
    claimRisk: item.claimRisk
  })).map((section) => ({
    ...section,
    questionIds: section.questionIds.filter((id) => questionIds.has(id)),
    searchHint: section.title === section.templateSection ? `${title} ${section.title}` : ""
  }));
}

function normalizeQueryGroups(values, { title, sections, sectionIds, limits }) {
  const used = new Set();
  const groups = [];
  for (const item of array(values)) {
    if (groups.length >= limits.maxQueryGroups) break;
    const ids = normalizeStringList(item?.sectionIds, 8, 80).filter((id) => sectionIds.has(id));
    const queries = normalizeStringList(item?.queries, limits.maxQueriesPerGroup, 240);
    if (!ids.length || !queries.length) continue;
    groups.push({
      id: uniqueId(item?.id, "search", used, groups.length + 1),
      sectionIds: ids,
      queries,
      preferredSourceTypes: normalizeStringList(item?.preferredSourceTypes, 8, 80)
    });
  }
  const covered = new Set(groups.flatMap((group) => group.sectionIds));
  const missing = [...sections]
    .sort((left, right) => importanceRank(left.claimRisk) - importanceRank(right.claimRisk))
    .filter((section) => !covered.has(section.id));
  for (const section of missing) {
    if (groups.length >= limits.maxQueryGroups) break;
    groups.push({
      id: uniqueId(`search_${section.id}`, "search", used, groups.length + 1),
      sectionIds: [section.id],
      queries: [`${title} ${section.title}`.trim()],
      preferredSourceTypes: preferredSourcesForSection(section.templateSection || section.title)
    });
  }
  return groups;
}

function normalizeDefinitions(values, limits) {
  return array(values).slice(0, limits.maxDefinitions).map((item) => ({
    term: clip(item?.term, 120),
    definition: clip(item?.definition, 500),
    ambiguities: normalizeStringList(item?.ambiguities, 6, 180)
  })).filter((item) => item.term && item.definition);
}

function normalizeEntities(values, sectionIds, limits) {
  return array(values).slice(0, limits.maxEntities).map((item) => ({
    name: clip(item?.name, 160),
    type: ENTITY_TYPES.has(String(item?.type || "")) ? String(item.type) : "other",
    aliases: normalizeStringList(item?.aliases, 8, 120),
    relevantSectionIds: normalizeStringList(item?.relevantSectionIds, 8, 80).filter((id) => sectionIds.has(id))
  })).filter((item) => item.name);
}

function normalizeScope(value, limits) {
  const scope = value && typeof value === "object" ? value : {};
  return {
    included: normalizeStringList(scope.included, limits.maxListItems, 240),
    excluded: normalizeStringList(scope.excluded, limits.maxListItems, 240),
    geography: normalizeStringList(scope.geography, 8, 120),
    timeHorizon: clip(scope.timeHorizon, 240)
  };
}

function normalizeStringList(values, limit, maxLength) {
  const seen = new Set();
  const normalized = [];
  for (const value of array(values)) {
    const text = clip(value, maxLength);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    normalized.push(text);
    if (normalized.length >= limit) break;
  }
  return normalized;
}

function uniqueId(value, prefix, used, fallbackIndex) {
  const base = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50) || `${prefix}${fallbackIndex}`;
  let id = base;
  let suffix = 2;
  while (used.has(id)) id = `${base}_${suffix++}`;
  used.add(id);
  return id;
}

function normalizeImportance(value) {
  const level = String(value || "").trim().toLowerCase();
  return IMPORTANCE_LEVELS.has(level) ? level : "medium";
}

function importanceRank(value) {
  return { critical: 0, high: 1, medium: 2, low: 3 }[normalizeImportance(value)];
}

function priorityForTemplateSection(section) {
  return /规模|财务|融资|估值|政策|风险|基准|技术瓶颈/u.test(String(section || "")) ? "high" : "medium";
}

function preferredSourcesForSection(section) {
  if (/论文|技术|原理|基准|项目/u.test(String(section || ""))) return ["paper", "official", "repository"];
  if (/规模|政策|融资|估值/u.test(String(section || ""))) return ["regulatory", "official", "research_institution"];
  return ["official", "research_institution", "authoritative_media"];
}

function clip(value, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

module.exports = {
  DEFAULT_LIMITS,
  PLAN_VERSION,
  buildFallbackIndustryResearchPlan,
  normalizeIndustryResearchPlan,
  normalizeStringList
};
