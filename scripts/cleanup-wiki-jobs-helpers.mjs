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
    dryRun: args["dry-run"] === "1" || env.WIKI_JOBS_CLEANUP_DRY_RUN === "1",
    maxAgeDays: readPositiveNumber(args["max-age-days"] || env.WIKI_JOBS_CLEANUP_MAX_AGE_DAYS, 30),
    maxCompleted: readNonNegativeInt(args["max-completed"] || env.WIKI_JOBS_CLEANUP_MAX_COMPLETED, 500),
    staleRunningMinutes: readPositiveNumber(args["stale-running-minutes"] || env.WIKI_JOBS_CLEANUP_STALE_RUNNING_MINUTES, 120),
    heavyResultMaxCompleted: readNonNegativeInt(args["heavy-result-max-completed"] || env.WIKI_JOBS_HEAVY_RESULT_MAX_COMPLETED, 3),
    heavyResultMaxAgeHours: readPositiveNumber(args["heavy-result-max-age-hours"] || env.WIKI_JOBS_HEAVY_RESULT_MAX_AGE_HOURS, 24),
    orphanResultMaxAgeHours: readPositiveNumber(args["orphan-result-max-age-hours"] || env.WIKI_JOBS_ORPHAN_RESULT_MAX_AGE_HOURS, 24),
    prospectusArtifactMaxAgeDays: readPositiveNumber(args["prospectus-artifact-max-age-days"] || env.WIKI_PROSPECTUS_ARTIFACT_MAX_AGE_DAYS, 30),
    prospectusArtifactMaxFiles: readNonNegativeInt(args["prospectus-artifact-max-files"] || env.WIKI_PROSPECTUS_ARTIFACT_MAX_FILES, 100),
    prospectusArtifactMaxBytes: readNonNegativeInt(args["prospectus-artifact-max-bytes"] || env.WIKI_PROSPECTUS_ARTIFACT_MAX_BYTES, 256 * 1024 * 1024),
    auditMaxAgeDays: readPositiveNumber(args["audit-max-age-days"] || env.WIKI_AUDIT_CLEANUP_MAX_AGE_DAYS, 30),
    auditMaxEvents: readNonNegativeInt(args["audit-max-events"] || env.WIKI_AUDIT_CLEANUP_MAX_EVENTS, 50000),
    vectorInternetMaxAgeDays: readPositiveNumber(args["vector-internet-max-age-days"] || env.WIKI_VECTOR_CLEANUP_INTERNET_MAX_AGE_DAYS, 30),
    radarCandidateMaxAgeDays: readPositiveNumber(args["radar-candidate-max-age-days"] || env.WIKI_RADAR_CLEANUP_CANDIDATE_MAX_AGE_DAYS, 180),
    radarMaxRuns: readNonNegativeInt(args["radar-max-runs"] || env.WIKI_RADAR_CLEANUP_MAX_RUNS, 50),
    nowMs: Number.isFinite(Number(args.nowMs || env.WIKI_JOBS_CLEANUP_NOW_MS)) ? Number(args.nowMs || env.WIKI_JOBS_CLEANUP_NOW_MS) : Date.now(),
    dataDir: String(args["data-dir"] || env.WIKI_DATA_DIR || "").trim(),
    auditFile: String(args["audit-file"] || env.WIKI_AUDIT_FILE || "").trim()
  };
}

export async function readVectorCleanupPreview(store, options) {
  const cutoff = new Date(options.nowMs - options.internetMaxAgeMs).toISOString();
  return store.readVectorCleanupPreview({ cutoff });
}

export async function cleanupVectorIndex(store, options) {
  const cutoff = new Date(options.nowMs - options.internetMaxAgeMs).toISOString();
  return store.cleanupVectorIndex({ cutoff });
}

export function summarizeOptions(options = {}) {
  return {
    maxAgeDays: options.maxAgeDays,
    maxCompleted: options.maxCompleted,
    staleRunningMinutes: options.staleRunningMinutes,
    heavyResultMaxCompleted: options.heavyResultMaxCompleted,
    heavyResultMaxAgeHours: options.heavyResultMaxAgeHours,
    orphanResultMaxAgeHours: options.orphanResultMaxAgeHours,
    prospectusArtifactMaxAgeDays: options.prospectusArtifactMaxAgeDays,
    prospectusArtifactMaxFiles: options.prospectusArtifactMaxFiles,
    prospectusArtifactMaxBytes: options.prospectusArtifactMaxBytes,
    auditMaxAgeDays: options.auditMaxAgeDays,
    auditMaxEvents: options.auditMaxEvents,
    vectorInternetMaxAgeDays: options.vectorInternetMaxAgeDays,
    radarCandidateMaxAgeDays: options.radarCandidateMaxAgeDays,
    radarMaxRuns: options.radarMaxRuns,
    now: new Date(options.nowMs).toISOString()
  };
}

export function readPositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export function readNonNegativeInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback;
}
