const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildKnowledgeRelationCandidates,
  findKnowledgeCandidate,
  hasIgnoredKnowledgeCandidate,
  hasKnowledgeRelation,
  removeIgnoredKnowledgeCandidate
} = require("./research-graph-knowledge-relations.js");
const {
  ensureKnowledgeConcepts,
  normalizeKnowledgeRelation
} = require("./research-graph-knowledge-store.js");

function createResearchGraphKnowledgeService({
  repository,
  appendAuditEvent = async () => {},
  readKnowledgeBase,
  readKnowledgeBaseSnapshot = async () => ({ knowledgeBase: await readKnowledgeBase(), revision: 0 }),
  writeKnowledgeBase,
  now = () => new Date().toISOString()
} = {}) {
  let knowledgeWriteQueue = Promise.resolve();
  const audit = createAuditRecorder(appendAuditEvent);

  async function getKnowledgeRelationCandidates(options = {}) {
    const limit = Math.max(1, Math.min(Number(options.limit || 24), 100));
    const [taxonomy, reportNodes] = await Promise.all([
      repository.readCompanyTaxonomy(),
      repository.readIndustryReportNodesForCandidates()
    ]);
    return {
      ok: true,
      generatedAt: now(),
      source: "company_taxonomy_and_industry_reports",
      candidates: buildKnowledgeRelationCandidates({
        taxonomy,
        reportNodes,
        knowledgeBase: await readKnowledgeBase(),
        limit
      })
    };
  }

  async function confirmKnowledgeRelationCandidate(candidate = {}, options = {}) {
    const requested = normalizeKnowledgeRelation(candidate);
    if (!requested.from || !requested.to) return Result.fail("from and to are required");
    return enqueueKnowledgeWrite(async () => {
      const snapshot = await readKnowledgeBaseSnapshot();
      const current = snapshot.knowledgeBase;
      if (hasKnowledgeRelation(current.relations, requested.from, requested.to)) {
        return { ok: true, skipped: true, relation: requested, knowledgeBase: current };
      }
      const candidateResult = await buildCurrentKnowledgeCandidateSnapshot(current);
      const confirmedCandidate = findKnowledgeCandidate(candidateResult.candidates, requested);
      if (!confirmedCandidate) return Result.fail("候选知识关系已过期或不存在，请刷新后重试");
      const relation = normalizeKnowledgeRelation(confirmedCandidate);
      const next = {
        concepts: ensureKnowledgeConcepts(current.concepts, [relation.from, relation.to]),
        relations: [...current.relations, relation],
        ignoredCandidates: removeIgnoredKnowledgeCandidate(current.ignoredCandidates, relation.from, relation.to)
      };
      const persisted = await writeKnowledgeBase(next, { expectedRevision: snapshot.revision });
      throwOnKnowledgeConflict(persisted);
      if (persisted?.ok === false) return persisted;
      await appendKnowledgeAudit("research_graph_knowledge_confirmed", `确认知识关系：${relation.from} -> ${relation.to}`, relation, options);
      return { ok: true, relation, knowledgeBase: persisted.knowledgeBase || next };
    });
  }

  async function ignoreKnowledgeRelationCandidate(candidate = {}, options = {}) {
    const requested = normalizeKnowledgeRelation(candidate);
    if (!requested.from || !requested.to) return Result.fail("from and to are required");
    return enqueueKnowledgeWrite(async () => {
      const snapshot = await readKnowledgeBaseSnapshot();
      const current = snapshot.knowledgeBase;
      if (hasIgnoredKnowledgeCandidate(current.ignoredCandidates, requested.from, requested.to)) {
        return { ok: true, skipped: true, ignoredCandidate: requested, knowledgeBase: current };
      }
      const candidateResult = await buildCurrentKnowledgeCandidateSnapshot(current);
      const matchedCandidate = findKnowledgeCandidate(candidateResult.candidates, requested);
      if (!matchedCandidate) return Result.fail("候选知识关系已过期或不存在，请刷新后重试");
      const relation = normalizeKnowledgeRelation(matchedCandidate);
      const ignoredCandidate = { ...relation, ignoredAt: now(), ignoredBy: options.actor || "当前用户" };
      const next = {
        concepts: current.concepts,
        relations: current.relations,
        ignoredCandidates: [...(current.ignoredCandidates || []), ignoredCandidate]
      };
      const persisted = await writeKnowledgeBase(next, { expectedRevision: snapshot.revision });
      throwOnKnowledgeConflict(persisted);
      if (persisted?.ok === false) return persisted;
      await appendKnowledgeAudit("research_graph_knowledge_ignored", `忽略候选知识关系：${relation.from} -> ${relation.to}`, ignoredCandidate, options);
      return { ok: true, ignoredCandidate, knowledgeBase: persisted.knowledgeBase || next };
    });
  }

  function enqueueKnowledgeWrite(task) {
    const execute = async () => {
      try {
        return await withRetry(task, {
          maxAttempts: 3,
          baseDelayMs: 0,
          shouldRetry: (error) => error?.code === "knowledge_revision_conflict"
        })();
      } catch (error) {
        if (error?.code === "knowledge_revision_conflict") {
          return Result.fail(error, { code: error.code, retryExhausted: true });
        }
        throw error;
      }
    };
    const run = knowledgeWriteQueue.then(execute, execute);
    knowledgeWriteQueue = run.catch(() => {});
    return run;
  }

  async function buildCurrentKnowledgeCandidateSnapshot(currentKnowledgeBase) {
    const [taxonomy, reportNodes] = await Promise.all([
      repository.readCompanyTaxonomy(),
      repository.readIndustryReportNodesForCandidates()
    ]);
    return {
      taxonomy,
      reportNodes,
      candidates: buildKnowledgeRelationCandidates({
        taxonomy,
        reportNodes,
        knowledgeBase: currentKnowledgeBase,
        limit: 100
      })
    };
  }

  async function appendKnowledgeAudit(type, message, relation, options = {}) {
    await audit.record(type, {
      actor: options.actor || "当前用户",
      message,
      payload: { relation }
    }).catch(() => {});
  }

  return {
    getKnowledgeRelationCandidates,
    confirmKnowledgeRelationCandidate,
    ignoreKnowledgeRelationCandidate
  };
}

function throwOnKnowledgeConflict(result) {
  if (result?.ok !== false || result?.code !== "knowledge_revision_conflict") return;
  const error = new Error(result.error || "research graph knowledge changed concurrently");
  error.code = result.code;
  throw error;
}

module.exports = { createResearchGraphKnowledgeService };
