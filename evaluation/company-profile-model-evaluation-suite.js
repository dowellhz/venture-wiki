"use strict";

const { evaluateContentQualityCase } = require("../quality/content-quality-case-runner.js");
const { stableFingerprint, summarizeUsage } = require("./model-evaluation-workbench.js");

function createCompanyProfileModelEvaluationSuite({
  cases = [],
  analyzeMaterial,
  evaluateOutput = evaluateContentQualityCase
} = {}) {
  if (typeof analyzeMaterial !== "function") throw new Error("Company profile model evaluation requires analyzeMaterial()");
  return {
    id: "company-profile-live",
    async run({ iteration = 1 } = {}) {
      const results = [];
      for (const caseDef of cases) {
        const auditEvents = [];
        const progressEvents = [];
        const output = await analyzeMaterial(caseDef.material || {}, {
          iteration,
          recordAuditEvent: (type, detail) => auditEvents.push({ type, detail }),
          reportProgress: (event) => progressEvents.push(event)
        });
        const evaluated = evaluateOutput(caseDef, output);
        results.push({
          caseId: caseDef.id,
          passed: evaluated.passed,
          score: evaluated.score,
          failures: evaluated.failures,
          metrics: {
            checkCount: evaluated.total,
            failedCheckCount: evaluated.failedCount,
            progressEventCount: progressEvents.length,
            engine: output?.engine || "unknown"
          },
          usage: usageFromAuditEvents(auditEvents),
          tools: toolsFromAuditEvents(auditEvents),
          outputFingerprint: stableFingerprint(selectProfileOutput(output))
        });
      }
      return { ok: results.every((result) => result.passed), results };
    }
  };
}

function usageFromAuditEvents(events = []) {
  return summarizeUsage(events
    .filter((event) => event.type === "model.token_usage")
    .map((event) => event.detail));
}

function toolsFromAuditEvents(events = []) {
  const toolEvents = events.filter((event) => /(?:tool|search|crawl|fetch)/i.test(String(event.type || "")));
  return {
    calls: toolEvents.length,
    errors: toolEvents.filter((event) => /(?:fail|error|timeout)/i.test(String(event.type || ""))).length
  };
}

function selectProfileOutput(output = {}) {
  return {
    title: output.title || "",
    type: output.type || "",
    summary: output.summary || "",
    companyIntro: output.companyIntro || "",
    sections: output.sections || {},
    formattedSections: output.formattedSections || {},
    confidence: output.confidence || "",
    engine: output.engine || ""
  };
}

module.exports = {
  createCompanyProfileModelEvaluationSuite,
  selectProfileOutput,
  toolsFromAuditEvents,
  usageFromAuditEvents
};
