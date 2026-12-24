const { readMaterialArchiveManifest } = require("./material-archive-manifest-reader.js");
const { createMaterialDocumentDerivation, createMaterialChunkDerivation } = require("./material-vector-derivation.js");
const { readMaterialArchiveSnapshot } = require("./material-archive-snapshot.js");
const { validateMaterialArchiveIdentity } = require("./material-archive-identity.js");
const { Result } = require("../../shared/result.js");
const { normalizeEmbeddingIdentity, embeddingIdentityKey, embedWithIdentity } = require("../../shared-ai/embedding-identity.js");
const { MATERIAL_ARCHIVE_DEFAULT_LIMITS } = require("../../shared/resource-limit-contracts.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const {
  buildDocumentId,
  buildChunkId,
  stableHash,
  estimateTokens
} = require("../../shared/vector-document-utils.js");
const { access, readdir, readFile } = require("node:fs/promises");
const path = require("node:path");
const { chunkText } = require("../../rag/embedding-rag-service.js");
const {
  createDerivedArtifactState,
  isDerivedArtifactCurrent,
  planDerivedArtifactSet
} = require("../../shared/derived-artifact-model.js");
const {
  createMaterialDocument,
  createMaterialDocumentsFromIngest,
  isUsefulCleanedDocument
} = require("./material-document.js");

function createMaterialVectorIndexer({
  readRuntimeEnv = () => "",
  vectorStore,
  embeddingService,
  intakeRules,
  normalizeWikiText,
  cleanPublicPageText,
  appendAuditEvent = async () => {},
  archiveLimits = MATERIAL_ARCHIVE_DEFAULT_LIMITS
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function indexMaterial({ source, material, companyName, cleanedText, archivePath, context = {} }) {
    if (!vectorStore?.isEnabled?.()) return { ok: false, skipped: true, reason: "postgres-disabled" };
    const documents = buildIndexDocuments({ source, material, companyName, cleanedText, archivePath, normalizeWikiText, cleanPublicPageText });
    return indexDocuments({ source, companyName, documents, cleanupAllowed: true, context });
  }

  async function indexArchivedMaterial({ source, companyName, archivePath, context = {}, sourceVersion }) {
    if (!vectorStore?.isEnabled?.()) return { ok: false, skipped: true, reason: "postgres-disabled" };
    const documents = await buildIndexDocumentsFromArchive({ source, companyName, archivePath, normalizeWikiText, cleanPublicPageText, limits: archiveLimits });
    return indexDocuments({
      source,
      companyName,
      documents,
      context,
      sourceVersion,
      cleanupAllowed: documents.reconciliationSafe !== false
    });
  }

  async function indexDocuments({ source, companyName, documents, cleanupAllowed = true, context = {}, sourceVersion }) {
    context.signal?.throwIfAborted();
    let indexedDocuments = 0;
    let indexedChunks = 0;
    let retainedChunks = 0;
    const stats = createReconciliationStats();
    const chunking = {
      size: intakeRules.rag?.chunkSize || 1400,
      overlap: intakeRules.rag?.chunkOverlap || 180
    };
    const retainedDocumentIds = [];
    const sourceSnapshot = typeof vectorStore.readDocumentStatesBySourceId === "function"
      ? await vectorStore.readDocumentStatesBySourceId(source.id)
      : null;
    let reconciliationConflict = false;
    for (const document of documents) {
      context.signal?.throwIfAborted();
      const current = typeof vectorStore.readDocumentState === "function"
        ? await vectorStore.readDocumentState(document.id)
        : null;
      let embeddingIdentity = await resolveEmbeddingIdentity(embeddingService, context);
      let documentDerivation = createMaterialDocumentDerivation(document, chunking, embeddingIdentity);
      const chunks = chunkText(document.markdown, {
        chunkSize: chunking.size,
        chunkOverlap: chunking.overlap
      }).map((chunk, index) => ({
        id: buildChunkId(document.id, index),
        index,
        trustPriority: chunk.priority || document.trustPriority || "",
        content: chunk.text,
        contentHash: stableHash(chunk.text),
        tokenEstimate: estimateTokens(chunk.text),
        metadata: {
          chunkId: chunk.id,
          markdownPath: document.markdownPath,
          derivation: createMaterialChunkDerivation(chunk.text, chunking, embeddingIdentity)
        }
      }));
      if (!chunks.length) continue;
      retainedDocumentIds.push(document.id);
      retainedChunks += chunks.length;
      let plan = planDerivedArtifactSet({
        desired: chunks,
        current: current?.chunks || [],
        keyOf: (chunk) => chunk.id
      });
      let changedIds = changedArtifactIds(plan);
      let changedChunks = chunks.filter((chunk) => changedIds.has(chunk.id));
      const embeddingsById = new Map();
      const resolvedIdentity = await embedChangedChunks(changedChunks, embeddingService, embeddingsById, context) || embeddingIdentity;
      if (embeddingIdentityKey(resolvedIdentity) !== embeddingIdentityKey(embeddingIdentity)) {
        embeddingIdentity = resolvedIdentity;
        documentDerivation = createMaterialDocumentDerivation(document, chunking, embeddingIdentity);
        chunks.forEach((chunk) => {
          chunk.metadata.derivation = createMaterialChunkDerivation(chunk.content, chunking, embeddingIdentity);
        });
        plan = planDerivedArtifactSet({
          desired: chunks,
          current: current?.chunks || [],
          keyOf: (chunk) => chunk.id
        });
        changedIds = changedArtifactIds(plan);
        changedChunks = chunks.filter((chunk) => changedIds.has(chunk.id));
        const additionalIdentity = await embedChangedChunks(
          changedChunks.filter((chunk) => !embeddingsById.has(chunk.id)),
          embeddingService,
          embeddingsById,
          context
        );
        if (additionalIdentity && embeddingIdentityKey(additionalIdentity) !== embeddingIdentityKey(embeddingIdentity)) {
          throw new Error("Embedding space changed between material batches; index write cancelled");
        }
      }
      changedChunks.forEach((chunk) => {
        chunk.embedding = embeddingsById.get(chunk.id) || [];
        chunk.embeddingDim = chunk.embedding.length || 0;
        chunk.embeddingModel = embeddingIdentityKey(embeddingIdentity) || inferEmbeddingModel(chunk.embeddingDim, readRuntimeEnv);
      });
      chunks.forEach((chunk) => {
        if (!changedIds.has(chunk.id)) chunk.preserveExisting = true;
      });
      const derivedDocument = {
        ...document,
        metadata: { ...(document.metadata || {}), derivation: documentDerivation }
      };
      const documentChanged = !current || !isDerivedArtifactCurrent(current.metadata, documentDerivation) || plan.deleted.length > 0;
      if (!documentChanged && changedChunks.length === 0) {
        stats.documents.unchanged += 1;
        stats.chunks.unchanged += plan.unchanged.length;
        continue;
      }
      context.signal?.throwIfAborted();
      const writeDocument = vectorStore.reconcileDocument || vectorStore.upsertDocument;
      const result = await writeDocument.call(vectorStore, {
        document: derivedDocument,
        chunks,
        executionLease: context.executionLease,
        sourceVersion,
        expectedState: createDerivedArtifactState(current)
      });
      if (!result?.ok && !result?.conflict) return result || Result.fail("Vector write was not confirmed");
      if (result.ok) {
        indexedDocuments += 1;
        indexedChunks += changedChunks.length;
        stats.documents[current ? "updated" : "inserted"] += 1;
        stats.chunks.inserted += plan.inserted.length;
        stats.chunks.updated += plan.updated.length;
        stats.chunks.unchanged += plan.unchanged.length;
        stats.chunks.deleted += plan.deleted.length;
      } else if (result?.conflict) {
        reconciliationConflict = true;
        stats.documents.conflicted += 1;
      }
    }
    context.signal?.throwIfAborted();
    const canCleanup = cleanupAllowed && !reconciliationConflict;
    if (canCleanup && retainedDocumentIds.length && typeof vectorStore.deleteUnlistedDocumentsBySourceId === "function") {
      const cleanupOptions = Array.isArray(sourceSnapshot)
        ? {
            deletableDocuments: sourceSnapshot
              .filter((document) => !retainedDocumentIds.includes(document.id))
              .map(createDerivedArtifactState)
          }
        : undefined;
      const cleanup = await vectorStore.deleteUnlistedDocumentsBySourceId(
        source.id,
        retainedDocumentIds,
        { ...cleanupOptions, executionLease: context.executionLease, sourceVersion }
      );
      if (!cleanup?.ok) return cleanup || Result.fail("Vector cleanup was not confirmed");
      stats.documents.deleted += Number(cleanup.deletedDocuments || 0);
    }
    await audit.record("postgres.vector_index", {
      actor: "MaterialVectorIndexer",
      sourceId: source.id,
      companyName,
      documents: indexedDocuments,
      chunks: indexedChunks,
      totalDocuments: retainedDocumentIds.length,
      totalChunks: retainedChunks,
      cleanupAllowed: canCleanup,
      reconciliation: stats
    });
    return {
      ok: !reconciliationConflict,
      retryable: reconciliationConflict,
      reason: reconciliationConflict ? "vector-reconciliation-conflict" : "",
      documents: indexedDocuments,
      chunks: indexedChunks,
      totalDocuments: retainedDocumentIds.length,
      totalChunks: retainedChunks,
      reconciliation: stats
    };
  }

  return { indexMaterial, indexArchivedMaterial };
}

function buildIndexDocuments({ source, material, companyName, cleanedText, archivePath, normalizeWikiText, cleanPublicPageText }) {
  return createMaterialDocumentsFromIngest({ source, material, companyName, cleanedText, archivePath, normalizeWikiText, cleanPublicPageText })
    .map((document) => ({
      ...document,
      id: buildDocumentId(document.sourceId, document.name),
    contentHash: stableHash(document.markdown || "")
  }));
}

async function buildIndexDocumentsFromArchive({ source, companyName, archivePath, normalizeWikiText, cleanPublicPageText, limits = MATERIAL_ARCHIVE_DEFAULT_LIMITS }) {
  const manifestResult = await readMaterialArchiveManifest(archivePath, { maxBytes: limits.manifestBytes });
  if (!manifestResult.ok) throw Object.assign(new Error(manifestResult.error), { code: manifestResult.code });
  const manifest = manifestResult.value;
  const identity = validateMaterialArchiveIdentity({ source, manifest, archivePath });
  if (!identity.ok) throw Object.assign(new Error(identity.error), { code: identity.code });
  let snapshot;
  if (manifest.integrity) {
    const verified = await readMaterialArchiveSnapshot({ archivePath, manifest, limits });
    if (!verified.ok) throw Object.assign(new Error(verified.error), { code: verified.code });
    snapshot = verified.snapshot;
  }
  const readText = snapshot ? async filePath => snapshot.readText(path.relative(archivePath, filePath).split(path.sep).join("/")) : readOptionalFile;
  const archiveComplete = snapshot ? true : await inspectArchiveCompleteness(archivePath, manifest, manifestResult.valid);
  if (identity.versioned && !archiveComplete) {
    throw Object.assign(new Error("已发布归档的必要文件缺失或损坏"), { code: "MATERIAL_ARCHIVE_INCOMPLETE" });
  }
  const resolvedCompanyName = String(companyName || manifest.companyName || source.companyName || source.title || "").trim();
  const normalize = typeof normalizeWikiText === "function"
    ? (text) => normalizeWikiText(text, { keepParagraphs: true }).trim()
    : (text) => String(text || "").trim();
  const clean = typeof cleanPublicPageText === "function"
    ? (text) => cleanPublicPageText(normalize(text)).trim()
    : normalize;
  const base = {
    sourceId: source.id,
    companyName: resolvedCompanyName,
    title: source.title || manifest.title || resolvedCompanyName,
    sourceType: source.type || source.sourceType || manifest.type || "",
    archivePath,
    metadata: {
      sourceTitle: source.title || manifest.title || "",
      sourcePath: source.path || manifest.path || "",
      originalPath: source.originalPath || manifest.originalPath || ""
    }
  };
  const documents = [];
  const uploaded = clean(await readText(path.join(archivePath, "uploaded.md")));
  if (uploaded) {
    documents.push(createMaterialDocument({
      ...base,
      kind: "upload",
      name: "uploaded.md",
      uri: source.originalPath || source.path || manifest.originalPath || manifest.path || "",
      markdownPath: `${archivePath}/uploaded.md`,
      markdown: uploaded
    }));
  }
  const cleaned = clean(await readText(path.join(archivePath, "cleaned.md")));
  if (isUsefulCleanedDocument(cleaned, { title: base.title, companyName: resolvedCompanyName, uploaded })) {
    documents.push(createMaterialDocument({
      ...base,
      kind: "generated",
      name: "cleaned.md",
      markdownPath: `${archivePath}/cleaned.md`,
      markdown: cleaned
    }));
  }
  const publicPages = await readArchivedPublicPages(path.join(archivePath, "public-pages"), { readText, names: snapshot?.pageNames });
  for (const [index, page] of publicPages.entries()) {
    const markdown = clean(page.markdown || [
      page.title ? `# ${page.title}` : "# 未命名网页",
      page.url ? `URL: ${page.url}` : "",
      page.extractionEngine ? `Extractor: ${page.extractionEngine}` : "",
      page.rawMarkdown || page.rawText || page.searchSummary || page.searchSnippet || ""
    ].filter(Boolean).join("\n\n"));
    if (!markdown) continue;
    const name = `public-pages/page-${String(index + 1).padStart(2, "0")}.md`;
    documents.push(createMaterialDocument({
      ...base,
      kind: "public",
      name,
      title: page.title || base.title,
      uri: page.url || "",
      markdownPath: `${archivePath}/${name}`,
      markdown,
      metadata: { ...base.metadata, query: page.query || "", intent: page.intent || "" }
    }));
  }
  const result = documents
    .map((document) => ({
      ...document,
      id: buildDocumentId(document.sourceId, document.name),
      contentHash: stableHash(document.markdown || "")
    }))
    .sort((a, b) => b.trustScore - a.trustScore);
  result.reconciliationSafe = archiveComplete;
  return result;
}

async function inspectArchiveCompleteness(archivePath, manifest, manifestValid) {
  if (!manifestValid) return false;
  const requiredFiles = ["uploaded.md", "cleaned.md"];
  if (!(await Promise.all(requiredFiles.map((name) => fileExists(path.join(archivePath, name))))).every(Boolean)) return false;
  const expectedPages = Number(manifest.publicPageCount || 0);
  let names = [];
  try {
    names = await readdir(path.join(archivePath, "public-pages"));
  } catch {
    return expectedPages === 0;
  }
  const pageJsonNames = names.filter((name) => /^page-\d+\.json$/i.test(name));
  if (pageJsonNames.length !== expectedPages) return false;
  const results = await Promise.all(pageJsonNames.map((name) => readJsonFileWithStatus(path.join(archivePath, "public-pages", name))));
  if (!results.every((result) => result.valid)) return false;
  if (manifest.archiveFormatVersion === 2) {
    return (await Promise.all(pageJsonNames.map(name => fileExists(path.join(archivePath, "public-pages", name.replace(/\.json$/i, ".md")))))).every(Boolean);
  }
  return true;
}

async function readArchivedPublicPages(pageDir, { readText = readOptionalFile, names: suppliedNames } = {}) {
  let names = [];
  try {
    names = suppliedNames || await readdir(pageDir);
  } catch {
    return [];
  }
  const jsonNames = names.filter((name) => /^page-\d+\.json$/i.test(name)).sort();
  const pages = [];
  for (const jsonName of jsonNames) {
    const page = await readJsonFile(path.join(pageDir, jsonName), readText);
    const stem = jsonName.replace(/\.json$/i, "");
    const markdown = await readText(path.join(pageDir, `${stem}.md`)) ||
      await readText(path.join(pageDir, `${stem}.txt`));
    pages.push({ ...page, markdown });
  }
  return pages;
}

async function readJsonFile(filePath, readText = readOptionalFile) {
  const text = await readText(filePath);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

async function readJsonFileWithStatus(filePath) {
  const text = await readOptionalFile(filePath);
  if (!text) return { valid: false, value: {} };
  try {
    return { valid: true, value: JSON.parse(text) };
  } catch {
    return { valid: false, value: {} };
  }
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readOptionalFile(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return "";
  }
}

function inferEmbeddingModel(dim, readRuntimeEnv) {
  const configuredModel = readRuntimeEnv("EMBEDDING_MODEL") ||
    readRuntimeEnv("SILICONFLOW_EMBEDDING_MODEL") ||
    readRuntimeEnv("QWEN_EMBEDDING_MODEL") ||
    "";
  if (configuredModel) return configuredModel;
  const configuredProvider = readRuntimeEnv("EMBEDDING_PROVIDER") || "";
  if (configuredProvider) return configuredProvider;
  if (dim === 1024) return "local-qwen3-embedding-0.6b-mlx";
  return "local-hash";
}

async function resolveEmbeddingIdentity(embeddingService = {}, context = {}) {
  return normalizeEmbeddingIdentity(await embeddingService.resolveEmbeddingIdentity?.(context));
}

function createReconciliationStats() {
  return {
    documents: { inserted: 0, updated: 0, unchanged: 0, deleted: 0, conflicted: 0 },
    chunks: { inserted: 0, updated: 0, unchanged: 0, deleted: 0 }
  };
}

function changedArtifactIds(plan = {}) {
  return new Set([...(plan.inserted || []), ...(plan.updated || [])].map((item) => item.id));
}

async function embedChangedChunks(chunks, embeddingService, embeddingsById, context) {
  if (!chunks.length) return;
  const generated = await embedWithIdentity(embeddingService, chunks.map(chunk => chunk.content), context);
  const embeddings = generated.vectors;
  chunks.forEach((chunk, index) => embeddingsById.set(chunk.id, embeddings[index] || []));
  return generated.identity;
}

module.exports = {
  buildIndexDocuments,
  buildIndexDocumentsFromArchive,
  createMaterialVectorIndexer,
  resolveEmbeddingIdentity
};
