import { readFile } from "node:fs/promises";
import legacyGovernanceManifest from "../shared/legacy-data-governance-manifest.js";
import {
  evaluateObservationWindow,
  parseObservationRecords
} from "./legacy-data-governance-record.mjs";
import { countRepairableDebt } from "./audit-legacy-data-helpers.mjs";

const {
  EXIT_GATE_CODES,
  LIFECYCLE_STATUSES,
  getLegacyDataGovernanceDomain,
  listLegacyDataGovernanceDomains
} = legacyGovernanceManifest;

export function parseArgs(argv = [], env = process.env) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) args[key] = "1";
    else {
      args[key] = next;
      index += 1;
    }
  }
  return {
    domain: String(args.domain || env.LEGACY_DATA_GOVERNANCE_DOMAIN || "all"),
    limit: parsePositiveInt(args.limit || env.LEGACY_DATA_GOVERNANCE_LIMIT, 500),
    failOn: normalizeFailOn(args["fail-on"] || env.LEGACY_DATA_GOVERNANCE_FAIL_ON || "blocking"),
    maxRepairable: parseOptionalNonNegativeInt(args["max-repairable"] || env.LEGACY_DATA_GOVERNANCE_MAX_REPAIRABLE),
    exitReadiness: args["exit-readiness"] === "1" || args["exit-readiness"] === true,
    observationFile: String(args["observation-file"] || env.LEGACY_DATA_GOVERNANCE_OBSERVATION_FILE || "").trim(),
    observationWindowDays: parsePositiveInt(args["observation-window-days"] || env.LEGACY_DATA_GOVERNANCE_WINDOW_DAYS, 14),
    observationMinCount: parsePositiveInt(args["observation-min-count"] || env.LEGACY_DATA_GOVERNANCE_MIN_COUNT, 7),
    observationNow: String(args["observation-now"] || env.LEGACY_DATA_GOVERNANCE_OBSERVATION_NOW || "").trim(),
    summaryOnly: args["summary-only"] === "1" || args["summary-only"] === true,
    json: args.json === "1" || args.json === true
  };
}

export function normalizeGovernanceOptions(options = {}) {
  return {
    domain: options.domain || "all",
    limit: parsePositiveInt(options.limit, 500),
    failOn: normalizeFailOn(options.failOn || "blocking"),
    maxRepairable: Number.isFinite(options.maxRepairable) ? options.maxRepairable : null,
    exitReadiness: options.exitReadiness === true,
    observation: options.observation || null,
    observationFile: options.observationFile || "",
    observationWindowDays: parsePositiveInt(options.observationWindowDays, 14),
    observationMinCount: parsePositiveInt(options.observationMinCount, 7),
    observationNow: options.observationNow || "",
    summaryOnly: options.summaryOnly === true
  };
}

export function evaluateLegacyGovernance({ audit = {}, dryRun = {}, options = {} } = {}) {
  const summary = audit.summary || summarizeDomainSummaries(audit.domains);
  const repairableDebt = countRepairableDebt(summary);
  const maxRepairable = Number.isFinite(options.maxRepairable) ? options.maxRepairable : null;
  const debtOverBudget = maxRepairable !== null && repairableDebt > maxRepairable;
  const blockingDebt = Number(summary.blocking || 0);
  const dryRunChanged = readDryRunPlanned(dryRun);
  const ok = Boolean(audit.ok) && Boolean(dryRun.ok !== false) && !debtOverBudget;
  const result = {
    ok,
    domain: audit.domain || dryRun.domain || options.domain || "all",
    limit: options.limit || 0,
    failOn: options.failOn || "blocking",
    checked: Number(audit.checked || 0),
    blockingDebt,
    repairableDebt,
    maxRepairable,
    debtOverBudget,
    dryRunChanged,
    audit: compactAudit(audit),
    backfillDryRun: compactBackfill(dryRun)
  };
  if (options.exitReadiness) {
    result.exitReadiness = buildExitReadiness({
      domain: result.domain,
      audit,
      dryRun,
      observation: options.observation
    });
  }
  if (options.summaryOnly) return result;
  return {
    ...result,
    guidance: buildGuidance(result)
  };
}

export function buildExitReadiness({ domain = "all", audit = {}, dryRun = {}, observation = null } = {}) {
  const domains = resolveExitReadinessDomains(domain, audit, dryRun);
  const items = domains.map((item) => evaluateDomainExitReadiness({
    domain: item,
    audit: findDomainAudit(audit, item),
    dryRun: findDomainBackfill(dryRun, item),
    observation: findDomainObservation(observation, item)
  }));
  return {
    ready: items.every((item) => item.exitReady),
    domains: items
  };
}

export function evaluateDomainExitReadiness({ domain, audit = {}, dryRun = {}, observation = null } = {}) {
  const config = getLegacyDataGovernanceDomain(domain);
  const summary = audit.summary || { blocking: 0, repairable: 0, info: 0, repairs: 0 };
  const dryRunChanged = readDryRunPlanned(dryRun);
  const blockingDebt = Number(summary.blocking || 0);
  const repairableDebt = countRepairableDebt(summary);
  const lifecycleStatus = config?.lifecycleStatus || "unknown";
  const exitCriteria = {
    [EXIT_GATE_CODES.NO_BLOCKING_DEBT]: blockingDebt === 0,
    [EXIT_GATE_CODES.NO_REPAIRABLE_DEBT]: repairableDebt === 0,
    [EXIT_GATE_CODES.NO_DRY_RUN_CHANGES]: dryRunChanged === 0,
    [EXIT_GATE_CODES.RUNTIME_FALLBACK_REMOVED]: config?.runtimeFallbackRemoved === true,
    [EXIT_GATE_CODES.CANONICAL_WRITE_TESTS_PRESENT]: Array.isArray(config?.canonicalWriteTests) && config.canonicalWriteTests.length > 0,
    [EXIT_GATE_CODES.OBSERVATION_WINDOW_SATISFIED]: observation?.satisfied === true,
    [EXIT_GATE_CODES.BACKFILL_APPLY_DISABLED_AFTER_RETIRE]: lifecycleStatus !== LIFECYCLE_STATUSES.RETIRED || config?.allowApply === false
  };
  const requiredGates = Array.isArray(config?.exitGates) && config.exitGates.length
    ? config.exitGates
    : Object.values(EXIT_GATE_CODES);
  const missingGates = requiredGates.filter((gate) => exitCriteria[gate] !== true);
  return {
    domain,
    lifecycleStatus,
    exitReady: missingGates.length === 0,
    missingGates,
    exitCriteria,
    metrics: {
      blockingDebt,
      repairableDebt,
      dryRunChanged,
      observationWindowDays: Number(observation?.windowDays || 0),
      observationCount: Number(observation?.count || 0)
    }
  };
}

export async function readObservationEvaluation(options = {}) {
  const readText = options.readText || ((filePath) => readFile(filePath, "utf8"));
  const text = await readText(options.file).catch(() => "");
  const records = parseObservationRecords(text);
  return evaluateObservationWindow(records, {
    windowDays: options.windowDays,
    minCount: options.minCount,
    now: options.now || undefined
  });
}

function compactAudit(audit = {}) {
  return {
    ok: Boolean(audit.ok),
    checked: Number(audit.checked || 0),
    summary: audit.summary || summarizeDomainSummaries(audit.domains),
    domains: compactDomains(audit.domains, "summary")
  };
}

function compactBackfill(dryRun = {}) {
  return {
    ok: dryRun.ok !== false,
    checked: Number(dryRun.checked || 0),
    planned: Number(dryRun.planned ?? sumBy(dryRun.domains, "planned")),
    changed: Number(dryRun.changed || sumBy(dryRun.domains, "changed")),
    domains: compactDomains(dryRun.domains, "changed")
  };
}

function readDryRunPlanned(dryRun = {}) {
  if (dryRun.planned != null) return Number(dryRun.planned || 0);
  const domainPlanned = sumBy(dryRun.domains, "planned");
  if (domainPlanned > 0) return domainPlanned;
  return Number(dryRun.changed || sumBy(dryRun.domains, "changed"));
}

function compactDomains(domains = [], field) {
  if (!Array.isArray(domains)) return [];
  return domains.map((item) => ({
    domain: item.domain,
    ok: item.ok !== false,
    checked: Number(item.checked || 0),
    [field]: item[field]
  }));
}

function resolveExitReadinessDomains(domain, audit = {}, dryRun = {}) {
  if (domain === "all") return listLegacyDataGovernanceDomains().map((item) => item.domain);
  const fromAudit = Array.isArray(audit.domains) ? audit.domains.map((item) => item.domain).filter(Boolean) : [];
  const fromDryRun = Array.isArray(dryRun.domains) ? dryRun.domains.map((item) => item.domain).filter(Boolean) : [];
  return Array.from(new Set([domain, ...fromAudit, ...fromDryRun].filter(Boolean)));
}

function findDomainAudit(audit = {}, domain) {
  if (audit.domain === domain && !Array.isArray(audit.domains)) return audit;
  return (audit.domains || []).find((item) => item.domain === domain) || {};
}

function findDomainBackfill(dryRun = {}, domain) {
  if (dryRun.domain === domain && !Array.isArray(dryRun.domains)) return dryRun;
  return (dryRun.domains || []).find((item) => item.domain === domain) || {};
}

function findDomainObservation(observation = null, domain) {
  if (!observation) return null;
  if (Array.isArray(observation.domains)) return observation.domains.find((item) => item.domain === domain) || null;
  return observation[domain] || null;
}

function summarizeDomainSummaries(domains = []) {
  const summary = { blocking: 0, repairable: 0, info: 0, repairs: 0 };
  for (const domain of Array.isArray(domains) ? domains : []) {
    const item = domain.summary || {};
    summary.blocking += Number(item.blocking || 0);
    summary.repairable += Number(item.repairable || 0);
    summary.info += Number(item.info || 0);
    summary.repairs += Number(item.repairs || 0);
  }
  return summary;
}

function buildGuidance(result = {}) {
  if (!result.ok && result.blockingDebt > 0) return "Run legacy audit with full output, fix blocking records first, then rerun this check.";
  if (!result.ok && result.debtOverBudget) return "Run legacy backfill dry-run, review changes, then apply deterministic backfills until repairable debt is under budget.";
  if (result.dryRunChanged > 0) return "Dry-run still has deterministic backfills available; apply them during a maintenance window.";
  return "Legacy data governance is within the configured gate.";
}

function sumBy(items = [], key) {
  return (Array.isArray(items) ? items : []).reduce((sum, item) => sum + Number(item?.[key] || 0), 0);
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function parseOptionalNonNegativeInt(value) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

function normalizeFailOn(value = "blocking") {
  const text = String(value || "").trim().toLowerCase();
  if (text === "repairable" || text === "repairs") return "repairable";
  if (text === "none" || text === "off" || text === "0") return "none";
  return "blocking";
}
