#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { writeStdout, writeStderr } = cliOutput;
const { loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createEntryIdentityProjectionService } = require("../identity/entry-identity-projection-service.js");
const {
  createPersonCompanyRelationshipProjectionService
} = require("../identity/person-company-relationship-projection-service.js");
const {
  createInvestorCompanyRelationshipProjectionService
} = require("../identity/investor-company-relationship-projection-service.js");
const { createUsCompanyIdentityProjectionService } = require("../identity/us-company-identity-projection-service.js");
const { createEntityIdentityBackfillService } = require("../identity/entity-identity-backfill-service.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv = []) {
  const options = { execute: false, expectedCommit: "", ids: [], limit: 100, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--id") options.ids.push(String(argv[++index] || "").trim());
    else if (arg === "--ids") options.ids.push(...String(argv[++index] || "").split(","));
    else if (arg === "--limit") options.limit = Math.max(1, Math.min(1000, Number(argv[++index]) || 100));
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  options.ids = Array.from(new Set(options.ids.map((id) => id.trim()).filter(Boolean)));
  return options;
}

function help() {
  return [
    "Usage: node scripts/backfill-entity-identities.mjs [--dry-run] [--limit N] [--id ID|--ids ID1,ID2]",
    "       node scripts/backfill-entity-identities.mjs --execute --expected-commit SHA [--limit N] [--id ID|--ids ID1,ID2]",
    "",
    "Default mode is a bounded dry-run. Execute mode requires the exact deployed origin/main commit."
  ].join("\n");
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    writeStdout(help());
    return;
  }
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({ rootDir: ROOT_DIR, expectedCommit: options.expectedCommit });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const store = createPostgresRepairBackfillDataAccess();
  if (!store.isEnabled()) throw new Error("Postgres is required for identity backfill");
  const relationshipProjection = createPersonCompanyRelationshipProjectionService({
    findIdentityByResource: (query) => store.findEntityIdentityByResource(query),
    listRelationships: (query) => store.listEntityRelationships(query),
    upsertRelationship: (payload) => store.upsertEntityRelationship(payload),
    revokeRelationship: (payload) => store.revokeEntityRelationship(payload)
  });
  const entryProjection = createEntryIdentityProjectionService({
    readEntry: (entryId) => store.readEntryById(entryId),
    registerIdentity: (payload) => store.registerEntityIdentity(payload),
    projectPersonCompanyRelationships: relationshipProjection.projectPersonCompanyRelationships
  });
  const overseasProjection = createUsCompanyIdentityProjectionService({
    registerIdentity: (payload) => store.registerEntityIdentity(payload)
  });
  const investorRelationshipProjection = createInvestorCompanyRelationshipProjectionService({
    readFundingBundle: (companyId) => store.readUsCompanyFundingBundle(companyId),
    findIdentityByResource: (query) => store.findEntityIdentityByResource(query),
    registerIdentity: (payload) => store.registerEntityIdentity(payload),
    listRelationships: (query) => store.listEntityRelationships(query),
    upsertRelationship: (payload) => store.upsertEntityRelationship(payload),
    revokeRelationship: (payload) => store.revokeEntityRelationship(payload)
  });
  const service = createEntityIdentityBackfillService({
    readEntriesByType: (type) => store.readEntriesByType(type),
    readUsCompanies: () => store.readUsCompanyRecords(),
    projectEntryIdentity: entryProjection.projectEntryIdentity,
    projectUsCompanyIdentity: overseasProjection.projectPublishedUsCompany,
    projectUsCompanyFundingRelationships:
      investorRelationshipProjection.projectUsCompanyFundingRelationships
  });
  try {
    const result = await service.run(options);
    if (options.execute) {
      const audit = await store.recordAuditEvent({
        id: `entity_identity_backfill_${Date.now()}`,
        type: "entity.identity.backfill.completed",
        at: new Date().toISOString(),
        detail: {
          actor: "entity-identity-backfill",
          selected: result.selected,
          projected: result.projected,
          failed: result.failed,
          expectedCommit: options.expectedCommit
        }
      });
      if (!audit?.ok) throw new Error(audit?.error || "identity backfill audit failed");
    }
    writeStdout(JSON.stringify(result, null, 2));
    if (result.failed) process.exitCode = 1;
  } finally {
    await store.close?.();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    writeStderr(error.stack || error.message || String(error));
    process.exitCode = 1;
  });
}

export { main, parseArgs };
