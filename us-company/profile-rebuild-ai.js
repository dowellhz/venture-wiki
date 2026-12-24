"use strict";

const { classifyUsCompanySource, sourceStrengthRank } = require("./source-classifier.js");
const {
  buildUsCompanyAiSystemPrompt: buildUsCompanyAiSystemPromptFromPrompt,
  buildUsCompanyProfileGenerationInstructions
} = require("./prompts/profile-rebuild-prompt.js");
const {
  mergeUsCompanyAiResult,
  sanitizeExistingCompanyIntroDataForAi,
  stripAiNarrativeSections
} = require("./profile-rebuild-merge.js");
const { sourceTypePriority } = require("./profile-source-priority.js");

async function buildAiEnhancedCompany(company = {}, sources = [], versions = [], options = {}) {
  if (!options.ai) return company;
  const generator = options.aiProfileService;
  if (!generator?.generateUsCompanyProfile) throw new TypeError("US company AI generator must be injected");
  const result = await generator.generateUsCompanyProfile({
    company,
    sources,
    versions,
    context: {
      ...(options.context || {}),
      targetSections: options.targetSections || options.context?.targetSections || []
    }
  });
  if (!result || typeof result !== "object") return company;
  return mergeUsCompanyAiResult(company, result);
}

function buildUsCompanyAiSystemPrompt() {
  return buildUsCompanyAiSystemPromptFromPrompt();
}

function buildUsCompanyAiMaterial(company = {}, sources = [], versions = [], readRuntimeEnv = () => "") {
  const title = company.title || company.nameEn || company.companyName || "";
  const existingSections = stripAiNarrativeSections(company.sections);
  const existingIntroData = sanitizeExistingCompanyIntroDataForAi(company.companyIntroData);
  const sourceMaterials = collectUsCompanyMaterialRows(company, sources);
  const sourceText = [
    `公司名称：${title}`,
    `官网：${company.website || ""}`,
    `现有摘要：${company.summary || ""}`,
    `现有中文一句话：${company.oneLinerZh || ""}`,
    `融资信息：${[company.fundingDate, company.fundingRound, company.fundingAmount, company.investors].filter(Boolean).join("；")}`,
    `现有非叙述栏目：${JSON.stringify(existingSections || {})}`,
    `结构化基础信息：${JSON.stringify(existingIntroData || {})}`,
    "",
    "US 雷达材料：",
    collectUsCompanyMaterialText(sourceMaterials, versions)
  ].join("\n");
  return {
    title,
    companyName: title,
    sourcePriority: "public-only",
    generationInstructions: buildUsCompanyProfileGenerationInstructions(),
    sources: sourceMaterials,
    text: sourceText.slice(0, Number(readRuntimeEnv("US_COMPANY_AI_MAX_INPUT_CHARS") || 70000))
  };
}

function collectUsCompanyMaterialRows(company = {}, sources = []) {
  const rows = [];
  for (const item of Array.isArray(company.sourceMaterials) ? company.sourceMaterials : []) {
    rows.push(item);
  }
  for (const item of Array.isArray(company.sourceExcerpts) ? company.sourceExcerpts : []) {
    rows.push(item);
  }
  for (const item of Array.isArray(sources) ? sources : []) {
    rows.push(item);
  }
  const bySource = new Map();
  for (const item of rows.filter(Boolean)) {
    const key = materialIdentityKey(item);
    if (!key) continue;
    bySource.set(key, mergeMaterialRows(bySource.get(key), item));
  }
  return Array.from(bySource.values()).sort(compareUsCompanyMaterialPriority);
}

function collectUsCompanyMaterialText(sourceMaterials = [], versions = []) {
  const materialRows = sourceMaterials.map(formatMaterialRow);
  for (const version of Array.isArray(versions) ? versions.slice(0, 3) : []) {
    if (version?.snapshot) materialRows.push(`历史版本（仅供对比，不作为原始引用）：${JSON.stringify(version.snapshot).slice(0, 8000)}`);
  }
  return materialRows.filter(Boolean).join("\n\n");
}

function formatMaterialRow(item = {}, index = 0) {
  const title = item.title || item.sourceTitle || "";
  const url = item.url || item.sourceUrl || item.sourcePath || "";
  const sourceType = item.sourceType || item.type || "";
  const text = item.text || item.rawText || item.content || item.excerpt || item.searchSummary || item.summary || "";
  return [
    `[S${index + 1}] ${title || url || `原始来源 ${index + 1}`}`,
    sourceType ? `来源类型：${sourceType}` : "",
    url ? `原始URL：${url}` : "",
    text ? `正文：${String(text).slice(0, 12000)}` : ""
  ].filter(Boolean).join("\n");
}

function materialIdentityKey(item = {}) {
  const url = String(item.url || item.sourceUrl || item.sourcePath || "").trim().toLowerCase();
  if (url) return `url:${url}`;
  const id = String(item.id || item.sourceId || "").trim().toLowerCase();
  if (id) return `id:${id}`;
  const title = String(item.title || item.sourceTitle || "").trim().toLowerCase();
  return title ? `title:${title}` : "";
}

function mergeMaterialRows(existing = null, incoming = {}) {
  if (!existing) return { ...incoming };
  const existingText = existing.text || existing.rawText || existing.content || existing.excerpt || existing.searchSummary || existing.summary || "";
  const incomingText = incoming.text || incoming.rawText || incoming.content || incoming.excerpt || incoming.searchSummary || incoming.summary || "";
  const longerText = String(incomingText).length > String(existingText).length ? incomingText : existingText;
  return {
    ...existing,
    ...incoming,
    id: incoming.id || incoming.sourceId || existing.id || existing.sourceId || "",
    title: incoming.title || incoming.sourceTitle || existing.title || existing.sourceTitle || "",
    url: incoming.url || incoming.sourceUrl || incoming.sourcePath || existing.url || existing.sourceUrl || existing.sourcePath || "",
    text: longerText,
    originalExcerpt: String(longerText).slice(0, 1200)
  };
}

function compareUsCompanyMaterialPriority(a = {}, b = {}) {
  const leftClassification = classifyUsCompanySource({ url: a.url || a.sourceUrl || "", title: a.title || a.sourceTitle || "", rawText: a.text || a.rawText || "" });
  const rightClassification = classifyUsCompanySource({ url: b.url || b.sourceUrl || "", title: b.title || b.sourceTitle || "", rawText: b.text || b.rawText || "" });
  const leftStrength = sourceStrengthRank(leftClassification.sourceStrength || a.sourceStrength);
  const rightStrength = sourceStrengthRank(rightClassification.sourceStrength || b.sourceStrength);
  if (leftStrength !== rightStrength) return rightStrength - leftStrength;
  const left = sourceTypePriority(a.sourceType || a.type || leftClassification.sourceType);
  const right = sourceTypePriority(b.sourceType || b.type || rightClassification.sourceType);
  if (left !== right) return left - right;
  return String(a.title || a.sourceTitle || a.url || a.sourceUrl || "").localeCompare(String(b.title || b.sourceTitle || b.url || b.sourceUrl || ""));
}

function signalWithTimeout(parentSignal, timeoutMs = 30000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
  const abort = () => controller.abort(parentSignal.reason || new Error("aborted"));
  parentSignal?.addEventListener?.("abort", abort, { once: true });
  if (parentSignal?.aborted) abort();
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timeout);
      parentSignal?.removeEventListener?.("abort", abort);
    }
  };
}

function isAbortError(error) {
  return error?.name === "AbortError" || /aborted|abort|timeout/i.test(String(error?.message || error || ""));
}

module.exports = {
  buildAiEnhancedCompany,
  buildUsCompanyAiMaterial,
  buildUsCompanyAiSystemPrompt,
  collectUsCompanyMaterialRows,
  compareUsCompanyMaterialPriority,
  isAbortError,
  signalWithTimeout
};
