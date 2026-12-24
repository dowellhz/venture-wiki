const {
  buildDraftApprovalStatePatch,
  buildDraftAutoFixStatePatch,
  compactEntryWorkflowResult
} = require("../entry/entry-workflow-state-patch.js");

function createEntryWriteRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  entryMutationAuthorization,
  entryWorkflowService,
  executeEntryCommand = null,
  wikiLintService,
  vectorStore,
  sourceIndexService = null,
  recordEntryVersionFromState,
  readClientStateForResponse,
  startBackgroundJob,
  runCancelableJob
} = {}) {
  async function handle(req, res, url, context = {}) {
    const currentUser = context.currentUser || {};
    if (req.method === "POST" && url.pathname === "/api/drafts/approve") {
      logApi(req.method, url.pathname);
      const authorization = entryMutationAuthorization.authorizeManage({ user: currentUser });
      if (!authorization.ok) return denyMutation(res, authorization);
      const payload = {
        ...(await readBodyJson(req)),
        reviewer: authorization.actor,
        actor: authorization.actor,
        responseMode: "compact"
      };
      const result = executeEntryCommand
        ? await executeEntryCommand("entry.approve-draft", payload)
        : await entryWorkflowService.approveDraft(payload);
      if (result.ok && !result.duplicate) {
        if (!result.publicationVersion?.ok) await recordEntryVersionFromState(result.entryId, {
          actor: payload.reviewer || (payload.autoApproved ? "自动确认" : "更新人"),
          reason: payload.autoApproved ? "自动确认 AI 更新" : "确认 AI 更新",
          source: "draft_approve",
          state: result.repositoryBacked ? null : result.state
        });
        result.lint = await wikiLintService.runLint({
          actor: "draft.approve",
          entryIds: [result.entryId],
          ...(payload.autoApproved ? { aiReview: false, skipRemediation: true } : {})
        });
      }
      await json(res, compactDraftApprovalResult(result, payload));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/drafts/auto-fix") {
      logApi(req.method, url.pathname);
      const authorization = entryMutationAuthorization.authorizeManage({ user: currentUser });
      if (!authorization.ok) return denyMutation(res, authorization);
      const payload = {
        ...(await readBodyJson(req)),
        actor: authorization.actor,
        responseMode: "compact"
      };
      const result = executeEntryCommand
        ? await executeEntryCommand("entry.auto-fix-draft", payload)
        : await entryWorkflowService.autoFixDraft(payload);
      await json(res, compactDraftAutoFixResult(result, payload.draftId));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entries/regenerate") {
      logApi(req.method, url.pathname);
      const authorization = entryMutationAuthorization.authorizeManage({ user: currentUser });
      if (!authorization.ok) return denyMutation(res, authorization);
      const payload = { ...(await readBodyJson(req)), actor: authorization.actor, autoApprove: true };
      const runRegenerate = async (context) => {
        const result = executeEntryCommand
          ? await executeEntryCommand("entry.regenerate", payload, context)
          : await entryWorkflowService.regenerateEntryDraft(payload, context);
        if (result.ok && result.autoApproved) {
          if (!result.publicationVersion?.ok) await recordEntryVersionFromState(result.entryId || payload.entryId, {
            actor: payload.actor || "自动更新",
            reason: "重新生成并自动发布",
            source: "regenerate"
          });
          result.lint = await wikiLintService.runLint({
            actor: "entry.regenerate.autoApprove",
            entryIds: [result.entryId || payload.entryId],
            aiReview: false,
            skipRemediation: true
          });
          result.state = await readClientStateForResponse();
        }
        return result;
      };
      if (payload.background === true) {
        await json(res, startBackgroundJob(payload.jobId, runRegenerate, {
          type: "entry-regenerate",
          payload
        }));
        return true;
      }
      await json(res, await runCancelableJob(payload.jobId, runRegenerate));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entries/delete") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      const authorization = await entryMutationAuthorization.authorizeDelete({ user: currentUser, payload });
      if (!authorization.ok) return denyMutation(res, authorization);
      const message = { ...payload, actor: authorization.actor };
      const result = executeEntryCommand
        ? await executeEntryCommand("entry.delete", message)
        : await entryWorkflowService.deleteEntry(message);
      await json(res, result);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entries/source-ref/remove") {
      logApi(req.method, url.pathname);
      const authorization = entryMutationAuthorization.authorizeManage({ user: currentUser });
      if (!authorization.ok) return denyMutation(res, authorization);
      const payload = { ...(await readBodyJson(req)), actor: authorization.actor };
      const result = executeEntryCommand
        ? await executeEntryCommand("entry.source-ref.remove", payload)
        : await entryWorkflowService.removeEntrySourceRef(payload);
      await json(res, result);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entries/source-warning/ignore") {
      logApi(req.method, url.pathname);
      const authorization = entryMutationAuthorization.authorizeManage({ user: currentUser });
      if (!authorization.ok) return denyMutation(res, authorization);
      const payload = {
        ...(await readBodyJson(req)),
        actor: authorization.actor
      };
      await json(res, executeEntryCommand
        ? await executeEntryCommand("entry.source-warning.ignore", payload)
        : await entryWorkflowService.ignoreEntrySourceWarning(payload));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/vector/delete-sources") {
      logApi(req.method, url.pathname);
      const authorization = entryMutationAuthorization.authorizeManage({ user: currentUser });
      if (!authorization.ok) return denyMutation(res, authorization);
      const payload = await readBodyJson(req);
      const sourceIds = payload.sourceIds || [payload.sourceId];
      const indexPort = sourceIndexService || vectorStore;
      const cleanup = indexPort?.deleteBySourceIdsIfUnreferenced;
      await json(res, cleanup
        ? await cleanup.call(indexPort, sourceIds)
        : { ok: false, skipped: true, reason: "conditional-delete-unavailable" });
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/drafts/reject") {
      logApi(req.method, url.pathname);
      const authorization = entryMutationAuthorization.authorizeManage({ user: currentUser });
      if (!authorization.ok) return denyMutation(res, authorization);
      const payload = {
        ...(await readBodyJson(req)),
        reviewer: authorization.actor,
        actor: authorization.actor
      };
      await json(res, executeEntryCommand
        ? await executeEntryCommand("entry.reject-draft", payload)
        : await entryWorkflowService.rejectDraft(payload));
      return true;
    }
    return false;
  }

  async function denyMutation(res, authorization) {
    await json(res, authorization, authorization.status || 403);
    return true;
  }

  return { handle };
}

function compactDraftApprovalResult(result = {}, payload = {}) {
  if (result.statePatch || !result.state) return result;
  return compactEntryWorkflowResult(result, buildDraftApprovalStatePatch(result.state, {
    draftId: payload.draftId,
    entryId: result.entryId,
    entryTitle: result.entryTitle || payload.title,
    entryType: payload.type,
    relatedEntries: result.relatedEntries || [],
    sourceIds: result.sourceIds || []
  }));
}

function compactDraftAutoFixResult(result = {}, draftId = "") {
  if (result.statePatch || !result.state) return result;
  const draft = result.draft || (result.state.drafts || []).find((item) => item.id === draftId);
  return compactEntryWorkflowResult(result, buildDraftAutoFixStatePatch(draft, result.state.sources || []));
}

module.exports = { createEntryWriteRoutes };
