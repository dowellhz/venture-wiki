"use strict";

const { normalizeCompanyTaxonomy, getCompanyDirectoryTaxonomySignature } = require("../../../shared/company-investment-category-matcher.js");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const { Result } = require("../../../shared/result.js");
const { createAuditRecorder } = require("../../../shared/service-decorators.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const {
  COMMAND_FIELDS,
  mergeInvestmentField,
  normalizeExpectedRevision
} = require("./postgres-company-entry-command-utils.js");
const {
  createPostgresCompanyVersionedCommandStore
} = require("./postgres-company-versioned-command-store.js");

function createPostgresCompanyEntryCommandStore({
  withClient,
  upsertEntryWithClient,
  prepareEntryForStorage = async (entry) => ({ entry }),
  recordEntryVersionWithClient = null,
  appendOutboxEventWithClient = null,
  appendAuditEventWithClient = null,
  fallbackTaxonomy = [],
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const versionedCommands = createPostgresCompanyVersionedCommandStore({
    withClient,
    upsertEntryWithClient,
    prepareEntryForStorage,
    recordEntryVersionWithClient,
    appendOutboxEventWithClient,
    appendAuditEventWithClient
  });
  const hasVersionedClassificationBoundary = [
    recordEntryVersionWithClient,
    appendOutboxEventWithClient,
    appendAuditEventWithClient
  ].every((value) => typeof value === "function");

  async function applyCompanyDirectoryClassification(payload = {}) {
    if (hasVersionedClassificationBoundary) {
      return versionedCommands.applyCompanyDirectoryClassification(payload);
    }
    const classification = payload.classification;
    if (!classification?.categories?.length) return Result.fail("classification required");
    return executeCommand(payload.entryId, "company.directory_classification", (entry) => ({
      ...entry,
      directoryCategoryClassification: classification,
      sections: {
        ...(entry.sections || {}),
        投资领域: payload.investmentField || entry.sections?.投资领域 || ""
      },
      companyIntroData: mergeInvestmentField(entry.companyIntroData, payload.investmentField)
    }), payload);
  }
  async function updateCompanyPeopleLinks(entryId, peopleLinks, options = {}) {
    return executeCommand(entryId, "company.people_links", (entry) => ({
      ...entry,
      peopleLinks: Array.isArray(peopleLinks) ? peopleLinks : []
    }), options);
  }

  async function updateEntrySearchDocument(entryId, artifact = {}, options = {}) {
    return executeCommand(entryId, "entry.search_document", (entry) => ({
      ...entry,
      searchDocument: String(artifact.searchDocument || ""),
      searchDocumentMeta: artifact.searchDocumentMeta || null
    }), options, { requireCompany: false });
  }

  async function updateCompanyAutoRemediationState(entryId, autoRemediation, options = {}) {
    return executeCommand(entryId, "company.auto_remediation", (entry) => ({
      ...entry,
      autoRemediation: autoRemediation || null
    }), options);
  }

  async function updateCompanyRegion(entryId, region = {}, options = {}) {
    return executeCommand(entryId, "company.region", (entry) => ({
      ...entry,
      companyRegion: String(region.companyRegion || "UNKNOWN"),
      companyRegionDetails: region.companyRegionDetails || {}
    }), options);
  }

  async function updateCompanyProfileLineage(entryId, patch = {}, options = {}) {
    return executeCommand(entryId, "company.profile_lineage", (entry) => ({
      ...entry,
      fieldEvidence: Array.isArray(patch.fieldEvidence) ? patch.fieldEvidence : (entry.fieldEvidence || []),
      companyProfile: patch.companyProfile || entry.companyProfile || null,
      companyProfileQuality: patch.companyProfileQuality || entry.companyProfileQuality || null
    }), options);
  }

  async function executeCommand(entryId, command, mutate, options = {}, policy = {}) {
    const id = String(entryId || "").trim();
    const owner = String(options.owner || command).trim();
    if (!id) return Result.fail("entryId required");
    if (!COMMAND_FIELDS[command]) return Result.fail(`Unsupported entry command: ${command}`);
    let outcome;
    try {
      outcome = await withClient((client) => withTransaction(client, async (tx, { rollback }) => {
        if (command === "company.directory_classification" && options.executionLease) {
          const owned = await lockClassificationExecution(tx, options.executionLease, id);
          if (!owned.ok) return rollback(owned);
        }
        const locked = await tx.query(
          "SELECT data, revision FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE",
          [id]
        );
        const row = locked.rows?.[0];
        if (!row?.data) return Result.fail("Entry not found", { entryId: id });
        if (policy.requireCompany !== false && row.data.type !== "公司") {
          return Result.fail("Company entry required", { entryId: id });
        }
        const actualRevision = Number(row.revision || 0);
        const expectedRevision = normalizeExpectedRevision(options.expectedRevision);
        if (expectedRevision !== null && expectedRevision !== actualRevision) {
          return Result.fail("Entry revision conflict", {
            code: "ENTRY_REVISION_CONFLICT",
            entryId: id,
            expectedRevision,
            actualRevision,
            owner,
            staleWriteRejected: true
          });
        }
        if (options.expectedEntry && stableSerialize(row.data) !== stableSerialize(options.expectedEntry)) {
          return Result.fail("Classification input changed", { code: "ENTRY_REVISION_CONFLICT", entryId: id, staleWriteRejected: true });
        }
        if (options.executionLease && row.data.status !== "已发布") {
          return Result.fail("Classification requires published entry", { code: "ENTRY_REVISION_CONFLICT", entryId: id });
        }
        if (command === "company.directory_classification" && options.expectedTaxonomy !== undefined) {
          await tx.query("INSERT INTO wiki_app_state (key,value) VALUES ('companyTaxonomy','[]'::jsonb) ON CONFLICT (key) DO NOTHING");
          const taxonomyRow = (await tx.query("SELECT value FROM wiki_app_state WHERE key='companyTaxonomy' FOR SHARE")).rows?.[0];
          const configured = normalizeCompanyTaxonomy(taxonomyRow?.value);
          const taxonomy = configured.length ? configured : fallbackTaxonomy;
          if (getCompanyDirectoryTaxonomySignature(taxonomy) !== getCompanyDirectoryTaxonomySignature(options.expectedTaxonomy)) {
            return rollback(Result.fail("Classification taxonomy changed", { code: "CLASSIFICATION_TAXONOMY_CONFLICT", entryId: id }));
          }
        }
        const current = { ...row.data };
        const next = mutate(current);
        await upsertEntryWithClient(tx, next);
        if (command === "company.directory_classification" && options.executionLease) {
          const owned = await lockClassificationExecution(tx, options.executionLease, id);
          if (!owned.ok) return rollback(owned);
        }
        return Result.ok({
          entryId: id,
          entry: next,
          owner,
          command,
          previousRevision: actualRevision,
          revision: actualRevision + 1,
          fields: COMMAND_FIELDS[command]
        });
      }));
    } catch (error) {
      outcome = Result.fail(error, { entryId: id, owner, command });
    }
    await recordCommandAudit(outcome, { entryId: id, owner, command });
    return outcome;
  }

  async function recordCommandAudit(result, detail) {
    const conflict = result?.code === "ENTRY_REVISION_CONFLICT";
    await audit.record(conflict ? "entry.revision.conflict" : "entry.command.write", {
      ...detail,
      ok: result?.ok === true,
      revision: result?.revision,
      previousRevision: result?.previousRevision,
      expectedRevision: result?.expectedRevision,
      actualRevision: result?.actualRevision,
      staleWriteRejected: conflict,
      error: result?.ok === false ? String(result.error || "") : ""
    }).catch(() => {});
  }

  return {
    ...versionedCommands,
    applyCompanyDirectoryClassification,
    updateCompanyAutoRemediationState,
    updateCompanyRegion,
    updateCompanyProfileLineage,
    updateCompanyPeopleLinks,
    updateEntrySearchDocument
  };
}

async function lockClassificationExecution(client, execution, entryId) {
  const owned = await lockJobExecutionWithClient(client, execution);
  if (!owned.ok) return owned;
  const job = (await client.query("SELECT job_type, payload FROM wiki_jobs WHERE id=$1", [execution.jobId])).rows?.[0];
  return job?.job_type === "company-directory-classification" && job.payload?.entryId === entryId
    ? owned : Result.fail("Classification job binding changed", { code: "CLASSIFICATION_EXECUTION_CONFLICT" });
}

module.exports = {
  COMMAND_FIELDS,
  createPostgresCompanyEntryCommandStore,
  mergeInvestmentField
};
