"use strict";

const { createNodeFileStorage } = require("../shared/node-file-storage.js");
const { createHash } = require("node:crypto");
const { normalizeDateWindow } = require("./weekly-financing-data-service.js");
const { normalizeReportVariant, regionForVariant } = require("./weekly-financing-region.js");

function resolveWindow(options = {}) {
  if (options.week) {
    const week = parseIsoWeek(String(options.week));
    if (week) return normalizeDateWindow({ from: week.from, to: week.to });
  }
  return normalizeDateWindow({ from: options.from || "", to: options.to || "", now: parseNow(options.now) });
}

function digestPaths(outputDir, storage = createNodeFileStorage()) {
  return {
    digest: storage.join(outputDir, "digest.json"),
    events: storage.join(outputDir, "events.json"),
    topicClassifications: storage.join(outputDir, "topic-classifications.json"),
    reportManifest: storage.join(outputDir, "report-manifest.json"),
    investmentThemes: storage.join(outputDir, "investment-themes.json"),
    industryResearchSnapshot: storage.join(outputDir, "industry-research-snapshot.json"),
    emailMarkdown: storage.join(outputDir, "email.md"),
    emailHtml: storage.join(outputDir, "email.html"),
    emailSummaryMarkdown: storage.join(outputDir, "email-summary.md"),
    emailSummaryHtml: storage.join(outputDir, "email-summary.html"),
    digestPdf: storage.join(outputDir, "weekly-financing-digest.pdf"),
    emailResult: storage.join(outputDir, "email-result.json"),
    researchPrompt: storage.join(outputDir, "research-prompt.md"),
    researchRawReport: storage.join(outputDir, "research-report.raw.md"),
    researchRawSources: storage.join(outputDir, "research-sources.raw.json"),
    researchRawResult: storage.join(outputDir, "research-result.raw.json"),
    researchReport: storage.join(outputDir, "research-report.md"),
    researchSources: storage.join(outputDir, "research-sources.json"),
    researchResult: storage.join(outputDir, "research-result.json"),
    researchCheckpoint: storage.join(outputDir, "research-checkpoint.json"),
    researchTrace: storage.join(outputDir, "research-trace.json")
  };
}

function createResearchInputRevision(digest = {}, prompt = "", researchRunKey = "") {
  const stableRunKey = String(researchRunKey || "").trim();
  return createHash("sha256").update(JSON.stringify({
    id: digest.id || "",
    from: digest.from || "",
    to: digest.to || "",
    variant: digest.variant || "",
    ...(stableRunKey
      ? { researchRunKey: stableRunKey }
      : { prompt: String(prompt || "") })
  })).digest("hex");
}

async function writeDigest(filePath, digest, emailState, researchState, storage = createNodeFileStorage()) {
  await storage.writeJson(filePath, {
    ...digest,
    email: emailState,
    research: researchState
  });
}

function researchStateFromResult(result = {}, outputDir = "", storage = createNodeFileStorage()) {
  return {
    status: result.status || (result.ok ? "completed" : "failed"),
    threadId: result.threadId || "",
    assistantId: result.assistantId || "",
    sourceCount: result.sourceCount || 0,
    isolatedEntities: result.isolatedEntities || [],
    quality: result.quality || null,
    error: result.error || "",
    skipped: Boolean(result.skipped),
    reportPath: result.report ? storage.join(outputDir, "research-report.md") : ""
  };
}

function emailStateFromResult(result = {}, digest = {}, test = false) {
  return {
    subject: test ? `[TEST] ${digest.subject}` : digest.subject,
    status: result.status || (result.ok ? "sent" : "failed"),
    recipients: result.recipients || [],
    provider: result.provider || "",
    sentAt: result.sentAt || "",
    attachments: result.attachments || [],
    skipped: Boolean(result.skipped),
    error: result.error || ""
  };
}

function compactResearchResult(result = {}) {
  return {
    ok: result.ok,
    status: result.status,
    threadId: result.threadId || "",
    assistantId: result.assistantId || "",
    sourceCount: result.sourceCount || 0,
    isolatedEntities: result.isolatedEntities || [],
    quality: result.quality,
    error: result.error || "",
    startedAt: result.startedAt || "",
    completedAt: result.completedAt || ""
  };
}

function countDigestEvents(digest = {}) {
  return (Array.isArray(digest.cnEvents) ? digest.cnEvents.length : 0)
    + (Array.isArray(digest.overseasEvents) ? digest.overseasEvents.length : 0);
}

function parseIsoWeek(value = "") {
  const match = String(value || "").trim().match(/^(\d{4})-W(\d{1,2})$/i);
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) return null;
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4.getTime() - (day - 1) * 24 * 60 * 60 * 1000 + (week - 1) * 7 * 24 * 60 * 60 * 1000);
  const sunday = new Date(monday.getTime() + 6 * 24 * 60 * 60 * 1000);
  return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10) };
}

function parseNow(value) {
  if (value instanceof Date) return value;
  const date = value ? new Date(value) : new Date();
  return Number.isFinite(date.getTime()) ? date : new Date();
}

function hasHardFailure(...results) {
  return results.some((result) => result && !result.ok && !result.skipped);
}

function firstHardFailure(...results) {
  return results.find((result) => result && !result.ok && !result.skipped) || null;
}

module.exports = {
  resolveWindow,
  createResearchInputRevision,
  digestPaths,
  writeDigest,
  researchStateFromResult,
  emailStateFromResult,
  compactResearchResult,
  countDigestEvents,
  normalizeReportVariant,
  parseNow,
  regionForVariant,
  hasHardFailure,
  firstHardFailure
};
