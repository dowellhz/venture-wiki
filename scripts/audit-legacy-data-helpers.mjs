import entryLegacyNormalizerModule from "../entry/entry-legacy-normalizer.js";

const { LEGACY_ISSUE_SEVERITIES } = entryLegacyNormalizerModule;
const DEFAULT_DOMAIN = "report-entry";

export function parseArgs(argv = [], env = process.env) {
  const args = { entryIds: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    const value = !next || next.startsWith("--") ? "1" : next;
    if (key === "entry-id") args.entryIds.push(value);
    else args[key] = value;
    if (value !== "1") index += 1;
  }
  return {
    domain: String(args.domain || env.LEGACY_DATA_AUDIT_DOMAIN || DEFAULT_DOMAIN),
    entryIds: args.entryIds.map((id) => String(id || "").trim()).filter(Boolean),
    limit: parsePositiveInt(args.limit || env.LEGACY_DATA_AUDIT_LIMIT, 500),
    json: args.json === "1" || args.json === true,
    strict: args.strict === "1" || args.strict === true,
    summaryOnly: args["summary-only"] === "1" || args["summary-only"] === true,
    failOn: normalizeFailOn(args["fail-on"] || env.LEGACY_DATA_AUDIT_FAIL_ON || "blocking")
  };
}

export function summarizeIssuesAndRepairs(issues = [], repairs = []) {
  const summary = { blocking: 0, repairable: 0, info: 0, repairs: repairs.length };
  for (const item of [...issues, ...repairs]) {
    if (item.severity === LEGACY_ISSUE_SEVERITIES.BLOCKING) summary.blocking += 1;
    else if (item.severity === LEGACY_ISSUE_SEVERITIES.INFO) summary.info += 1;
    else summary.repairable += 1;
  }
  return summary;
}

export function countRepairableDebt(summary = {}) {
  return Number(summary.repairable || 0);
}

export function defaultEntrySummary(bundle, analysis, entryId) {
  const entry = bundle?.entry || {};
  return {
    entryId: entry.id || entryId,
    title: entry.title || "",
    type: entry.type || "",
    issueCount: analysis.issues.length,
    repairCount: analysis.repairs.length
  };
}

export function compactAuditResult(result, summaryOnly = false) {
  if (!summaryOnly) return result;
  const compact = { ...result };
  delete compact.entries;
  delete compact.issues;
  delete compact.repairs;
  if (Array.isArray(compact.domains)) compact.domains = compact.domains.map((item) => compactAuditResult(item, true));
  return compact;
}

export function prefixEntryId(items = [], entryId = "") {
  return (items || []).map((item) => ({ entryId, ...item }));
}

export function createIssue(issue = {}) {
  return {
    entryId: issue.entryId || "",
    code: issue.code || "",
    severity: issue.severity || LEGACY_ISSUE_SEVERITIES.REPAIRABLE,
    path: issue.path || "",
    message: issue.message || "",
    source: issue.source || ""
  };
}

export function normalizeFailOn(value = "blocking") {
  const text = String(value || "").trim().toLowerCase();
  if (text === "repairable" || text === "repairs") return "repairable";
  if (text === "none" || text === "off" || text === "0") return "none";
  return "blocking";
}

export function isAuditSummaryOk(summary = {}, failOn = "blocking") {
  const policy = normalizeFailOn(failOn);
  if (policy === "none") return true;
  if (Number(summary.blocking || 0) > 0) return false;
  if (policy === "repairable") return Number(summary.repairable || 0) === 0;
  return true;
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}
