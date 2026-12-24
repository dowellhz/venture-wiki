#!/usr/bin/env node
"use strict";

const path = require("node:path");
const {
  getContentRecommendationConfig,
  loadEnvFile
} = require("../shared/runtime-config.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const {
  createContentRecommendationCanaryService
} = require("../recommendation/content-recommendation-canary-service.js");
const {
  createRecommendationRuntime
} = require("../recommendation/recommendation-runtime.js");
const {
  createPostgresRecommendationCanaryRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  verifyContentRelationWriteTarget
} = require("./content-relation-operation-guard.js");

const ROOT_DIR = path.resolve(__dirname, "..");

function parseArgs(argv = []) {
  const options = {
    execute: false,
    expectedCommit: "",
    subjects: []
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--expected-commit") {
      options.expectedCommit = String(argv[index += 1] || "").trim();
    } else if (arg === "--subject") {
      options.subjects.push(parseSubject(argv[index += 1]));
    }
  }
  return options;
}

function parseSubject(value = "") {
  const [recommendationType = "", subjectRefType = "", ...idParts] =
    String(value || "").split(":");
  return {
    recommendationType: recommendationType.trim(),
    subjectRefType: subjectRefType.trim(),
    subjectRefId: idParts.join(":").trim()
  };
}

async function runCanary({ service, options, output = writeStdout } = {}) {
  const result = await service.run(options);
  output(JSON.stringify(result, null, 2));
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.execute) {
    const guard = verifyContentRelationWriteTarget({
      rootDir: ROOT_DIR,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const { dataAccess: postgresWikiStore, contentRecommendationRepository } =
    createPostgresRecommendationCanaryRuntimeStorage({});
  if (!postgresWikiStore.isEnabled()) throw new Error("DATABASE_URL is not configured");
  const appendAuditEvent = async (type, detail = {}) => {
    await postgresWikiStore.recordAuditEvent?.({
      id: `audit_recommendation_canary_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      type,
      at: new Date().toISOString(),
      detail
    });
  };
  try {
    await postgresWikiStore.ensureSchema();
    const runtime = createRecommendationRuntime({
      postgresWikiStore,
      recommendationRepository: contentRecommendationRepository,
      appendAuditEvent,
      config: getContentRecommendationConfig()
    });
    const service = createContentRecommendationCanaryService({
      recommendationService: runtime.recommendationService,
      readSubject: async ({ subjectRefType, subjectRefId }) => (
        subjectRefType === "us_company"
          ? postgresWikiStore.readUsCompanyById(subjectRefId)
          : postgresWikiStore.readEntryById(subjectRefId)
      ),
      appendAuditEvent
    });
    const result = await runCanary({ service, options });
    if (result?.ok === false) process.exitCode = 1;
  } finally {
    await postgresWikiStore.close?.().catch(() => {});
  }
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  parseSubject,
  runCanary
};
