"use strict";

const DATA_CONSISTENCY_RISK_CONTROLS = Object.freeze({
  READ_ONLY_AUDIT: "read_only_audit",
  DRY_RUN_BACKFILL: "dry_run_backfill",
  FOCUSED_TESTS: "focused_tests",
  PRODUCTION_OBSERVATION: "production_observation",
  NO_SEMANTIC_BACKFILL: "no_semantic_backfill",
  BIDIRECTIONAL_LINK_CHECK: "bidirectional_link_check"
});

const DATA_CONSISTENCY_RISK_AREAS = Object.freeze({
  "financing-radar-lifecycle": Object.freeze({
    id: "financing-radar-lifecycle",
    title: "Financing radar recovery and publication",
    description: "中文雷达恢复、候选并发、预算、执行所有权和发布副作用；单元测试不能替代隔离数据库及生产验收。",
    pathPatterns: Object.freeze([
      "content-relation/content-relation-extraction-ai-service.js", "content-relation/content-connection-planner-ai-service.js",
      "content-relation/", "storage/postgres/content-relation/", "scripts/verification/relation-*.cjs",
      "radar-company/", "storage/postgres/radar/", "storage/postgres/postgres-radar-*.js",
      "storage/postgres/postgres-job-*.js", "storage/postgres/postgres-entry-commit-store.js",
      "storage/postgres/quality/", "storage/postgres/jobs/postgres-runnable-job-reader.js", "storage/jobs/job-scheduling-policy.js", "quality/wiki-lint-fact-audit-queue-policy.js", "quality/wiki-lint-fact-review-contract.js", "quality/wiki-lint-remediation-queue-policy.js", "quality/wiki-lint-remediation-status.js", "storage/postgres/postgres-entry-write-store.js", "storage/local/radar-*.js",
      "quality/wiki-lint-remediation-job.js", "quality/wiki-lint-remediation-recheck.js", "quality/wiki-lint-remediation-runner.js",
      "quality/wiki-lint-remediation-chain.js",
      "ai/model-*budget*.js", "ai/model-request-executor.js", "shared/pipeline-checkpoint-contract.js",
      "ingest/ingest-worker-job-runtime.js", "ingest/ingest-worker-job-scheduling-config.js", "ingest/ingest-worker-scheduling-service.js", "ingest/ingest-worker-service.js",
      "scripts/wiki-lint-fact-audit-runtime.js", "scripts/wiki-lint-remediation-runtime.js", "scripts/ingest-worker-crawler-runtime.js", "scripts/ingest-worker-runtime-deps.js", "quality/wiki-lint-service.js", "quality/wiki-lint-ai-review-service.js", "quality/wiki-lint-audit-routing-service.js", "quality/wiki-lint-entry-routing.js", "quality/wiki-lint-remediation-routing-service.js", "quality/wiki-lint-remediation-prepare-service.js", "server/wiki-lint-research-action.js", "quality/wiki-lint-fact-audit-review-command.js", "storage/postgres/quality/postgres-fact-audit-review-store.js", "scripts/wiki-lint-worker-runtime.js", "server/server-application-services.js", "quality/wiki-lint-fact-audit-job.js", "quality/wiki-lint-semantic-review-*.js", "quality/wiki-lint-fact-audit-reconciliation-service.js", "quality/wiki-lint-reconciliation-service.js", "quality/wiki-lint-remediation-reconciliation-service.js", "scripts/ingest-worker.mjs", "quality/wiki-lint-fact-audit-projection.js", "storage/postgres/postgres-lint-store.js", "shared/wiki-lint-health.js", "quality/wiki-lint-patch-applier.js", "quality/wiki-lint-remediation-apply-service.js", "storage/postgres/quality/postgres-lint-remediation-outcome.js", "storage/postgres/quality/postgres-lint-snapshot-writer.js", "quality/wiki-lint-remediation-target-apply-service.js", "storage/postgres/postgres-lint-apply-target-writer.js", "quality/wiki-lint-fact-audit-status.js", "storage/postgres/quality/postgres-fact-audit-status-store.js",
      "entry/entry-approval-finalize-service.js", "entry/entry-workflow-post-publish-wiring.js",
      "company/company-directory-ai-classification-batch-service.js", "company/company-directory-classification-job.js",
      "storage/postgres/company/postgres-company-entry-command-store.js", "scripts/verification/company-classification-fence-checks.cjs",
      "company/company-directory-classification-retry-policy.js", "storage/postgres/company/postgres-classification-retry-store.js", "storage/postgres/company/postgres-classification-queue-store.js", "storage/postgres/company/postgres-classification-retention.js",
      "scripts/verification/company-classification-retry-checks.cjs", "scripts/verification/company-classification-history-checks.cjs",
      "company/company-directory-classification-history-plan.js", "storage/postgres/company/postgres-classification-history-store.js",
      "scripts/migrate-company-classification-history.js",
      "company/company-directory-publication-classification-service.js", "entry/entry-workflow-approval-context.js",
      "entry/entry-post-publish-hooks.js", "company/ai/company-ceo-name-extraction-service.js", "ai/model-result-checkpoint.js", "company/ai/company-directory-category-classifier-service.js",
      "shared-company/funding/funding-review-checkpoint.js", "shared-company/funding/funding-participant-review-ai-service.js",
      "shared/event-bus.js", "entry/entry-publication-*.js", "server/server-domain-events.js",
      "server/server-radar-model-budget-runtime.js", "scripts/verification/radar-*.cjs", "scripts/verification/fact-audit-*.cjs"
    ]),
    requiredControls: Object.freeze([
      DATA_CONSISTENCY_RISK_CONTROLS.FOCUSED_TESTS,
      DATA_CONSISTENCY_RISK_CONTROLS.READ_ONLY_AUDIT,
      DATA_CONSISTENCY_RISK_CONTROLS.PRODUCTION_OBSERVATION
    ]),
    requiredTests: Object.freeze([
      "tests/content-connection-canary-service.test.js", "tests/content-connection-task-service.test.js",
      "tests/relation-recovery-process.test.js", "tests/relation-model-budget.test.js", "tests/relation-model-checkpoint.test.js", "tests/relation-projection-lease.test.js", "tests/relation-projection-execution.test.js", "tests/content-relation-projection-worker.test.js",
      "tests/postgres-radar-job-recovery-store.test.js",
      "tests/financing-job-recovery-service.test.js",
      "tests/postgres-radar-candidate-execution-guard.test.js",
      "tests/postgres-radar-draft-approval-guard.test.js",
      "tests/financing-draft-approval-budget-service.test.js",
      "tests/postgres-company-entry-command-store.test.js", "tests/company-directory-ai-classification-batch-service.test.js",
      "tests/company-directory-classification-retry-policy.test.js", "tests/postgres-classification-retry-store.test.js",
      "tests/company-directory-classification-owned-retry.test.js", "tests/postgres-classification-queue-store.test.js",
      "tests/company-directory-classification-reconciliation-runtime.test.js", "tests/postgres-classification-retention.test.js",
      "tests/wiki-job-cleanup-store.test.js", "tests/company-directory-classification-history-plan.test.js",
      "tests/postgres-classification-history-store.test.js", "tests/migrate-company-classification-history.test.js",
      "tests/company-directory-publication-classification-service.test.js",
      "tests/wiki-lint-service-ai-control.test.js", "tests/wiki-lint-ai-review-service.test.js", "tests/wiki-lint-fact-audit-job.test.js", "tests/wiki-lint-fact-audit-reconciliation-service.test.js", "tests/wiki-lint-reconciliation-service.test.js", "tests/wiki-lint-remediation-reconciliation-service.test.js", "tests/postgres-remediation-target-store.test.js",
      "tests/wiki-lint-remediation-queue-policy.test.js", "tests/wiki-lint-remediation-status.test.js", "tests/postgres-remediation-status-store.test.js", "tests/api-wiki-lint-routes.test.js", "tests/admin-action-controller.test.js", "tests/admin-maintenance-fact-audit.test.js", "tests/postgres-remediation-queue-store.test.js", "tests/postgres-remediation-dispatch-guard.test.js", "tests/postgres-lint-reconciliation-guard.test.js", "tests/postgres-job-cancellation.test.js", "tests/postgres-job-store.test.js", "tests/postgres-runnable-job-reader.test.js", "tests/radar-http-recovery-target.test.js", "tests/job-scheduling-policy.test.js", "tests/ingest-worker-scheduling-service.test.js", "tests/job-manager-resume.test.js",
      "tests/wiki-lint-remediation-job.test.js", "tests/wiki-lint-remediation-recheck.test.js", "tests/postgres-remediation-result-store.test.js", "tests/wiki-lint-remediation-runner.test.js",
      "tests/wiki-lint-remediation-chain.test.js", "tests/postgres-remediation-execution-guard.test.js",
      "tests/wiki-lint-audit-routing-service.test.js", "tests/wiki-lint-entry-routing.test.js", "tests/wiki-lint-remediation-routing-service.test.js", "tests/wiki-lint-remediation-prepare-service.test.js", "tests/wiki-lint-health.test.js", "tests/wiki-lint-patch-applier.test.js", "tests/wiki-lint-remediation-apply-service.test.js", "tests/postgres-lint-remediation-outcome.test.js", "tests/postgres-lint-snapshot-writer.test.js", "tests/wiki-lint-remediation-target-apply-service.test.js", "tests/postgres-lint-apply-target-writer.test.js", "tests/wiki-lint-fact-audit-status.test.js", "tests/postgres-fact-audit-status-store.test.js", "tests/wiki-lint-fact-audit-review-command.test.js", "tests/postgres-fact-audit-review-store.test.js", "tests/wiki-lint-fact-audit-projection.test.js", "tests/wiki-lint-fact-audit-runtime.test.js", "tests/wiki-lint-remediation-runtime.test.js", "tests/ingest-worker-crawler-runtime.test.js", "tests/postgres-fact-audit-store.test.js", "tests/postgres-fact-audit-queue-store.test.js", "tests/wiki-lint-fact-audit-queue-policy.test.js", "tests/wiki-lint-fact-review-contract.test.js",
      "tests/wiki-lint-semantic-review-contract.test.js", "tests/wiki-lint-semantic-review-projection.test.js", "tests/postgres-semantic-review-findings.test.js", "tests/wiki-lint-ai-review-service.test.js", "tests/financing-published-entry-budget-context-service.test.js",
      "tests/entry-approval-finalize-service.test.js", "tests/entry-workflow-post-publish-wiring.test.js",
      "tests/company-ceo-name-extraction-service.test.js", "tests/entry-post-publish-hooks.test.js",
      "tests/model-result-checkpoint.test.js", "tests/company-directory-category-classifier-service.test.js",
      "tests/funding-review-checkpoint.test.js",
      "tests/us-company-historical-funding-review-ai-service.test.js",
      "tests/server-radar-model-budget-runtime.test.js",
      "tests/entry-draft-approval-repository-service.test.js",
      "tests/postgres-entry-commit-store.test.js",
      "tests/financing-publication-link.test.js",
      "tests/entry-publication-subscriber-delivery.test.js",
      "tests/model-call-budget-service.test.js",
      "tests/postgres-radar-model-budget-store.test.js",
      "tests/postgres-radar-classification-budget-guard.test.js", "tests/postgres-radar-published-entry-budget-guard.test.js",
      "tests/financing-classification-budget-context-service.test.js", "tests/company-directory-classification-job.test.js",
      "tests/postgres-radar-budget-retention-store.test.js",
      "tests/financing-historical-recovery-admin-service.test.js",
      "tests/radar-readonly-state-write-guard.test.js"
    ]),
    auditCommands: Object.freeze([
      "node --test tests/postgres-radar-job-recovery-store.test.js tests/postgres-entry-commit-store.test.js tests/model-call-budget-service.test.js"
    ])
  }),
  "us-company-evidence-extraction": Object.freeze({
    id: "us-company-evidence-extraction",
    title: "US company evidence extraction",
    description: "US 公司证据抽取、来源适配、引用证据和准确性审计。",
    pathPatterns: Object.freeze([
      "us-company/evidence/",
      "us-company/profile-evidence-builder.js",
      "shared-company/company-evidence-service.js",
      "quality/citation-evidence-service.js",
      "quality/data-accuracy-audit-service.js",
      "us-company/enrichment/evidence-service.js",
      "us-company/enrichment/source-page-service.js"
    ]),
    requiredControls: Object.freeze([
      DATA_CONSISTENCY_RISK_CONTROLS.FOCUSED_TESTS,
      DATA_CONSISTENCY_RISK_CONTROLS.READ_ONLY_AUDIT,
      DATA_CONSISTENCY_RISK_CONTROLS.NO_SEMANTIC_BACKFILL
    ]),
    requiredTests: Object.freeze([
      "tests/company-evidence-service.test.js",
      "tests/us-company-evidence-adapter.test.js",
      "tests/citation-evidence-service.test.js",
      "tests/data-accuracy-audit-service.test.js",
      "tests/us-company-radar-enrichment-sources.test.js"
    ]),
    auditCommands: Object.freeze([
      "node --test tests/company-evidence-service.test.js tests/us-company-evidence-adapter.test.js tests/citation-evidence-service.test.js tests/data-accuracy-audit-service.test.js tests/us-company-radar-enrichment-sources.test.js"
    ])
  }),
  "legacy-backfill-governance": Object.freeze({
    id: "legacy-backfill-governance",
    title: "Legacy backfill governance",
    description: "legacy/backfill/governance 的只读审计、dry-run、apply 后校验和退出条件。",
    pathPatterns: Object.freeze([
      "shared/legacy-data-governance-manifest.js",
      "scripts/audit-legacy-data.mjs",
      "scripts/backfill-legacy-data.mjs",
      "scripts/legacy-data-governance-*.mjs",
      "scripts/legacy-governance-*.mjs",
      "storage/postgres/legacy-data/"
    ]),
    requiredControls: Object.freeze([
      DATA_CONSISTENCY_RISK_CONTROLS.READ_ONLY_AUDIT,
      DATA_CONSISTENCY_RISK_CONTROLS.DRY_RUN_BACKFILL,
      DATA_CONSISTENCY_RISK_CONTROLS.FOCUSED_TESTS,
      DATA_CONSISTENCY_RISK_CONTROLS.PRODUCTION_OBSERVATION
    ]),
    requiredTests: Object.freeze([
      "tests/audit-legacy-data-script.test.js",
      "tests/backfill-legacy-data-script.test.js",
      "tests/legacy-data-governance-check.test.js",
      "tests/legacy-data-governance-observe.test.js",
      "tests/legacy-data-governance-manifest.test.js"
    ]),
    auditCommands: Object.freeze([
      "npm run legacy:governance",
      "node --test tests/audit-legacy-data-script.test.js tests/backfill-legacy-data-script.test.js tests/legacy-data-governance-check.test.js tests/legacy-data-governance-observe.test.js tests/legacy-data-governance-manifest.test.js"
    ])
  }),
  "source-link-bidirectional-consistency": Object.freeze({
    id: "source-link-bidirectional-consistency",
    title: "Source-link bidirectional consistency",
    description: "Entry sourceIds 和 Source usedBy 的双向关系、legacy 兼容和 backfill。",
    pathPatterns: Object.freeze([
      "entry/source-link-legacy-normalizer.js",
      "entry/entry-source-manager.js",
      "entry/entry-source-ref-action-service.js",
      "storage/local/entry-source-ref-state-adapter.js"
    ]),
    requiredControls: Object.freeze([
      DATA_CONSISTENCY_RISK_CONTROLS.BIDIRECTIONAL_LINK_CHECK,
      DATA_CONSISTENCY_RISK_CONTROLS.READ_ONLY_AUDIT,
      DATA_CONSISTENCY_RISK_CONTROLS.DRY_RUN_BACKFILL,
      DATA_CONSISTENCY_RISK_CONTROLS.FOCUSED_TESTS
    ]),
    requiredTests: Object.freeze([
      "tests/source-link-legacy-normalizer.test.js",
      "tests/audit-legacy-data-script.test.js",
      "tests/backfill-legacy-data-script.test.js",
      "tests/entry-workflow-actions-source.test.js"
    ]),
    auditCommands: Object.freeze([
      "node scripts/audit-legacy-data.mjs --domain source-link --summary-only --json",
      "node scripts/backfill-legacy-data.mjs --domain source-link --summary-only --json",
      "node --test tests/source-link-legacy-normalizer.test.js tests/audit-legacy-data-script.test.js tests/backfill-legacy-data-script.test.js tests/entry-workflow-actions-source.test.js"
    ])
  }),
  "production-audit-loop": Object.freeze({
    id: "production-audit-loop",
    title: "Production audit loop",
    description: "线上 audit 观察闭环、systemd timer、记录窗口和部署验收。",
    pathPatterns: Object.freeze([
      "scripts/legacy-data-governance-observe.mjs",
      "scripts/legacy-data-governance-record.mjs",
      "scripts/legacy-governance-observe-systemd.mjs",
      "scripts/remote-acceptance.sh",
      "scripts/release-readiness-check.mjs"
    ]),
    requiredControls: Object.freeze([
      DATA_CONSISTENCY_RISK_CONTROLS.PRODUCTION_OBSERVATION,
      DATA_CONSISTENCY_RISK_CONTROLS.READ_ONLY_AUDIT,
      DATA_CONSISTENCY_RISK_CONTROLS.FOCUSED_TESTS
    ]),
    requiredTests: Object.freeze([
      "tests/legacy-data-governance-observe.test.js",
      "tests/legacy-data-governance-record.test.js",
      "tests/legacy-governance-observe-systemd.test.js",
      "tests/full-state-fallback-audit-check.test.js",
      "tests/release-readiness-check.test.js"
    ]),
    auditCommands: Object.freeze([
      "npm run legacy:governance:observe -- --dry-run",
      "node --test tests/legacy-data-governance-observe.test.js tests/legacy-data-governance-record.test.js tests/legacy-governance-observe-systemd.test.js tests/full-state-fallback-audit-check.test.js tests/release-readiness-check.test.js"
    ])
  })
});

const DATA_CONSISTENCY_RISK_AREA_ORDER = Object.freeze(Object.keys(DATA_CONSISTENCY_RISK_AREAS));

function listDataConsistencyRiskAreas() {
  return DATA_CONSISTENCY_RISK_AREA_ORDER.map((id) => DATA_CONSISTENCY_RISK_AREAS[id]);
}

function getDataConsistencyRiskArea(id) {
  return DATA_CONSISTENCY_RISK_AREAS[id] || null;
}

function matchDataConsistencyRiskAreas(filePaths = []) {
  const files = Array.from(new Set((Array.isArray(filePaths) ? filePaths : [filePaths]).map(normalizeRepoPath).filter(Boolean)));
  return listDataConsistencyRiskAreas()
    .map((area) => ({
      area,
      matchedFiles: files.filter((file) => area.pathPatterns.some((pattern) => matchesPathPattern(file, pattern)))
    }))
    .filter((item) => item.matchedFiles.length > 0);
}

function validateDataConsistencyRiskManifest(manifest = DATA_CONSISTENCY_RISK_AREAS) {
  const errors = [];
  const controls = new Set(Object.values(DATA_CONSISTENCY_RISK_CONTROLS));
  for (const [id, area] of Object.entries(manifest)) {
    if (area.id !== id) errors.push(`${id}: id field must match key`);
    if (!area.title) errors.push(`${id}: title required`);
    if (!Array.isArray(area.pathPatterns) || !area.pathPatterns.length) errors.push(`${id}: pathPatterns required`);
    if (!Array.isArray(area.requiredControls) || !area.requiredControls.length) errors.push(`${id}: requiredControls required`);
    if (!Array.isArray(area.requiredTests) || !area.requiredTests.length) errors.push(`${id}: requiredTests required`);
    for (const control of area.requiredControls || []) {
      if (!controls.has(control)) errors.push(`${id}: unknown control ${control}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function matchesPathPattern(filePath, pattern) {
  const file = normalizeRepoPath(filePath);
  const normalizedPattern = normalizeRepoPath(pattern);
  if (!file || !normalizedPattern) return false;
  if (normalizedPattern.endsWith("/")) return file.startsWith(normalizedPattern);
  if (normalizedPattern.includes("*")) return wildcardToRegExp(normalizedPattern).test(file);
  return file === normalizedPattern;
}

function normalizeRepoPath(value) {
  return String(value || "").trim().replaceAll("\\", "/").replace(/^\.\//, "");
}

function wildcardToRegExp(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*");
  return new RegExp(`^${escaped}$`);
}

module.exports = {
  DATA_CONSISTENCY_RISK_AREAS,
  DATA_CONSISTENCY_RISK_AREA_ORDER,
  DATA_CONSISTENCY_RISK_CONTROLS,
  getDataConsistencyRiskArea,
  listDataConsistencyRiskAreas,
  matchDataConsistencyRiskAreas,
  matchesPathPattern,
  validateDataConsistencyRiskManifest
};
