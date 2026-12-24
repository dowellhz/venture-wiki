"use strict";
const { validateManualEvidenceProgress } = require("./manual-evidence-progress-contract.js");
const { createDerivedArtifactDescriptor } = require("../shared/derived-artifact-model.js");
const { reserveManualEvidenceFetch } = require("./manual-evidence-fetch-budget.js");
const { throwIfAborted } = require("../storage/jobs/job-abort.js");
function createManualEvidenceFetchCheckpoint({ candidate, urls, config, context, readPages, savePages }) {
  if (!context.persistEvidenceProgress) return null;
  const inputRevision = createDerivedArtifactDescriptor({ artifactType: "manual-evidence-fetch", transformKey: "public-pages",
    transformVersion: "v1", dependencies: { candidate: candidate.storageKey || candidate.id, companyName: candidate.companyName,
      minChars: Math.max(40, Number(config.manualEvidenceMinPageChars || 80)) } }).revision;
  const requestKey = createDerivedArtifactDescriptor({ artifactType: "manual-evidence-request", transformKey: "urls",
    dependencies: { inputRevision, urls } }).revision;
  const previous = context.manualEvidenceProgress;
  let fetchBudget = context.manualEvidenceFetchBudget || previous?.fetchBudget;
  const historyRequired = Boolean(context.manualEvidenceFetchHistoryRequired || previous);
  if (!fetchBudget && !historyRequired) fetchBudget = { version: 1, attempts: [] };
  const matches = previous?.inputRevision === inputRevision;
  async function restore() {
    throwIfAborted(context.signal);
    if (!matches) return null;
    const validated = validateManualEvidenceProgress(previous);
    if (!validated.ok) throw Object.assign(new Error(validated.error), { code: validated.code });
    if (["ref", "digest", "byteSize"].some(key => previous.sourceSnapshot?.[key] !== candidate.sourceTextSnapshot?.[key])) throw new Error("补充来源阶段版本冲突");
    const storedPages = previous.completed.length ? await readPages() : [];
    const completed = previous.completed.filter(item => urls.includes(item.url));
    const pages = completed.map(item => {
      const page = storedPages.find(page => page.url === item.sourceUrl);
      if (!page?.text) throw new Error("已完成来源的正文不可恢复");
      return page;
    });
    return { pages, failures: structuredClone(previous.failures.filter(item => urls.includes(item.url))), completed: structuredClone(completed) };
  }
  async function save({ pages, failures, completed }, retainOnly = false) {
    if (!retainOnly) throwIfAborted(context.signal);
    const stage = { version: 1, inputRevision, requestKey, urls, completed, failures, ...(fetchBudget ? { fetchBudget } : {}) };
    const sourceContext = { ...context, ...(retainOnly ? { signal: undefined } : {}), sourceRetentionProgress: structuredClone(stage) };
    const prepared = pages.length ? await savePages(pages, failures, sourceContext) : null;
    const progress = { ...stage, sourceSnapshot: prepared?.sourceTextSnapshot || candidate.sourceTextSnapshot || null };
    try {
      const persist = retainOnly ? context.persistRetainedEvidenceProgress : context.persistEvidenceProgress;
      const result = await persist(prepared, structuredClone(progress));
      if (result?.ok !== true) throw new Error(result?.error || "补充来源抓取进度保存未确认");
    } catch (error) {
      error.preparedEvidence = prepared ? { candidate: prepared } : undefined;
      throw error;
    }
  }
  async function reserve(url, state) {
    throwIfAborted(context.signal);
    const reserved = reserveManualEvidenceFetch(fetchBudget, url, historyRequired);
    if (!reserved.ok) throw Object.assign(new Error(reserved.error), { code: reserved.code });
    fetchBudget = reserved.budget;
    await save(state);
  }
  async function retain(state) {
    if (!state.pages.length || !context.persistRetainedEvidenceProgress) return;
    await save(state, true);
  }
  return { restore, save, reserve, retain };
}
module.exports = { createManualEvidenceFetchCheckpoint };
