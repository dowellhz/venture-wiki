"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const {
  buildCompanyInvestmentFieldSync
} = require("./company-investment-field-sync-service.js");

const ISSUE_182_RECOVERY_COMPANIES = Object.freeze([
  "光年探索",
  "昉擎科技",
  "凯莱英生物",
  "蓝凌星通",
  "道达智能",
  "西湖心辰"
]);

function createCompanyDirectoryClassificationHistoryRecoveryService({
  readEntriesByNames,
  listEntryVersions,
  getEntryVersion,
  readTaxonomy,
  applyClassification,
  rebuildDirectoryCategories,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function recover({ companyNames = ISSUE_182_RECOVERY_COMPANIES, actor = "Issue #182 分类历史恢复" } = {}) {
    const taxonomy = await readTaxonomy?.() || [];
    const entries = await readEntriesByNames?.(companyNames) || [];
    const byTitle = new Map(entries.map((entry) => [String(entry.title || "").trim(), entry]));
    const results = [];
    for (const title of companyNames) {
      const entry = byTitle.get(title);
      if (!entry) {
        results.push({ ok: false, title, status: "entry_not_found" });
        continue;
      }
      const current = normalizeCompanyDirectoryClassification(
        entry.directoryCategoryClassification,
        entry,
        taxonomy
      );
      if (current?.categories?.length) {
        results.push({ ok: true, title, entryId: entry.id, status: "already_current" });
        continue;
      }
      const historical = await findLatestHistoricalClassification(entry, taxonomy, {
        listEntryVersions,
        getEntryVersion
      });
      if (!historical) {
        results.push({ ok: false, title, entryId: entry.id, status: "classification_not_found" });
        continue;
      }
      const sync = buildCompanyInvestmentFieldSync({
        ...entry,
        directoryCategoryClassification: historical.classification
      }, taxonomy);
      if (!sync) {
        results.push({ ok: false, title, entryId: entry.id, status: "classification_invalid" });
        continue;
      }
      const applied = await applyClassification?.({
        entryId: entry.id,
        expectedRevision: entry.entryRevision,
        classification: historical.classification,
        investmentField: sync.investmentField,
        actor,
        reason: "Issue #182 恢复历史权威目录分类",
        source: "issue_182_directory_classification_recovery",
        auditType: "company.directory_category_classification.history_restored"
      });
      results.push({
        ok: applied?.ok === true,
        title,
        entryId: entry.id,
        status: applied?.ok === true ? "restored" : "write_failed",
        historicalVersionId: historical.versionId,
        rollbackVersionId: applied?.versionId || "",
        categories: historical.classification.categories,
        error: applied?.ok === true ? "" : (applied?.error || "write failed")
      });
    }
    if (results.some((item) => item.status === "restored")) await rebuildDirectoryCategories?.();
    await audit.record("company.directory_category_classification.history_recovery", {
      actor,
      requested: companyNames.length,
      restored: results.filter((item) => item.status === "restored").length,
      failed: results.filter((item) => !item.ok).length,
      results
    }).catch(() => {});
    const failed = results.filter((item) => !item.ok);
    return failed.length
      ? Result.fail("Some company classifications could not be recovered", { results })
      : Result.ok({ results, restored: results.filter((item) => item.status === "restored").length });
  }

  return { recover };
}

async function findLatestHistoricalClassification(entry, taxonomy, { listEntryVersions, getEntryVersion } = {}) {
  let offset = 0;
  do {
    const page = await listEntryVersions?.(entry.id, { limit: 100, offset }) || {};
    for (const item of page.versions || []) {
      const version = await getEntryVersion?.(item.id);
      const raw = version?.snapshot?.directoryCategoryClassification;
      if (!raw || !["ai", "manual"].includes(raw.method)) continue;
      const classification = normalizeCompanyDirectoryClassification(raw, entry, taxonomy, {
        refreshSignatures: true
      });
      if (classification?.categories?.length) {
        return { versionId: item.id, versionNo: item.versionNo, classification };
      }
    }
    offset += (page.versions || []).length;
    if (!page.hasMore || !(page.versions || []).length) break;
  } while (offset < Number.MAX_SAFE_INTEGER);
  return null;
}

module.exports = {
  ISSUE_182_RECOVERY_COMPANIES,
  createCompanyDirectoryClassificationHistoryRecoveryService,
  findLatestHistoricalClassification
};
