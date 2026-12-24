"use strict";
const { normalizeEmbeddingIdentity, embeddingIdentityKey, embedWithIdentity } = require("../shared-ai/embedding-identity.js");

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  createDerivedArtifactState,
  createDerivedArtifactDescriptor,
  isDerivedArtifactCurrent
} = require("../shared/derived-artifact-model.js");
const {
  attachDistilledSearchDocument,
  attachEntrySearchDocument,
  shouldAiDistillSearchDocument
} = require("./entry-search-document-service.js");

function createEntrySearchIndexService({
  vectorStore,
  embeddingService,
  readEntryById,
  updateEntrySearchDocument = null,
  distillSearchDocument = null,
  resolveDistillationIdentity = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function indexEntry({ entryId, entry = null, context = {} } = {}) {
    const id = String(entryId || entry?.id || "").trim();
    if (!id) return Result.fail("entryId required");
    if (!vectorStore?.isEnabled?.()) {
      return Result.ok({ entryId: id, skipped: true, reason: "vector-store-disabled" });
    }
    const storedEntry = entry || await readEntryById?.(id);
    if (!storedEntry) return Result.fail("Entry not found", { entryId: id });
    let projected = attachEntrySearchDocument(storedEntry, { now });
    const distillationIdentity = normalizeDistillationIdentity(resolveDistillationIdentity?.());
    if (
      shouldAiDistillSearchDocument(storedEntry)
      && typeof distillSearchDocument === "function"
      && !isReusableAiSearchDocument(projected, distillationIdentity)
    ) {
      const distilled = await distillSearchDocument(storedEntry, context);
      if (distilled?.ok && distilled.artifact) {
        projected = attachDistilledSearchDocument(storedEntry, distilled.artifact, {
          provider: distillationIdentity.provider,
          model: distilled.model,
          promptVersion: distillationIdentity.promptVersion,
          now
        });
      }
    }
    if (projected !== storedEntry && typeof updateEntrySearchDocument === "function") {
      const writeResult = await updateEntrySearchDocument(id, {
        searchDocument: projected.searchDocument,
        searchDocumentMeta: projected.searchDocumentMeta
      }, { owner: "entry.search_index" });
      if (writeResult?.ok === false) {
        await audit.record("entry.search_document.write_failed", {
          actor: "EntrySearchIndexService",
          entryId: id,
          reason: writeResult.error || "write failed"
        }).catch(() => {});
      }
    }
    const searchDocument = String(projected.searchDocument || "").trim();
    if (!searchDocument) return Result.fail("Search document is empty", { entryId: id });
    const sourceId = entrySearchSourceId(id);
    let embeddingIdentity = normalizeEmbeddingIdentity(await embeddingService.resolveEmbeddingIdentity?.());
    let derivation = createEntrySearchDerivation(projected, embeddingIdentity);
    const current = typeof vectorStore.readDocumentState === "function"
      ? await vectorStore.readDocumentState(sourceId)
      : null;
    if (current && isDerivedArtifactCurrent(current.metadata, derivation)) {
      await audit.record("entry.search_index.completed", {
        actor: "EntrySearchIndexService",
        entryId: id,
        entryType: projected.type || "",
        method: projected.searchDocumentMeta?.method || "structured",
        chars: searchDocument.length,
        unchanged: 1,
        embedded: 0
      }).catch(() => {});
      return Result.ok({
        entryId: id,
        method: projected.searchDocumentMeta?.method || "structured",
        chars: searchDocument.length,
        embeddingDim: current.chunks?.[0]?.embeddingDim || 0,
        skipped: true,
        reason: "unchanged"
      });
    }
    const generated = await embedWithIdentity(embeddingService, [searchDocument], context);
    const [embedding] = generated.vectors;
    if (!embedding?.length) return Result.fail("Embedding is empty", { entryId: id });
    const resolvedIdentity = generated.identity;
    if (embeddingIdentityKey(resolvedIdentity) !== embeddingIdentityKey(embeddingIdentity)) {
      embeddingIdentity = resolvedIdentity;
      derivation = createEntrySearchDerivation(projected, embeddingIdentity);
    }
    const writeDocument = vectorStore.reconcileDocument || vectorStore.upsertDocument;
    const result = await writeDocument.call(vectorStore, {
      document: {
        id: sourceId,
        sourceId,
        companyName: projected.title || "",
        title: projected.title || "",
        sourceType: "wiki-entry",
        trustPriority: "entry",
        uri: "",
        archivePath: "",
        markdownPath: "",
        contentHash: projected.searchDocumentMeta?.sourceHash || "",
        metadata: {
          resourceType: "wiki-entry",
          entryId: id,
          entryType: projected.type || "",
          sourceTitle: projected.title || "",
          searchDocumentMethod: projected.searchDocumentMeta?.method || "structured",
          derivation
        }
      },
      chunks: [{
        id: `${sourceId}:chunk:0`,
        index: 0,
        trustPriority: "entry",
        content: searchDocument,
        contentHash: projected.searchDocumentMeta?.sourceHash || "",
        tokenEstimate: Math.ceil(searchDocument.length / 2),
        embedding,
        embeddingDim: embedding.length,
        embeddingModel: embeddingIdentityKey(embeddingIdentity),
        metadata: {
          resourceType: "wiki-entry",
          entryId: id,
          entryType: projected.type || "",
          derivation
        }
      }],
      executionLease: context.executionLease,
      expectedState: createDerivedArtifactState(current)
    });
    if (result?.conflict) {
      return Result.fail("Entry search index changed concurrently", {
        entryId: id,
        conflict: true,
        reason: result.reason || "document-state-changed"
      });
    }
    if (!result?.ok) return Result.fail(result?.error || "Vector index failed", { entryId: id, code: result?.code, retryable: result?.retryable === true });
    await audit.record("entry.search_index.completed", {
      actor: "EntrySearchIndexService",
      entryId: id,
      entryType: projected.type || "",
      method: projected.searchDocumentMeta?.method || "structured",
      chars: searchDocument.length,
      embeddingDim: embedding.length,
      unchanged: 0,
      embedded: 1
    }).catch(() => {});
    return Result.ok({
      entryId: id,
      method: projected.searchDocumentMeta?.method || "structured",
      chars: searchDocument.length,
      embeddingDim: embedding.length
    });
  }

  async function deleteEntry(entryId) {
    const id = String(entryId || "").trim();
    if (!id || !vectorStore?.deleteBySourceIds) {
      return Result.ok({ entryId: id, deletedDocuments: 0, skipped: true });
    }
    return vectorStore.deleteBySourceIds([entrySearchSourceId(id)]);
  }

  return { deleteEntry, indexEntry };
}

function createEntrySearchDerivation(entry = {}, embeddingIdentity = {}) {
  const meta = entry.searchDocumentMeta || {};
  return createDerivedArtifactDescriptor({
    artifactType: "entry-search-vector",
    transformKey: meta.method === "ai" ? "ai-search-document" : "structured-search-document",
    transformVersion: meta.version || 1,
    sourceRevision: meta.sourceHash || "",
    dependencies: {
      distillationModel: meta.model || "",
      distillationProvider: meta.provider || "",
      distillationPromptVersion: Number(meta.promptVersion || 0),
      embedding: embeddingIdentity
    }
  });
}

function normalizeDistillationIdentity(identity) {
  if (!identity || typeof identity !== "object") return { provider: "", model: "", promptVersion: 1 };
  return {
    provider: String(identity.provider || ""),
    model: String(identity.model || ""),
    promptVersion: Number(identity.promptVersion || 1)
  };
}

function isReusableAiSearchDocument(entry = {}, identity = {}) {
  const meta = entry.searchDocumentMeta || {};
  return Boolean(
    String(entry.searchDocument || "").trim()
    && meta.method === "ai"
    && Number(meta.promptVersion || 0) === Number(identity.promptVersion || 0)
    && (!identity.provider || meta.provider === identity.provider)
    && (!identity.model || meta.model === identity.model)
  );
}

function entrySearchSourceId(entryId = "") {
  return `wiki-entry:${String(entryId || "").trim()}`;
}

module.exports = {
  createEntrySearchIndexService,
  createEntrySearchDerivation,
  entrySearchSourceId
};
