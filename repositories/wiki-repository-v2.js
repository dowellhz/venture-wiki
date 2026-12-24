function createWikiRepositoryV2({ postgresWikiStore = null } = {}) {
  const requireStore = createStoreMethodResolver(postgresWikiStore);

  const entries = {
    async getById(entryId, options = {}) {
      void options;
      return requireStore("readEntryById")(entryId);
    },

    async delete(entryId, options = {}) {
      return requireStore("deleteEntryRecord")(entryId, options);
    },

    async findByNames(names = []) {
      return requireStore("readEntriesByNames")(names);
    },

    async listByType(entryType) {
      return requireStore("readEntriesByType")(entryType);
    },

    async commitPersonEnrichmentMutation(payload = {}) {
      return requireStore("commitPersonEnrichmentMutation")(payload);
    },

    async updateCompanyPeopleLinks(entryId, peopleLinks, options = {}) {
      return requireStore("updateCompanyPeopleLinks")(entryId, peopleLinks, options);
    },

    async applyCompanyDirectoryClassification(payload = {}) {
      return requireStore("applyCompanyDirectoryClassification")(payload);
    },

    async updateSearchDocument(entryId, artifact, options = {}) {
      return requireStore("updateEntrySearchDocument")(entryId, artifact, options);
    },

    async updateCompanyAutoRemediationState(entryId, value, options = {}) {
      return requireStore("updateCompanyAutoRemediationState")(entryId, value, options);
    },

    async updateCompanyProfileLineage(entryId, patch, options = {}) {
      return requireStore("updateCompanyProfileLineage")(entryId, patch, options);
    },

    async listCompanyRefs() {
      return requireStore("readCompanyEntryRefs")();
    },

    async searchText(query, options = {}) {
      return requireStore("searchEntriesByText")(query, options);
    },

    async countBySourceId(sourceId) {
      return requireStore("countEntriesBySourceId")(sourceId);
    },

    async recordVersionAndUpdatePointer(payload) {
      return requireStore("recordEntryVersionAndUpdatePointer")(payload);
    }
  };

  const drafts = {
    async getById(draftId) {
      return requireStore("readDraftById")(draftId);
    },

    async upsert(draft) {
      return requireStore("writeDraftRecord")(draft);
    },

    async readApprovalBundle(draftId) {
      return requireStore("readDraftApprovalState")(draftId);
    },

    async readApprovalContext(draft) {
      return requireStore("readDraftApprovalContext")(draft);
    },

    async commitApproval(payload) {
      return requireStore("commitApprovedDraftState")(payload);
    },

    async commitBlockedQualityDecision(payload) {
      return requireStore("commitBlockedDraftQualityDecision")(payload);
    },

    async reject(payload) {
      return requireStore("rejectDraftRecord")(payload);
    }
  };

  const sources = {
    async getById(sourceId, options = {}) {
      void options;
      return requireStore("readSourceById")(sourceId);
    },

    async getByIds(sourceIds = []) {
      return requireStore("readSourcesByIds")(sourceIds);
    },

    async upsert(source) {
      return requireStore("writeSourceRecord")(source);
    },

    async listLinkedIds() {
      return requireStore("readSourceIdsLinkedToEntriesOrDrafts")();
    }
  };

  const regeneration = {
    async readEntrySourceBundle(entryId) {
      return requireStore("readEntrySourceState")(entryId);
    },

    async commitDraft(payload) {
      return requireStore("commitRegenerationDraftState")(payload);
    }
  };

  const ingest = {
    async readContext(query = {}) {
      return requireStore("readIngestContext")(query);
    },

    async commitResult(payload) {
      return requireStore("commitIngestResultState")(payload);
    },

    async commitResults(results = [], options = {}) {
      const committed = [];
      for (const result of Array.isArray(results) ? results : []) {
        if (!result || result.skipped || result.duplicateSource) {
          committed.push({ ok: true, skipped: true });
          continue;
        }
        committed.push(await ingest.commitResult({
          source: result.source || null,
          ...(result.sources?.length ? { sources: result.sources } : {}),
          draft: result.draft || null,
          pipelineItem: result.pipelineItem || null,
          ...(options.publicationInputs?.[result.draft?.id] ? { publicationInput: options.publicationInputs[result.draft.id] } : {}),
          ...(options.executionLease ? { executionLease: options.executionLease } : {})
        }));
      }
      const failed = committed.find((item) => !item?.ok);
      return failed ? { ...failed, ok: false, error: failed.error || "Ingest commit failed", results: committed } : { ok: true, results: committed };
    }
  };

  const jobs = {
    async list() {
      return requireStore("readJobs")();
    },

    async writeAll(records = []) {
      return requireStore("writeJobs")(records);
    },

    async getById(jobId) {
      return requireStore("findJob")(jobId);
    },

    async upsert(job) {
      return requireStore("upsertJob")(job);
    }
  };

  const identities = {
    async register(payload = {}) {
      return requireStore("registerEntityIdentity")(payload);
    },

    async findAliasCandidates(query = {}) {
      return requireStore("findEntityAliasCandidates")(query);
    },

    async findIdentifierCandidates(query = {}) {
      return requireStore("findEntityIdentifierCandidates")(query);
    },

    async recordResolutionDecision(decision = {}) {
      return requireStore("recordEntityResolutionDecision")(decision);
    },

    async readMetrics() {
      return requireStore("readEntityIdentityMetrics")();
    },

    async splitRedirect(payload = {}) {
      return requireStore("splitEntityIdentityRedirect")(payload);
    },

    async upsertRelationship(payload = {}) {
      return requireStore("upsertEntityRelationship")(payload);
    },

    async revokeRelationship(payload = {}) {
      return requireStore("revokeEntityRelationship")(payload);
    },

    async listRelationships(query = {}) {
      return requireStore("listEntityRelationships")(query);
    },

    async findByResource(query = {}) {
      return requireStore("findEntityIdentityByResource")(query);
    },

    async mergePeople(payload = {}) {
      return requireStore("commitPersonIdentityMerge")(payload);
    }
  };

  async function withTransaction(callback) {
    const withClient = requireStore("withClient");
    return withClient(async (client) => callback(client));
  }

  return {
    entries,
    drafts,
    sources,
    regeneration,
    ingest,
    jobs,
    identities,
    withTransaction
  };
}

function createStoreMethodResolver(store) {
  return function requireStore(method) {
    if (!store || (typeof store.isEnabled === "function" && !store.isEnabled())) {
      throw new Error(`WikiRepositoryV2 requires Postgres for ${method}`);
    }
    if (typeof store[method] !== "function") {
      throw new Error(`WikiRepositoryV2 method not implemented: ${method}`);
    }
    return store[method].bind(store);
  };
}

module.exports = { createWikiRepositoryV2 };
