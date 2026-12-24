const { archiveInputRevision, archiveSourceReceipt } = require("../ingest/material/material-archive-recovery.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { Result } = require("../shared/result.js");
const { prepareMaterialVectorIndexJob } = require("../ingest/material/material-vector-index-job.js");

function createArchiveIndexStep({ materialArchive, enqueuePersistedJob = null, appendAuditEvent, shouldSkipVectorIndex = shouldSkipBlockingVectorIndex }) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function archiveAndIndexMaterial(input) {
    const { resume = {}, context = {}, source } = input;
    context.signal?.throwIfAborted();
    const manager = resume.checkpointManager;
    const key = resume.checkpointKey;
    if (!manager || !key) return runArchive(input);
    const inputRevision = archiveInputRevision(input);
    const saved = manager.getMaterial(key).archiveReceipt;
    if (saved?.version === 1 && saved.inputRevision === inputRevision && saved.source?.id === source.id && saved.result?.ok) {
      if (typeof materialArchive.verifyArchive !== "function") return Result.fail("归档恢复校验不可用", { code: "ARCHIVE_VERIFY_UNAVAILABLE" });
      const verified = await materialArchive.verifyArchive(saved.source);
      if (!verified?.ok) return verified || Result.fail("归档恢复未确认", { code: "ARCHIVE_VERIFY_UNCONFIRMED" });
      context.signal?.throwIfAborted();
      Object.assign(source, structuredClone(saved.source));
      return { ...structuredClone(saved.result), restored: true };
    }
    const prepared = manager.getMaterial(key).archivePrepared;
    let reuseArchive = false;
    if (prepared?.version === 1 && prepared.inputRevision === inputRevision && prepared.source?.id === source.id) {
      if (typeof materialArchive.publishPreparedArchive !== "function") return Result.fail("归档发布恢复不可用", { code: "ARCHIVE_VERIFY_UNAVAILABLE" });
      const published = await materialArchive.publishPreparedArchive(prepared, { assertActive: () => context.signal?.throwIfAborted() });
      if (!published?.ok) return published || Result.fail("归档发布恢复未确认", { code: "ARCHIVE_VERIFY_UNCONFIRMED" });
      context.signal?.throwIfAborted();
      Object.assign(source, structuredClone(prepared.source));
      reuseArchive = true;
    }
    let preparationError;
    const beforePublish = async receipt => {
      try {
        context.signal?.throwIfAborted();
        await manager.patchMaterial(key, { archivePrepared: { ...receipt, inputRevision } });
        context.signal?.throwIfAborted();
      } catch (error) { preparationError = error; throw error; }
    };
    const result = await runArchive(input, { reuseArchive, beforePublish });
    if (preparationError) throw preparationError;
    if (result.ok) {
      context.signal?.throwIfAborted();
      await manager.patchMaterial(key, { archiveReceipt: { version: 1, inputRevision, source: archiveSourceReceipt(source), result } });
    }
    return result;
  }
  async function runArchive({ source, material, companyName, cleanedText }, { reuseArchive = false, beforePublish } = {}) {
    const warnings = [];
    async function record(type, detail) {
      try {
        const receipt = await audit.record(type, detail);
        if (receipt?.ok === false) throw new Error(receipt.error || "审计记录未确认");
      } catch (error) {
        const warning = { code: "ARCHIVE_AUDIT_UNCONFIRMED", eventType: type, message: String(error.message || error).slice(0, 1000) };
        warnings.push(warning);
        const retained = Array.isArray(source.archiveWarnings) ? source.archiveWarnings : [];
        source.archiveWarnings = [...retained.filter(item => item.code !== warning.code || item.eventType !== type), warning].slice(-16);
      }
    }
    try {
      if (!reuseArchive) source.archivePath = await materialArchive.archiveMaterial({
        source,
        material,
        companyName,
        cleanedText,
        beforePublish
      });
      if (shouldSkipVectorIndex(source, material)) {
        source.vectorIndex = { ok: false, skipped: true, reason: "research-report-markdown" };
        await record("postgres.vector_index.skipped", {
          actor: "资料归档",
          sourceId: source.id,
          title: companyName,
          reason: "研究报告 Markdown 先发布，不阻塞向量索引"
        });
      } else if (typeof enqueuePersistedJob === "function") {
        const vectorIndexJob = prepareMaterialVectorIndexJob({ source, companyName, archivePath: source.archivePath });
        return { ok: true, archivePath: source.archivePath, vectorIndex: source.vectorIndex || null, vectorIndexJob, warnings };
      } else {
        source.vectorIndex = { ok: false, skipped: true, status: "skipped", reason: "queue-unavailable" };
        await record("postgres.vector_index.skipped", {
          actor: "资料归档",
          sourceId: source.id,
          title: companyName,
          reason: "向量索引后台队列不可用"
        });
      }
      return { ok: true, archivePath: source.archivePath, vectorIndex: source.vectorIndex || null, warnings };
    } catch (error) {
      await record("material.archive.failure", {
        actor: "资料归档",
        sourceId: source.id,
        title: companyName,
        reason: error.message
      });
      return Result.fail(error, { code: error.code, archivePath: source.archivePath || "", warnings });
    }
  }

  return { archiveAndIndexMaterial };
}

function shouldSkipBlockingVectorIndex(source = {}, material = {}) {
  return source.renderMode === "markdown"
    || material.renderMode === "markdown"
    || source.sourcePriority === "deep-research"
    || material.sourcePriority === "deep-research"
    || source.researchPlan?.engine === "open_deep_research"
    || material.researchPlan?.engine === "open_deep_research";
}

module.exports = { createArchiveIndexStep, shouldSkipBlockingVectorIndex };
