"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryRegenerationSourceHydrationService } = require("../ingest/public.js");

function createService(overrides = {}) {
  return createEntryRegenerationSourceHydrationService({
    minParsedTextLength: 10, now: () => "now", cleanText: (value) => String(value).trim(),
    normalizeWikiText: (value) => String(value).trim(), normalizeRegenerateSource: (value) => value,
    hasPendingUploadedFile: (source) => Boolean(source.pendingExtraction),
    firstSourceUrl: (source) => source.url || source.publicPages?.[0]?.url || "",
    summarizeSourceText: (value) => String(value).slice(0, 20), detectCompanyMismatch: () => "",
    ...overrides
  });
}

test("regeneration source hydration merges only allowed client sources", () => {
  const service = createService();
  const state = { sources: [{ id: "existing", title: "old" }] };
  const entry = { id: "e1", sourceIds: ["base"] };
  service.mergeClientRegenerateSources(state, entry, [
    { id: "existing", title: "new", channel: "人工添加 URL" },
    { id: "file", channel: "人工添加文件", usedBy: ["e2"] },
    { id: "blocked", channel: "自动" }, null
  ]);
  assert.equal(state.sources.find(({ id }) => id === "existing").title, "new");
  assert.deepEqual(state.sources.find(({ id }) => id === "file").usedBy, ["e2", "e1"]);
  assert.deepEqual(entry.sourceIds, ["base", "existing", "file"]);
  service.mergeClientRegenerateSources(state, null, []);
});

test("regeneration source hydration parses, archives and queues uploaded files", async () => {
  const audits = [];
  const source = { id: "s1", title: "memo", pendingExtraction: true, uploadedFile: { name: "memo.pdf", dataBase64: "data" } };
  const service = createService({
    documentExtractionService: { extractFile: async () => ({ ok: true, markdown: "Acme company material", engine: "pdf", assets: [{}], stagedPath: "/stage" }) },
    materialArchive: { archiveMaterial: async () => "/archive" }, enqueuePersistedJob: async () => ({ ok: true, status: "running" }),
    appendAuditEvent: async (type) => audits.push(type)
  });
  await service.resolvePendingUploadedSources([source], { id: "e1", title: "Acme" }, { reportProgress() {} });
  assert.equal(source.pendingExtraction, false);
  assert.equal(source.archivePath, "/archive");
  assert.equal(source.vectorIndex.status, "queued");
  assert.equal(audits.includes("postgres.vector_index.queued"), true);
});

test("regeneration source hydration rejects unavailable, empty and mismatched extraction", async () => {
  const source = { id: "s1", title: "memo", pendingExtraction: true, uploadedFile: {} };
  await assert.rejects(createService().resolvePendingUploadedSources([source], { id: "e1" }), /未启用/);
  let persisted = 0;
  const failed = createService({
    documentExtractionService: { extractFile: async () => ({ ok: false, error: "bad pdf" }) },
    writeState: async () => { persisted += 1; }
  });
  await assert.rejects(failed.resolvePendingUploadedSources([source], { id: "e1" }, {}, { sources: [source] }), /读取文件失败/);
  assert.equal(source.pendingExtraction, true);
  assert.equal(persisted, 1);
  const mismatch = createService({
    documentExtractionService: { extractFile: async () => ({ ok: true, text: "Other company" }) },
    detectCompanyMismatch: () => "公司不匹配",
    workflowRepository: { sources: { upsert: async () => { persisted += 1; } } }
  });
  const other = { id: "s2", pendingExtraction: true, uploadedFile: {} };
  await assert.rejects(mismatch.resolvePendingUploadedSources([other], { id: "e1" }, {}, { __repositoryBackedRegeneration: true }), /公司不匹配/);
  assert.equal(other.requireSourceVerification, true);
});

test("regeneration URL hydration handles unavailable, success and fetch failure", async () => {
  const audits = [];
  const source = { id: "u1", channel: "人工添加 URL", url: "https://example.test", publicPages: [] };
  await createService({ appendAuditEvent: async (type) => audits.push(type) }).hydrateManualUrlSources([source], { id: "e1", title: "Acme" });
  assert.equal(audits.includes("entry.regenerate.url_hydrate.skipped"), true);
  let call = 0;
  const service = createService({
    crawlerService: { fetchPublicPage: async () => call++ === 0
      ? { title: "Page", text: "Useful company content", rawMarkdown: "# Useful", url: "https://canonical.test", extractionEngine: "reader", extractionQuality: 0.9 }
      : { text: "" } },
    appendAuditEvent: async (type) => audits.push(type)
  });
  await service.hydrateManualUrlSources([source], { id: "e1", title: "Acme" }, { reportProgress() {} });
  assert.equal(source.publicPages[0].url, "https://canonical.test");
  const failed = { id: "u2", channel: "人工添加 URL", url: "https://bad.test", publicPages: [] };
  await service.hydrateManualUrlSources([failed], { id: "e1", title: "Acme" });
  assert.match(failed.verified, /读取失败/);
  assert.equal(audits.includes("entry.regenerate.url_hydrate.success"), true);
  assert.equal(audits.includes("entry.regenerate.url_hydrate.failure"), true);
});

test("regeneration source merge covers defensive input and alternate allow signals", () => {
  const normalized = [];
  const service = createService({ normalizeRegenerateSource: (value) => { normalized.push(value); return value; } });
  const state = { sources: [] };
  const entry = { id: "e1", sourceIds: null };
  service.mergeClientRegenerateSources(state, entry, null);
  service.mergeClientRegenerateSources(state, entry, [
    { id: "pending", channel: "other", pendingExtraction: true },
    { id: "priority", sourcePriority: "upload-first", usedBy: ["e1"] },
    { id: "rejected", sourcePriority: "web" },
    {}
  ]);
  assert.deepEqual(state.sources.map(({ id }) => id), ["priority", "pending"]);
  assert.deepEqual(entry.sourceIds.sort(), ["pending", "priority"]);
  assert.equal(normalized.length >= 2, true);
});

test("regeneration uploaded extraction covers field fallbacks and skipped vector queue", async () => {
  const requests = [];
  const audits = [];
  const source = {
    id: "s1", title: "", size: 12, stagedPath: "/source-stage", pendingExtraction: true,
    uploadedFile: { type: "text/plain", stagedPath: "", dataBase64: "encoded" },
    extractionEngine: "existing", assets: "invalid", publicPages: null, path: "p", originalPath: "op", sourcePriority: ""
  };
  const service = createService({
    documentExtractionService: { extractFile: async (request) => { requests.push(request); return { ok: true, text: " extracted text ", assets: "invalid" }; } },
    materialArchive: { archiveMaterial: async ({ material, cleanedText }) => {
      assert.equal(material.sourcePriority, "upload-first");
      assert.equal(cleanedText, "extracted text");
      return "/archive";
    } },
    appendAuditEvent: async (type) => audits.push(type)
  });
  await service.resolvePendingUploadedSources([source, { pendingExtraction: false }], { id: "e1", title: "Acme" });
  assert.equal(requests[0].filename, "upload");
  assert.equal(requests[0].mime, "text/plain");
  assert.equal(requests[0].size, 12);
  assert.equal(requests[0].stagedPath, "/source-stage");
  assert.equal(source.extractionEngine, "existing");
  assert.deepEqual(source.assets, []);
  assert.equal(source.vectorIndex.reason, "queue-unavailable");
  assert.equal(audits.includes("postgres.vector_index.skipped"), true);

  const untouched = { pendingExtraction: false };
  await service.resolvePendingUploadedSources([untouched], { id: "e1" });
  assert.equal(untouched.parsedText, undefined);
});

test("regeneration uploaded extraction records empty output and archive failures", async () => {
  let persisted = 0;
  const empty = { id: "empty", pendingExtraction: true, uploadedFile: { name: "empty.pdf" } };
  const emptyService = createService({
    documentExtractionService: { extractFile: async () => ({ ok: true, markdown: " " }) },
    stateWriter: { write: async () => { persisted += 1; } }
  });
  await assert.rejects(emptyService.resolvePendingUploadedSources([empty], { id: "e1" }, {}, { sources: [empty] }), /读取文件失败/);
  assert.match(empty.summary, /没有可用正文/);
  assert.equal(persisted, 1);

  const archived = { id: "archive", pendingExtraction: true, uploadedFile: { name: "a.txt" } };
  const archiveService = createService({
    documentExtractionService: { extractFile: async () => ({ ok: true, markdown: "Useful body" }) },
    materialArchive: { archiveMaterial: async () => { throw new Error("archive down"); } }
  });
  await archiveService.resolvePendingUploadedSources([archived], { id: "e1", title: "Acme" });
  assert.equal(archived.archiveError, "archive down");
  assert.equal(archived.pendingExtraction, false);
});

test("regeneration URL hydration filters completed sources and uses raw markdown fallbacks", async () => {
  const calls = [];
  const service = createService({
    crawlerService: { fetchPublicPage: async (url, context) => {
      calls.push({ url, context });
      return { rawMarkdown: "# Markdown body with enough content", extractionQuality: undefined };
    } },
    appendAuditEvent: async () => {}
  });
  const pending = { id: "pending", channel: "人工添加 URL", publicPages: [{ url: "https://pending.test", title: "old" }] };
  await service.hydrateManualUrlSources([
    null,
    { channel: "other", url: "https://wrong.test" },
    { channel: "人工添加 URL", parsedText: "existing source text ".repeat(10), url: "https://existing.test" },
    { channel: "人工添加 URL", publicPages: [{ url: "https://page.test", rawText: "long enough page text" }] },
    { channel: "人工添加 URL" },
    pending
  ], { id: "e1", title: "Acme" }, { token: "context" });
  assert.equal(calls.length, 1);
  assert.equal(pending.parsedText, "# Markdown body with enough content");
  assert.equal(pending.publicPages[0].url, "https://pending.test");
  assert.equal(pending.publicPages[0].title, undefined);
  assert.equal(pending.publicPages[0].extractionEngine, "html-to-text");
  assert.equal(pending.publicPages[0].extractionQuality, 0);
});

test("regeneration archive recovers prepared publication and does not mislabel checkpoint failure as extraction failure", async () => {
  let saved = {}, archives = 0, extracted = 0, published = 0, queued = 0, rejectCompletion = true;
  const fresh = () => ({ id: "s", title: "report.md", renderMode: "markdown", pendingExtraction: true, uploadedFile: { name: "report.md", dataBase64: "body" } });
  const service = createService({ documentExtractionService: { extractFile: async () => { extracted++; return { ok: true, markdown: "Reusable extracted body" }; } },
    materialArchive: {
      archiveMaterial: async ({ source, beforePublish }) => {
        archives++;
        const receipt = { id: source.id, archivePath: "/published", archiveRevision: "r", archiveContentHash: "hash", assets: source.assets };
        await beforePublish({ version: 1, pendingPath: "/pending", source: receipt }); Object.assign(source, receipt); return "/published";
      },
      publishPreparedArchive: async receipt => { published++; assert.equal(receipt.source.archivePath, "/published"); return { ok: true }; }
    },
    enqueuePersistedJob: async () => { queued++; return { ok: true }; }
  });
  const context = () => ({ checkpointData: structuredClone(saved), checkpoint: async value => {
    if (rejectCompletion && value.ingestMaterials["regeneration-archive:e:s"].archiveReceipt) { rejectCompletion = false; throw new Error("completion save unavailable"); }
    saved = structuredClone(value); return { ok: true };
  } });
  const first = fresh();
  await assert.rejects(service.resolvePendingUploadedSources([first], { id: "e", title: "Acme" }, context()), /completion save unavailable/);
  assert.equal(first.pendingExtraction, false); assert.equal(first.parsedText, "Reusable extracted body");
  assert.doesNotMatch(first.verified, /失败/); assert.equal(queued, 0);
  const next = fresh();
  await service.resolvePendingUploadedSources([next], { id: "e", title: "Acme" }, context());
  assert.equal(archives, 1); assert.equal(published, 1); assert.equal(queued, 1); assert.equal(next.archivePath, "/published");
  assert.equal(extracted, 2); // Extraction checkpoint is a separate remaining boundary.
  assert.equal(next.vectorIndex.status, "queued"); // Explicit Markdown still follows the existing regeneration indexing policy.
});

test("regeneration archive audit outage preserves path and reports warning instead of archive failure", async () => {
  const source = { id: "s", pendingExtraction: true, uploadedFile: { name: "file" } };
  const service = createService({ documentExtractionService: { extractFile: async () => ({ ok: true, text: "Retained material body" }) },
    materialArchive: { archiveMaterial: async () => "/published" }, appendAuditEvent: async () => { throw new Error("audit unavailable"); } });
  await service.resolvePendingUploadedSources([source], { id: "e", title: "Acme" });
  assert.equal(source.archivePath, "/published"); assert.equal(source.archiveError, undefined);
  assert.equal(source.archiveWarnings[0].code, "ARCHIVE_AUDIT_UNCONFIRMED");
});

test("regeneration preserves partial OCR on the pending source and replaces it only after complete extraction", async () => {
  const source = { id: "s1", title: "memo", pendingExtraction: true, uploadedFile: {} };
  const partial = { complete: false, text: "first page", pages: [{ page: 1, text: "first page" }] };
  let fail = true; let persisted;
  const service = createService({ documentExtractionService: { extractFile: async payload => {
    assert.equal(payload.extractionContext.jobId, "task");
    return fail ? { ok: false, error: "interrupted", partialExtraction: partial } : { ok: true, markdown: "complete document" };
  } }, writeState: async state => { persisted = structuredClone(state); } });
  const state = { sources: [source] };
  await assert.rejects(service.resolvePendingUploadedSources([source], { id: "e" }, { jobId: "task" }, state), /interrupted/);
  assert.deepEqual(persisted.sources[0].extractionProgress, partial);
  assert.equal(source.pendingExtraction, true); assert.equal(source.parsedText, undefined);
  fail = false;
  await service.resolvePendingUploadedSources([source], { id: "e" }, { jobId: "task" }, state);
  assert.equal(source.extractionProgress, undefined); assert.equal(source.parsedText, "complete document");
});

test("regeneration propagates cancellation without writing failure metadata through the old source path", async () => {
  const controller = new AbortController();
  const source = { id: "s", pendingExtraction: true, uploadedFile: {} };
  const before = structuredClone(source);
  const service = createService({ documentExtractionService: { extractFile: async () => {
    controller.abort(); throw Object.assign(new Error("cancelled"), { name: "AbortError" });
  } }, writeState: async () => assert.fail("cancelled execution must not persist source failure") });
  await assert.rejects(service.resolvePendingUploadedSources([source], { id: "e" }, { signal: controller.signal }, { sources: [source] }), { name: "AbortError" });
  assert.deepEqual(source, before);
});
