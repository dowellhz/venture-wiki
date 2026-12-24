import legacyGovernanceManifest from "../shared/legacy-data-governance-manifest.js";

const {
  LIFECYCLE_STATUSES,
  getLegacyDataGovernanceDomain
} = legacyGovernanceManifest;

export const BACKFILL_FIELDS = Object.freeze([
  "renderMode",
  "industryReportId",
  "companyIntroRef",
  "companyIntroBytes",
  "companyIntroPreview",
  "sourceIds"
]);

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
    domain: String(args.domain || env.LEGACY_DATA_BACKFILL_DOMAIN || "report-entry"),
    entryIds: args.entryIds.map((id) => String(id || "").trim()).filter(Boolean),
    limit: parsePositiveInt(args.limit || env.LEGACY_DATA_BACKFILL_LIMIT, 500),
    apply: args.apply === "1" || args.apply === true,
    json: args.json === "1" || args.json === true,
    summaryOnly: args["summary-only"] === "1" || args["summary-only"] === true,
    failOn: normalizeFailOn(args["fail-on"] || env.LEGACY_DATA_BACKFILL_FAIL_ON || "blocking"),
    allowRetiredApply: args["allow-retired-apply"] === "1" || args["allow-retired-apply"] === true,
    backupNote: String(args["backup-note"] || env.LEGACY_DATA_BACKFILL_BACKUP_NOTE || "").trim()
  };
}

export function evaluateBackfillApplyGuard(domain, options = {}) {
  if (!options.apply) return { ok: true, lifecycleStatus: getDomainLifecycleStatus(domain, options) };
  const config = getDomainGovernanceConfig(domain, options);
  const lifecycleStatus = config?.lifecycleStatus || "unknown";
  if (lifecycleStatus !== LIFECYCLE_STATUSES.RETIRED) return { ok: true, lifecycleStatus };
  if (options.allowRetiredApply === true) return { ok: true, lifecycleStatus };
  return {
    ok: false,
    lifecycleStatus,
    error: `Legacy data backfill apply is disabled for retired domain: ${domain}`
  };
}

export function buildDomainBackfillPlan(domain, bundle, analysis) {
  if (domain === "report-entry") return buildReportEntryBackfillPlan(bundle, analysis);
  if (domain === "source-link") return buildSourceLinkBackfillPlan(bundle, analysis);
  if (domain === "legacy-job-state") return buildPatchBackfillPlan("wiki_app_state.jobs", "legacy-job-state", analysis, analysis.patch || {});
  if (domain === "person-derived") return buildPatchBackfillPlan(analysis.entryId, bundle?.entry?.title || "", analysis, analysis.patch || {});
  if (domain === "company-profile") return buildPatchBackfillPlan(analysis.entryId, bundle?.entry?.title || "", analysis, analysis.patch || {});
  throw new Error(`Unsupported legacy data backfill domain: ${domain}`);
}

export function buildReportEntryBackfillPlan(bundle, analysis) {
  const entry = bundle?.entry || {};
  const normalized = analysis?.value || {};
  const patch = {};
  const changes = [];
  const blockingIssues = (analysis?.issues || []).filter((issue) => issue.severity === "blocking");
  for (const field of BACKFILL_FIELDS) {
    if (!shouldBackfillField(field, entry, normalized)) continue;
    patch[field] = normalized[field];
    changes.push({
      path: field,
      before: entry[field],
      after: normalized[field]
    });
  }
  return {
    entryId: entry.id || analysis?.entryId || "",
    title: entry.title || "",
    type: entry.type || "",
    canApply: blockingIssues.length === 0,
    blockingIssues,
    patch,
    changes,
    repairCodes: Array.from(new Set((analysis?.repairs || []).map((repair) => repair.code).filter(Boolean)))
  };
}

export function hasBackfillPatch(patch = {}) {
  if (!patch || typeof patch !== "object") return false;
  if (Array.isArray(patch.sourcePatches) && patch.sourcePatches.length) return true;
  return Object.keys(patch).some((key) => {
    if (key === "sourcePatches") return false;
    if (key === "entryPatch") return patch.entryPatch && Object.keys(patch.entryPatch).length > 0;
    const value = patch[key];
    return value !== undefined && value !== null;
  });
}

export function compactBackfillResult(result, summaryOnly = false) {
  if (!summaryOnly) return result;
  const compact = { ...result };
  delete compact.entries;
  if (Array.isArray(compact.domains)) compact.domains = compact.domains.map((item) => compactBackfillResult(item, true));
  return compact;
}

function getDomainLifecycleStatus(domain, options = {}) {
  return getDomainGovernanceConfig(domain, options)?.lifecycleStatus || "unknown";
}

function getDomainGovernanceConfig(domain, options = {}) {
  const manifest = options.governanceManifest;
  if (manifest?.[domain]) return manifest[domain];
  return getLegacyDataGovernanceDomain(domain);
}

function buildSourceLinkBackfillPlan(bundle, analysis) {
  const entry = bundle?.entry || {};
  const patch = {
    entryPatch: analysis.entryPatch || {},
    sourcePatches: analysis.sourcePatches || []
  };
  const changes = [
    ...Object.entries(patch.entryPatch).map(([field, after]) => ({ path: field, before: entry[field], after })),
    ...patch.sourcePatches.map((item) => ({ path: `sources.${item.sourceId}`, before: null, after: item.patch }))
  ];
  return {
    entryId: entry.id || analysis?.entryId || "",
    title: entry.title || "",
    type: entry.type || "",
    canApply: !(analysis?.issues || []).some((issue) => issue.severity === "blocking"),
    blockingIssues: (analysis?.issues || []).filter((issue) => issue.severity === "blocking"),
    patch,
    changes,
    repairCodes: Array.from(new Set((analysis?.repairs || []).map((repair) => repair.code).filter(Boolean)))
  };
}

function buildPatchBackfillPlan(entryId, title, analysis, patch = {}) {
  return {
    entryId,
    title,
    type: "",
    canApply: !(analysis?.issues || []).some((issue) => issue.severity === "blocking"),
    blockingIssues: (analysis?.issues || []).filter((issue) => issue.severity === "blocking"),
    patch,
    changes: Object.entries(patch || {}).map(([field, after]) => ({ path: field, before: undefined, after })),
    repairCodes: Array.from(new Set((analysis?.repairs || []).map((repair) => repair.code).filter(Boolean)))
  };
}

function shouldBackfillField(field, entry = {}, normalized = {}) {
  if (!Object.prototype.hasOwnProperty.call(normalized, field)) return false;
  if (field === "sourceIds") {
    const before = Array.isArray(entry.sourceIds) ? entry.sourceIds.map(String).filter(Boolean) : [];
    const after = Array.isArray(normalized.sourceIds) ? normalized.sourceIds.map(String).filter(Boolean) : [];
    if (!after.length) return false;
    return !arraysEqual(before, after);
  }
  if (field === "companyIntroBytes") {
    const after = Number(normalized.companyIntroBytes || 0);
    return after > 0 && Number(entry.companyIntroBytes || 0) !== after;
  }
  const after = normalized[field];
  if (after === undefined || after === null) return false;
  if (typeof after === "string" && !after.trim()) return false;
  return entry[field] !== after;
}

function arraysEqual(a = [], b = []) {
  if (a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function normalizeFailOn(value = "blocking") {
  const text = String(value || "").trim().toLowerCase();
  if (text === "repairable" || text === "repairs") return "repairable";
  if (text === "none" || text === "off" || text === "0") return "none";
  return "blocking";
}
