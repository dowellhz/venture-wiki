import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const COMPANY_INTRO_RENDERED_TITLE = "公司介绍";
const entryDetailModel = loadEntryDetailModel();

export const DEFAULT_CORE_SECTIONS = Array.from(entryDetailModel.getCompanyDetailCoreSections());

export function evaluateCompanyDetailApiSections(entry = {}, options = {}) {
  const expectedSections = options.expectedSections || DEFAULT_CORE_SECTIONS;
  const companyIntro = String(entry?.companyIntro || "").trim();
  const failures = [];
  const coverage = expectedSections.map((section) => sectionCoverage(entry, section));
  const missingSections = coverage.filter((item) => !item.present).map((item) => item.section);
  const presentSections = coverage.filter((item) => item.present).map((item) => item.section);

  if (entry?.type !== "公司") failures.push(`unexpected type: ${entry?.type || "missing"}`);
  if (!String(entry?.id || "").trim()) failures.push("entry id is missing");
  if (!presentSections.length) failures.push("no company detail core sections found");
  if (options.requireAll && missingSections.length) failures.push(`missing company detail sections: ${missingSections.join(", ")}`);
  if (/正在加载|后端未连接/.test(companyIntro)) failures.push("company intro contains loading or error text");

  return {
    ok: failures.length === 0,
    failures,
    expectedSections,
    requireAll: Boolean(options.requireAll),
    missingSections,
    presentSections,
    emptySections: coverage.filter((item) => item.present && !item.hasUsableContent).map((item) => item.section),
    introCoveredSections: coverage.filter((item) => item.introCovered).map((item) => item.section)
  };
}

export function evaluateCompanyDetailDomSnapshot(snapshot = {}, entry = {}, options = {}) {
  const expectedSections = options.expectedSections || DEFAULT_CORE_SECTIONS;
  const expectedRendered = expectedRenderedSections(entry, expectedSections);
  const headings = new Set((snapshot.headings || []).map(normalizeComparableText));
  const leadText = normalizeComparableText(snapshot.leadText || "");
  const pageText = normalizeComparableText(snapshot.pageText || "");
  const failures = [];

  if (!snapshot.detailFound) failures.push("entry detail root not found");
  if (snapshot.loading) failures.push("entry detail still shows loading text");
  if (snapshot.backendDisconnected) failures.push("entry detail reports backend disconnected");
  for (const title of expectedRendered.headings) {
    if (!headings.has(normalizeComparableText(title))) failures.push(`rendered section heading missing: ${title}`);
  }
  for (const section of expectedRendered.introModules) {
    if (!leadText.includes(normalizeComparableText(section)) && !pageText.includes(normalizeComparableText(section))) {
      failures.push(`company intro covered section text missing: ${section}`);
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    expectedRendered,
    ...snapshot
  };
}

export function expectedRenderedSections(entry = {}, expectedSections = DEFAULT_CORE_SECTIONS) {
  const headings = [];
  const introModules = [];
  const hasCompanyIntro = Boolean(String(entry?.companyIntro || "").trim());
  for (const section of expectedSections) {
    const coverage = sectionCoverage(entry, section);
    if (!coverage.hasUsableContent) continue;
    if (section === "公司简介" && hasCompanyIntro) {
      headings.push(COMPANY_INTRO_RENDERED_TITLE);
      continue;
    }
    if (coverage.introCovered) {
      headings.push(COMPANY_INTRO_RENDERED_TITLE);
      introModules.push(section);
      continue;
    }
    headings.push(section);
  }
  return {
    headings: unique(headings),
    introModules: unique(introModules)
  };
}

function sectionCoverage(entry = {}, section = "") {
  const sections = entry?.sections || {};
  const hasSectionKey = Object.prototype.hasOwnProperty.call(sections, section);
  const sectionText = String(sections[section] || "").trim();
  const formattedValue = entry?.formattedSections?.[section];
  const hasFormattedValue = Boolean(formattedValue && Object.keys(formattedValue || {}).length);
  const introCovered = isCoveredByCompanyIntro(entry?.companyIntro, section);
  const hasUsableContent = hasUsableSectionText(sectionText) || hasFormattedValue || introCovered;
  return {
    section,
    present: hasSectionKey || hasFormattedValue || introCovered,
    hasSectionKey,
    hasUsableContent,
    introCovered
  };
}

function isCoveredByCompanyIntro(companyIntro = "", section = "") {
  const title = String(section || "").trim();
  const text = String(companyIntro || "").trim();
  if (!text) return false;
  if (title === "公司简介") return Boolean(text);
  return entryDetailModel.isCompanyIntroSectionCovered(text, title);
}

function hasUsableSectionText(value = "") {
  const text = String(value || "").trim();
  if (!text) return false;
  return !entryDetailModel.isPlaceholderOnlySection(text);
}

function loadEntryDetailModel() {
  const rootPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const orderPath = path.join(rootPath, "shared/company-detail-section-order.js");
  const responsibilityPath = path.join(rootPath, "shared/company-section-responsibility.js");
  const projectionPath = path.join(rootPath, "shared/company-detail-section-projection.js");
  const modelPath = path.join(rootPath, "entry/entry-detail-model.js");
  const context = {};
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(orderPath, "utf8"), context, { filename: orderPath });
  vm.runInContext(fs.readFileSync(responsibilityPath, "utf8"), context, { filename: responsibilityPath });
  vm.runInContext(fs.readFileSync(projectionPath, "utf8"), context, { filename: projectionPath });
  vm.runInContext(fs.readFileSync(modelPath, "utf8"), context, { filename: modelPath });
  return context.window.WikiEntryDetailModel;
}

function normalizeComparableText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function unique(values = []) {
  return Array.from(new Set(values));
}
