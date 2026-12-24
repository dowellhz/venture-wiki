#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";
import entryContentStoreModule from "../entry/entry-content-store.js";
import postgresRuntimeDataAccessModule from "../storage/data-access/postgres-runtime-data-access.js";
import entryLegacyNormalizerModule from "../entry/entry-legacy-normalizer.js";
import reportLegacyNormalizerModule from "../report/report-entry-legacy-normalizer.js";
import sourceLinkLegacyNormalizerModule from "../entry/source-link-legacy-normalizer.js";
import legacyJobStateNormalizerModule from "../storage/jobs/legacy-job-state-normalizer.js";
import personDerivedLegacyNormalizerModule from "../person/person-derived-legacy-normalizer.js";
import companyProfileLegacyNormalizerModule from "../company/company-profile-legacy-normalizer.js";
import companyEvidenceServiceModule from "../shared-company/company-evidence-service.js";
import legacyDataAuditServiceModule from "../entry/legacy-data-audit-service.js";
import {
  compactAuditResult,
  createIssue,
  defaultEntrySummary,
  isAuditSummaryOk,
  normalizeFailOn,
  parseArgs,
  prefixEntryId,
  summarizeIssuesAndRepairs
} from "./audit-legacy-data-helpers.mjs";
const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile, getRuntimeEnvValue } = runtimeConfig;
const { createEntryContentStore } = entryContentStoreModule;
const { createPostgresLegacyDataAuditRuntimeStorage } = postgresRuntimeDataAccessModule;
const { createLegacyDataAuditService } = legacyDataAuditServiceModule;
const { LEGACY_ISSUE_SEVERITIES, normalizeLegacyEntry } = entryLegacyNormalizerModule;
const { normalizeLegacyReportEntry } = reportLegacyNormalizerModule;
const { normalizeSourceLinkBundle } = sourceLinkLegacyNormalizerModule;
const { normalizeLegacyJobState } = legacyJobStateNormalizerModule;
const { normalizePersonDerivedEntry } = personDerivedLegacyNormalizerModule;
const { normalizeCompanyProfileEntry } = companyProfileLegacyNormalizerModule;
const { createCompanyEvidenceService } = companyEvidenceServiceModule;
const DEFAULT_DOMAIN = "report-entry";
export const LEGACY_DATA_DOMAIN_ORDER = Object.freeze([
  "report-entry",
  "source-link",
  "legacy-job-state",
  "person-derived",
  "company-profile"
]);
export { parseArgs } from "./audit-legacy-data-helpers.mjs";
export async function runLegacyDataAudit(options = {}) {
  const domain = String(options.domain || DEFAULT_DOMAIN);
  const ownsStore = !options.store;
  const storeFactory = options.storeFactory || createDefaultLegacyDataAuditStore;
  const store = options.store || await storeFactory();
  try {
    return await createLegacyDataAuditService({
      domainOrder: LEGACY_DATA_DOMAIN_ORDER,
      getDomainHandler: getLegacyDataAuditDomainHandler,
      summarize: summarizeIssuesAndRepairs,
      isSummaryOk: isAuditSummaryOk,
      normalizeFailOn,
      compactResult: compactAuditResult
    }).run(store, { ...options, domain });
  } finally {
    if (ownsStore) await store.close?.();
  }
}
export function getLegacyDataAuditDomainHandler(domain = DEFAULT_DOMAIN, deps = {}) {
  const companyEvidenceService = deps.companyEvidenceService || createCompanyEvidenceService();
  const handlers = {
    "report-entry": {
      findTargetIds: (store, options) => store.findLegacyReportEntryCandidates({ limit: options.limit, entryIds: options.entryIds }),
      readBundle: (store, entryId) => store.readReportEntryAuditBundle(entryId),
      analyze: analyzeLegacyReportEntryBundle,
      entrySummary: defaultEntrySummary
    },
    "source-link": {
      findTargetIds: (store, options) => store.findSourceLinkCandidates({ limit: options.limit, entryIds: options.entryIds }),
      readBundle: (store, entryId) => store.readSourceLinkAuditBundle(entryId),
      readBundles: (store, entryIds) => typeof store.readSourceLinkAuditBundles === "function"
        ? store.readSourceLinkAuditBundles(entryIds)
        : null,
      analyze: analyzeSourceLinkBundle,
      entrySummary: defaultEntrySummary
    },
    "legacy-job-state": {
      usesEntryIds: false,
      findTargetIds: () => ["wiki_app_state.jobs"],
      readBundle: (store) => store.readLegacyJobStateBundle(),
      analyze: analyzeLegacyJobStateBundle,
      entrySummary: (_bundle, analysis, targetId) => ({
        entryId: targetId,
        title: "wiki_app_state.jobs",
        type: "legacy-job-state",
        issueCount: analysis.issues.length,
        repairCount: analysis.repairs.length
      })
    },
    "person-derived": {
      findTargetIds: (store, options) => store.findPersonDerivedCandidates({ limit: options.limit, entryIds: options.entryIds }),
      readBundle: (store, entryId) => store.readPersonDerivedAuditBundle(entryId),
      analyze: analyzePersonDerivedBundle,
      entrySummary: defaultEntrySummary
    },
    "company-profile": {
      findTargetIds: (store, options) => store.findCompanyProfileCandidates({ limit: options.limit, entryIds: options.entryIds }),
      readBundle: (store, entryId) => store.readCompanyProfileAuditBundle(entryId),
      readBundles: (store, entryIds) => typeof store.readCompanyProfileAuditBundles === "function"
        ? store.readCompanyProfileAuditBundles(entryIds)
        : null,
      analyze: (bundle, context) => analyzeCompanyProfileBundle(bundle, { ...context, companyEvidenceService }),
      entrySummary: defaultEntrySummary
    }
  };
  const handler = handlers[domain];
  if (!handler) throw new Error(`Unsupported legacy data audit domain: ${domain}`);
  return handler;
}
export function analyzeLegacyReportEntryBundle(bundle, { entryId = "" } = {}) {
  if (!bundle?.entry) {
    return {
      entryId,
      value: null,
      issues: [createIssue({
        entryId,
        code: "entry.record.missing",
        severity: LEGACY_ISSUE_SEVERITIES.BLOCKING,
        message: "Entry record was not found."
      })],
      repairs: []
    };
  }
  const report = bundle.report || null;
  const refs = bundle.refs || {};
  const reportContent = refs.reportContent || {};
  const entryContent = refs.entryContent || {};
  const reportBody = reportContent.body || entryContent.body || "";
  const entryPrecheck = normalizeLegacyEntry(bundle.entry, { industryReport: report });
  const reportResult = report
    ? normalizeLegacyReportEntry(entryPrecheck.value, report, {
      reportBody,
      reportRefBroken: Boolean(report.reportRef && reportContent.error),
      reportRefError: reportContent.error || ""
    })
    : { value: entryPrecheck.value, repairs: [], issues: shouldRequireReportRecord(entryPrecheck.value) ? [createIssue({
      entryId: bundle.entry.id || entryId,
      code: "report.record.missing",
      severity: LEGACY_ISSUE_SEVERITIES.BLOCKING,
      message: "Legacy report entry has no wiki_industry_reports record."
    })] : [] };
  const entryResult = normalizeLegacyEntry(reportResult.value, { industryReport: report });
  const issues = [
    ...prefixEntryId(entryPrecheck.issues, bundle.entry.id || entryId),
    ...prefixEntryId(reportResult.issues, bundle.entry.id || entryId),
    ...prefixEntryId(entryResult.issues, bundle.entry.id || entryId),
    ...analyzeRefConsistency(entryResult.value, report, refs)
  ];
  const repairs = [
    ...prefixEntryId(entryPrecheck.repairs, bundle.entry.id || entryId),
    ...prefixEntryId(reportResult.repairs, bundle.entry.id || entryId),
    ...prefixEntryId(entryResult.repairs, bundle.entry.id || entryId)
  ];
  return { entryId: bundle.entry.id || entryId, value: entryResult.value, issues, repairs };
}
function shouldRequireReportRecord(entry = {}) {
  if (entry?.type !== "速递") return true;
  if (String(entry.companyIntro || "").trim()) return false;
  return true;
}
function analyzeSourceLinkBundle(bundle, { entryId = "" } = {}) {
  const result = normalizeSourceLinkBundle(bundle);
  const id = bundle?.entry?.id || entryId;
  return { entryId: id, value: result.value, entryPatch: result.entryPatch, sourcePatches: result.sourcePatches, issues: prefixEntryId(result.issues, id), repairs: prefixEntryId(result.repairs, id) };
}
function analyzeLegacyJobStateBundle(bundle, { entryId = "wiki_app_state.jobs" } = {}) {
  const result = normalizeLegacyJobState(bundle);
  return { entryId, value: result.value, patch: result.patch, issues: prefixEntryId(result.issues, entryId), repairs: prefixEntryId(result.repairs, entryId) };
}
function analyzePersonDerivedBundle(bundle, { entryId = "" } = {}) {
  const result = normalizePersonDerivedEntry(bundle?.entry || null);
  const id = bundle?.entry?.id || entryId;
  return { entryId: id, value: result.value, patch: result.patch, issues: prefixEntryId(result.issues, id), repairs: prefixEntryId(result.repairs, id) };
}
function analyzeCompanyProfileBundle(bundle, { entryId = "", companyEvidenceService = null } = {}) {
  const entry = bundle?.entry || null;
  const refreshedFieldEvidence = companyEvidenceService?.refreshCompanyNameFieldEvidence(entry, bundle?.sources || []);
  const result = normalizeCompanyProfileEntry(entry, { refreshedFieldEvidence });
  const id = bundle?.entry?.id || entryId;
  return { entryId: id, value: result.value, patch: result.patch, issues: prefixEntryId(result.issues, id), repairs: prefixEntryId(result.repairs, id) };
}
function analyzeRefConsistency(entry = {}, report = null, refs = {}) {
  const issues = [];
  if (!report) return issues;
  if (entry.companyIntroRef && refs.entryContent?.error) {
    issues.push(createIssue({
      entryId: entry.id,
      code: "entry.content.ref_broken",
      severity: LEGACY_ISSUE_SEVERITIES.BLOCKING,
      path: "companyIntroRef",
      message: refs.entryContent.error,
      source: "wiki_entries.data.companyIntroRef"
    }));
  }
  const actualReportBytes = Number(refs.reportContent?.bytes || 0);
  if (actualReportBytes > 0 && Number(report.reportBytes || 0) > 0 && actualReportBytes !== Number(report.reportBytes || 0)) {
    issues.push(createIssue({
      entryId: entry.id,
      code: "report.bytes.mismatch",
      severity: LEGACY_ISSUE_SEVERITIES.REPAIRABLE,
      path: "reportBytes",
      message: "Report bytes does not match content object bytes.",
      source: "wiki_industry_reports.report_bytes"
    }));
  }
  return issues;
}
export async function createDefaultLegacyDataAuditStore() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  await loadEnvFile(path.join(repoRoot, ".env"));
  const dataDir = getRuntimeEnvValue("WIKI_DATA_DIR") || path.join(repoRoot, "data");
  const entryContentStore = createEntryContentStore({ dataDir });
  const store = createPostgresLegacyDataAuditRuntimeStorage({ entryContentStore });
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  return store;
}
async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runLegacyDataAudit(options);
  writeJson(result);
  if (options.strict && !result.ok) process.exitCode = 1;
}
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
