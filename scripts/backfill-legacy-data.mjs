#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import {
  LEGACY_DATA_DOMAIN_ORDER,
  createDefaultLegacyDataAuditStore,
  getLegacyDataAuditDomainHandler,
  runLegacyDataAudit
} from "./audit-legacy-data.mjs";
import legacyDataBatchReaderModule from "../entry/legacy-data-batch-reader.js";
import {
  buildDomainBackfillPlan,
  compactBackfillResult,
  evaluateBackfillApplyGuard,
  hasBackfillPatch,
  parseArgs
} from "./backfill-legacy-data-helpers.mjs";
const { writeJson, writeStderr } = cliOutput;
const { createLegacyDataBundleReader } = legacyDataBatchReaderModule;
const DEFAULT_DOMAIN = "report-entry";
export { buildReportEntryBackfillPlan, evaluateBackfillApplyGuard, parseArgs } from "./backfill-legacy-data-helpers.mjs";

export async function runLegacyDataBackfill(options = {}) {
  const domain = String(options.domain || DEFAULT_DOMAIN);
  const ownsStore = !options.store;
  const store = options.store || await createDefaultLegacyDataAuditStore();
  try {
    if (domain === "all") {
      const domains = [];
      for (const item of LEGACY_DATA_DOMAIN_ORDER) domains.push(await runSingleDomainBackfill(store, item, options));
      return compactBackfillResult({
        ok: domains.every((item) => item.ok),
        domain,
        apply: Boolean(options.apply),
        backupNote: options.backupNote || "",
        checked: domains.reduce((sum, item) => sum + item.checked, 0),
        planned: domains.reduce((sum, item) => sum + item.planned, 0),
        changed: domains.reduce((sum, item) => sum + item.changed, 0),
        domains
      }, options.summaryOnly);
    }
    return compactBackfillResult(await runSingleDomainBackfill(store, domain, options), options.summaryOnly);
  } finally {
    if (ownsStore) await store.close?.();
  }
}

async function runSingleDomainBackfill(store, domain, options = {}) {
  const applyGuard = evaluateBackfillApplyGuard(domain, options);
  if (!applyGuard.ok) {
    return compactBackfillResult({
      ok: false,
      domain,
      apply: Boolean(options.apply),
      backupNote: options.backupNote || "",
      checked: 0,
      planned: 0,
      changed: 0,
      entries: [],
      error: applyGuard.error,
      lifecycleStatus: applyGuard.lifecycleStatus
    }, options.summaryOnly);
  }
  const handler = getLegacyDataAuditDomainHandler(domain);
  const targetIds = options.entryIds?.length && handler.usesEntryIds !== false
    ? options.entryIds
    : await handler.findTargetIds(store, options);
  const entries = [];
  const issues = [];
  let planned = 0;
  let changed = 0;
  const readBundle = await createLegacyDataBundleReader({ store, handler, targetIds });
  for (const targetId of targetIds) {
    const bundle = await readBundle(targetId);
    const analysis = handler.analyze(bundle, { entryId: targetId });
    const plan = buildDomainBackfillPlan(domain, bundle, analysis);
    issues.push(...analysis.issues);
    const canApplyPatch = plan.canApply && hasBackfillPatch(plan.patch);
    if (canApplyPatch) planned += 1;
    if (options.apply && canApplyPatch) {
      await applyDomainBackfill(store, domain, targetId, plan.patch);
      changed += 1;
      const postBundle = await handler.readBundle(store, targetId);
      const postAnalysis = handler.analyze(postBundle, { entryId: targetId });
      entries.push({ ...plan, applied: true, postIssueCount: postAnalysis.issues.length, postRepairCount: postAnalysis.repairs.length });
    } else {
      entries.push({ ...plan, applied: false });
    }
  }
  const result = {
    ok: issues.every((issue) => issue.severity !== "blocking"),
    domain,
    apply: Boolean(options.apply),
    backupNote: options.backupNote || "",
    checked: targetIds.length,
    planned,
    changed,
    entries
  };
  if (options.apply) {
    result.postAudit = await runLegacyDataAudit({ store, domain, entryIds: handler.usesEntryIds === false ? [] : targetIds, summaryOnly: true, failOn: options.failOn });
  }
  return result;
}

async function applyDomainBackfill(store, domain, targetId, patch) {
  if (domain === "report-entry") return store.applyReportEntryBackfill(targetId, patch);
  if (domain === "source-link") return store.applySourceLinkBackfill(targetId, patch);
  if (domain === "legacy-job-state") return store.applyLegacyJobStateBackfill(patch);
  if (domain === "person-derived") return store.applyPersonDerivedBackfill(targetId, patch);
  if (domain === "company-profile") return store.applyCompanyProfileBackfill(targetId, patch);
  throw new Error(`Unsupported legacy data backfill domain: ${domain}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runLegacyDataBackfill(options);
  writeJson(result);
  if (options.apply && !result.ok) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
