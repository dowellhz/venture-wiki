const { Result } = require("../shared/result.js");
const { buildFindingResearchMaterial } = require("../quality/wiki-lint-service.js");
const { normalizeCitations } = require("../qa/citation-normalizer.js");

function createWikiLintResearchAction({
  readState,
  writeState,
  readResearchState = readState,
  allowLocalStateFallback = true,
  audit,
  ingestService,
  remediationRouter,
  commitFindingResearch
} = {}) {
  async function researchWikiLintFinding(payload, context = {}) {
    const findingId = String(payload.findingId || "").trim();
    if (typeof readResearchState !== "function") return Result.fail("补检索定向读取能力不可用", {
      code: "LINT_RESEARCH_REPOSITORY_UNAVAILABLE", retryable: false
    });
    const state = await readResearchState({ findingId, phase: "before" });
    const finding = (state.lintFindings || []).find((item) => item.id === findingId);
    if (!finding) return Result.fail("Finding not found", { state });
    if (finding.category === "fact_audit_status") return Result.fail("审计状态提示不支持内容补检索", { code: "FACT_AUDIT_STATUS_ONLY" });
    const researchCandidate = (finding.candidates || []).find((candidate) => candidate.kind === "web_research");
    if (!researchCandidate) return Result.fail("该清洗问题没有补检索候选", { state });
    if (finding.targetType !== "entry") return Result.fail("当前只支持条目级补检索", { state });
    const entry = (state.entries || []).find((item) => item.id === finding.targetId);
    if (!entry) return Result.fail("Entry not found", { state });

    if (!remediationRouter?.enqueueExistingFinding) return Result.fail("修复入口缺少权威路由", { code: "REMEDIATION_ROUTING_UNAVAILABLE" });
    const routed = await remediationRouter.enqueueExistingFinding(finding, context);
    if (routed.handled || !routed.ok) return { ...routed, findingId, entryId: entry.id, state };

    context.reportProgress?.({
      stage: "prepare",
      stageIndex: 0,
      message: `正在准备「${entry.title}」的补检索任务。`,
      detail: finding.message || researchCandidate.label || ""
    });
    const beforeDraftIds = new Set((state.drafts || []).map((draft) => draft.id));
    const result = await ingestService.ingestMaterials({
      companyName: entry.title,
      uploader: payload.actor || "Wiki 清洗补检索",
      channel: "Wiki 清洗补检索",
      sourceType: "互联网检索资料",
      materials: [buildFindingResearchMaterial({ finding, entry })]
    }, context);
    if (!result.ok) return result;

    const nextState = allowLocalStateFallback
      ? await readResearchState({ findingId, phase: "after" })
      : state;
    const addedDrafts = allowLocalStateFallback
      ? (nextState.drafts || []).filter((draft) => !beforeDraftIds.has(draft.id))
      : researchDraftsFromReceipt(result);
    if (!addedDrafts.length) return Result.fail("补检索入库未返回可追踪草稿", {
      code: "LINT_RESEARCH_DRAFT_RECEIPT_REQUIRED", retryable: false,
      findingId, entryId: entry.id
    });
    const updatedAt = new Date().toISOString();
    const research = {
      at: updatedAt,
      actor: payload.actor || "Wiki 清洗补检索",
      candidateId: researchCandidate.id,
      entryId: entry.id,
      draftIds: addedDrafts.map((draft) => draft.id),
      addedDrafts: addedDrafts.length
    };
    const committed = commitFindingResearch
      ? await commitFindingResearch({ findingId, expectedFinding: finding, research, updatedAt })
      : await commitLocalFindingResearch({ nextState, finding, findingId, research, updatedAt, writeState });
    if (!committed?.ok) return Result.fail(committed?.error || "补检索状态保存失败", {
      code: committed?.code || "LINT_RESEARCH_COMMIT_FAILED", state: nextState,
      findingId, entryId: entry.id, draftId: addedDrafts[0]?.id || "", addedDrafts: addedDrafts.length
    });
    await audit.record("wiki.lint.research", {
      actor: payload.actor || "Wiki 清洗补检索",
      findingId,
      category: finding.category,
      entryId: entry.id,
      title: entry.title,
      addedDrafts: addedDrafts.length
    });
    return {
      ok: true,
      state: nextState,
      findingId,
      entryId: entry.id,
      draftId: addedDrafts[0]?.id || "",
      addedDrafts: addedDrafts.length
    };
  }

  return { researchWikiLintFinding };
}

function createPostgresLintResearchStateReader({ store } = {}) {
  return async function readResearchState({ findingId } = {}) {
    if (typeof store?.readRemediationFinding !== "function" || typeof store?.readEntryById !== "function") {
      throw Object.assign(new Error("Postgres lint research repository capability unavailable"), {
        code: "LINT_RESEARCH_REPOSITORY_UNAVAILABLE", retryable: false
      });
    }
    const finding = await store.readRemediationFinding(findingId);
    const entry = finding?.targetType === "entry" && finding.targetId
      ? await store.readEntryById(finding.targetId)
      : null;
    return {
      lintFindings: finding ? [finding] : [],
      entries: entry ? [entry] : [],
      drafts: []
    };
  };
}

function researchDraftsFromReceipt(result = {}) {
  const ids = [result.draftId, ...(Array.isArray(result.draftIds) ? result.draftIds : [])]
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  return [...new Set(ids)].map((id) => ({ id }));
}

async function commitLocalFindingResearch({ nextState, finding, findingId, research, updatedAt, writeState }) {
  const nextFinding = (nextState.lintFindings || []).find((item) => item.id === findingId || item.fingerprint === finding.fingerprint);
  if (!nextFinding) return Result.fail("Finding not found after research", { code: "LINT_RESEARCH_INPUT_CONFLICT" });
  nextFinding.status = "awaiting_review";
  nextFinding.updatedAt = updatedAt;
  nextFinding.detail = { ...(nextFinding.detail || {}), research };
  await writeState(nextState);
  return Result.ok({ finding: nextFinding, committed: true });
}

function isUsableSourcePage(page, minParsedTextLength) {
  return String(page?.rawText || "").trim().length >= minParsedTextLength;
}

module.exports = {
  createPostgresLintResearchStateReader,
  createWikiLintResearchAction,
  isUsableSourcePage,
  normalizeCitations
};
