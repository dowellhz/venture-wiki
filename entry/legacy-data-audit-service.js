"use strict";

const { createLegacyDataBundleReader } = require("./legacy-data-batch-reader.js");

function createLegacyDataAuditService({ domainOrder, getDomainHandler, summarize, isSummaryOk, normalizeFailOn, compactResult }) {
  async function run(store, options = {}) {
    const domain = String(options.domain || domainOrder[0]);
    if (domain !== "all") return compactResult(await runDomain(store, domain, options), options.summaryOnly);

    const domains = [];
    for (const item of domainOrder) domains.push(await runDomain(store, item, options));
    const issues = domains.flatMap((item) => item.issues || []);
    const repairs = domains.flatMap((item) => item.repairs || []);
    const summary = summarize(issues, repairs);
    return compactResult({
      ok: isSummaryOk(summary, options.failOn),
      domain,
      failOn: normalizeFailOn(options.failOn),
      checked: domains.reduce((sum, item) => sum + item.checked, 0),
      summary,
      domains,
      issues,
      repairs
    }, options.summaryOnly);
  }

  async function runDomain(store, domain, options) {
    const handler = getDomainHandler(domain);
    const targetIds = options.entryIds?.length && handler.usesEntryIds !== false
      ? options.entryIds
      : await handler.findTargetIds(store, options);
    const issues = [];
    const repairs = [];
    const entries = [];
    const readBundle = await createLegacyDataBundleReader({ store, handler, targetIds });
    for (const targetId of targetIds) {
      const bundle = await readBundle(targetId);
      const analysis = handler.analyze(bundle, { entryId: targetId });
      issues.push(...analysis.issues);
      repairs.push(...analysis.repairs);
      entries.push(handler.entrySummary(bundle, analysis, targetId));
    }
    const summary = summarize(issues, repairs);
    return {
      ok: isSummaryOk(summary, options.failOn),
      domain,
      failOn: normalizeFailOn(options.failOn),
      checked: targetIds.length,
      summary,
      entries,
      issues,
      repairs
    };
  }

  return { run };
}

module.exports = { createLegacyDataAuditService };
