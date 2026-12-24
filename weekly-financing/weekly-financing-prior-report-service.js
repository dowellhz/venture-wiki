"use strict";

const { Result } = require("../shared/result.js");
const { normalizeReportVariant } = require("./weekly-financing-region.js");

function createWeeklyFinancingPriorReportService({ storage, dataDir } = {}) {
  async function loadPriorContext({ variant = "compare", from = "", outputDir = "" } = {}) {
    if (!storage?.listDirectories || !storage?.readJson) {
      return Result.ok({ context: unavailableContext("历史周报存储不可用") });
    }
    try {
      const directories = await storage.listDirectories(dataDir, 100);
      const candidates = [];
      for (const directory of directories) {
        if (samePath(directory.path, outputDir)) continue;
        const digest = await storage.readJson(storage.join(directory.path, "digest.json"), null);
        if (!isPriorComparableDigest(digest, { variant, from })) continue;
        candidates.push({ directory, digest });
      }
      candidates.sort((left, right) => String(right.digest.to || "").localeCompare(String(left.digest.to || "")));
      const prior = candidates[0];
      if (!prior) return Result.ok({ context: unavailableContext("没有找到上一期同类周报") });
      const report = storage.readText
        ? await storage.readText(storage.join(prior.directory.path, "research-report.md"), "")
        : "";
      return Result.ok({
        context: projectPriorContext(
          prior.digest,
          report,
          candidates.slice(0, 12).map((candidate) => candidate.digest)
        )
      });
    } catch (error) {
      return Result.fail(error, { context: unavailableContext("读取上一期周报失败") });
    }
  }

  return { loadPriorContext };
}

function isPriorComparableDigest(digest, { variant, from }) {
  if (!digest || typeof digest !== "object") return false;
  if (normalizeReportVariant(digest.variant || digest.reportPeriod?.variant) !== normalizeReportVariant(variant)) return false;
  if (digest.reportPeriod?.kind && digest.reportPeriod.kind !== "weekly") return false;
  return Boolean(digest.to && from && String(digest.to) < String(from));
}

function projectPriorContext(digest = {}, report = "", historicalDigests = []) {
  const themes = Array.isArray(digest.investmentThemes?.themes)
    ? digest.investmentThemes.themes.slice(0, 8).map(projectTheme)
    : [];
  return {
    available: true,
    digestId: digest.id || "",
    from: digest.from || "",
    to: digest.to || "",
    themes,
    history: projectThemeHistory(historicalDigests.length ? historicalDigests : [digest]),
    reportExcerpt: extractInvestmentSections(report),
    warning: ""
  };
}

function projectThemeHistory(digests = []) {
  return digests.slice(0, 12).map((digest) => ({
    digestId: digest.id || "",
    from: digest.from || "",
    to: digest.to || "",
    themes: Array.isArray(digest.investmentThemes?.themes)
      ? digest.investmentThemes.themes.slice(0, 8).map(projectTheme)
      : []
  }));
}

function projectTheme(theme = {}) {
  return {
    id: theme.id || "",
    name: theme.name || "",
    thesis: theme.oneSentenceThesis || theme.trendInterpretation || theme.interpretation || "",
    confidence: Number(theme.confidence || 0),
    maturity: theme.maturity || "",
    companyNames: Array.isArray(theme.companyNames) ? theme.companyNames.slice(0, 8) : [],
    counterEvidence: Array.isArray(theme.counterEvidence) ? theme.counterEvidence.slice(0, 5) : [],
    invalidationConditions: Array.isArray(theme.invalidationConditions) ? theme.invalidationConditions.slice(0, 5) : []
  };
}

function extractInvestmentSections(report = "") {
  const text = String(report || "").replace(/\r/g, "");
  const preferred = [
    "本周核心行业判断",
    "本周核心资本信号",
    "行业阶段与关键变量",
    "资本流向与结构变化",
    "行业机会地图",
    "反向证据与证伪指标",
    "反向证据与证伪条件",
    "投资判断跟踪器",
    "本周投资简报",
    "投资含义与反向证据",
    "摘要"
  ];
  return preferred.flatMap((heading) => {
    const body = extractTopLevelSection(text, heading);
    return body ? [`# ${heading}\n${body}`] : [];
  }).join("\n\n").slice(0, 8000);
}

function extractTopLevelSection(report = "", heading = "") {
  const lines = String(report || "").split("\n");
  const start = lines.findIndex((line) => line.trim() === `# ${heading}`);
  if (start < 0) return "";
  const endOffset = lines.slice(start + 1).findIndex((line) => /^#\s+/.test(line));
  const end = endOffset < 0 ? lines.length : start + 1 + endOffset;
  return lines.slice(start + 1, end).join("\n").trim();
}

function unavailableContext(warning) {
  return {
    available: false,
    digestId: "",
    from: "",
    to: "",
    themes: [],
    history: [],
    reportExcerpt: "",
    warning
  };
}

function samePath(left = "", right = "") {
  return Boolean(left && right && String(left).replace(/\/+$/u, "") === String(right).replace(/\/+$/u, ""));
}

module.exports = {
  createWeeklyFinancingPriorReportService,
  extractInvestmentSections,
  isPriorComparableDigest,
  projectPriorContext,
  projectThemeHistory
};
