"use strict";

const { readDetailPart } = require("../shared/detail-read-retry.js");
const { Result } = require("../shared/result.js");

function createEntryDetailQueryService({
  readEntryById,
  readDraftById,
  readSourcesByIds,
  isPrimaryStoreEnabled = () => true,
  readEntryBundle,
  listSourceProcessingAttempts,
  attachEvidenceFieldMappings = (attempts) => attempts,
  refreshCompanyNameEvidence = (entry) => entry
} = {}) {
  async function readDetail(message = {}, collaborators = {}) {
    const id = String(message.entryId || "").trim();
    if (!id) return Result.fail("entryId required", { status: 400 });
    if (typeof readEntryById === "function"
      && typeof readSourcesByIds === "function"
      && isPrimaryStoreEnabled()) {
      const entry = await readDetailPart(() => readEntryById(id));
      if (!entry) return Result.fail("Entry not found", { status: 404 });
      const [sources, attempts, qualityDecision] = await Promise.all([
        readDetailPart(() => readSourcesByIds(entry.sourceIds || [])),
        readProcessingAttempts(id),
        readDetailPart(() => readQualityDecision(collaborators, id))
      ]);
      return buildDetail({ entry, sources, attempts, qualityDecision });
    }
    if (typeof readEntryBundle === "function") {
      const bundle = await readEntryBundle(id);
      if (!bundle?.entry) return Result.fail("Entry not found", { status: 404 });
      const sourceIds = new Set(bundle.entry.sourceIds || []);
      const sources = Array.isArray(bundle.state?.sources)
        ? bundle.state.sources.filter((source) => !sourceIds.size || sourceIds.has(source.id))
        : [];
      const attempts = await readProcessingAttempts(id);
      return buildDetail({ entry: bundle.entry, sources, attempts, qualityDecision: null });
    }
    return Result.fail("Entry repository not enabled", { status: 503 });
  }

  async function readDraftDetail(message = {}, collaborators = {}) {
    const id = String(message.draftId || "").trim();
    if (!id) return Result.fail("draftId required", { status: 400 });
    if (typeof readDraftById !== "function" || typeof readSourcesByIds !== "function") {
      return Result.fail("Draft repository not enabled", { status: 503 });
    }
    const draft = await readDraftById(id);
    if (!draft) return Result.fail("Draft not found", { status: 404 });
    const [sources, qualityDecision] = await Promise.all([
      readSourcesByIds(draft.sourceIds || []),
      readQualityDecision(collaborators, id, "draft")
    ]);
    return Result.ok({ draft, sources, qualityDecision });
  }

  async function readProcessingAttempts(entryId) {
    if (typeof listSourceProcessingAttempts !== "function") return [];
    try {
      return await listSourceProcessingAttempts({ ownerType: "entry", ownerId: entryId, limit: 30 });
    } catch {
      return [];
    }
  }

  async function readQualityDecision(collaborators, entryId, subjectType = "entry") {
    if (typeof collaborators.readLatestQualityDecision !== "function") return null;
    return collaborators.readLatestQualityDecision({ subjectType, subjectId: entryId });
  }

  function buildDetail({ entry, sources, attempts, qualityDecision }) {
    return Result.ok({
      entry: refreshCompanyNameEvidence(entry, sources),
      sources,
      sourceProcessingAttempts: attachEvidenceFieldMappings(attempts, entry.fieldEvidence),
      qualityDecision
    });
  }

  return Object.freeze({ readDetail, readDraftDetail });
}

module.exports = { createEntryDetailQueryService };
