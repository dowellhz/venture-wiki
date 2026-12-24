(function initWikiReviewActionController(global) {
  const personDuplicateReviewActionController = global.WikiPersonDuplicateReviewActionController
    || (typeof require === "function" ? require("./person-duplicate-review-action-controller.js") : null);

  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient = null,
      getState = () => ({}),
      setState = () => {},
      getSelectedDraftId = () => "",
      reviewViewModel,
      appViewModel,
      readDraftForm = () => null,
      syncCompanyIntroSection = (_type, sections) => sections || {},
      id = (prefix) => `${prefix}_${Date.now().toString(36)}`,
      now = () => new Date().toISOString(),
      normalizeTimestamp = (value) => value,
      switchView = () => {},
      render = () => {},
      renderBackendStatus = () => {},
      alertUser = (message) => global.alert?.(message),
      onPersonDuplicateReviewResolved = () => {},
      getWikiDirectoryType = () => "",
      selectPublishedEntryRoute = null,
      setSelectedEntryId = () => {},
      setWikiDirectoryType = () => {}
    } = deps;
    const { drafts, entries, sources, pipeline, personDuplicateReviewQueue, setNextState } = createReviewActionStateAccess(getState, setState);
    const selectPublishedEntry = createPublishedEntrySelector({ selectPublishedEntryRoute, setSelectedEntryId, setWikiDirectoryType });
    const personDuplicateReviewActions = personDuplicateReviewActionController.create({
      apiBase,
      apiClient,
      getReviews: personDuplicateReviewQueue,
      setState,
      setBackendAvailable: (available) => appViewModel.setBackendAvailable(available),
      renderBackendStatus,
      selectExistingOrFirstVisibleItem: reviewViewModel.selectExistingOrFirstVisibleItem,
      render,
      alertUser,
      onResolved: onPersonDuplicateReviewResolved
    });

    async function approveDraft(draftId) {
      const draft = drafts().find((item) => item.id === draftId);
      if (!draft) return;
      const form = readDraftForm(draft) || {};
      const editedTitle = form.title || draft.title;
      const editedType = form.type || draft.type;
      const editedSummary = form.summary || draft.summary;
      const editedCompanyIntro = form.companyIntro || draft.companyIntro || editedSummary;
      const sections = syncCompanyIntroSection(editedType, form.sections || draft.sections || {}, editedCompanyIntro);

      if (apiBase && apiClient) {
        const handled = await approveDraftViaApi({
          draft,
          draftId,
          editedTitle,
          editedType,
          editedSummary,
          editedCompanyIntro,
          sections
        });
        if (handled) return;
      }

      approveDraftLocally({
        draft,
        draftId,
        editedTitle,
        editedType,
        editedSummary,
        editedCompanyIntro,
        sections
      });
    }

    async function approveDraftViaApi({ draft, draftId, editedTitle, editedType, editedSummary, editedCompanyIntro, sections }) {
      try {
        const payload = await apiClient.postJson("/api/drafts/approve", {
          draftId,
          title: editedTitle,
          type: editedType,
          summary: editedSummary,
          companyIntro: editedCompanyIntro,
          sections,
          reviewer: "更新人"
        });
        if (!payload.ok) {
          if (payload.publicationFreshness?.expired) {
            setState({ ...getState(), drafts: drafts().filter((item) => item.id !== draftId) });
            reviewViewModel.selectFirstVisibleItem();
            render();
            return true;
          }
          if (payload.state || payload.statePatch) {
            applyResponseState(payload);
            reviewViewModel.selectExistingOrFirstVisibleItem(draftId);
            render();
          }
          if (payload.error === "Draft not found" && openPublishedEntryForDraft({ title: editedTitle, type: editedType, draft })) return true;
          alertUser(payload.error || "更新失败");
          return true;
        }
        applyResponseState(payload);
        appViewModel.setBackendAvailable(true);
        selectPublishedEntry(payload.entryId || entries()[0]?.id || "", editedType);
        reviewViewModel.selectFirstVisibleItem();
        switchView("wiki");
        render();
        return true;
      } catch (error) {
        appViewModel.setBackendAvailable(false);
        renderBackendStatus();
        alertUser(`连接后端失败，无法发布草稿：${error.message}`);
        return true;
      }
    }

    function approveDraftLocally({ draft, draftId, editedTitle, editedType, editedSummary, editedCompanyIntro, sections }) {
      if (!reviewViewModel.hasDraftEvidence(draft)) {
        alertUser("该草稿没有可用来源正文或原始网页，不能发布。请先重新抓取或上传材料。");
        return;
      }
      const existing = entries().find((entry) => entry.title === editedTitle && entry.type === editedType);
      const approvedAt = now();
      const approvalPlan = reviewViewModel.buildDraftApprovalPlan({
        draft,
        existingEntry: existing,
        editedTitle,
        editedType,
        editedSummary,
        editedCompanyIntro,
        sections,
        approvedAt,
        entryId: id("entry"),
        entryCreatedAt: normalizeTimestamp(draft.createdAt) || approvedAt,
        currentYear: new Date(approvedAt).getFullYear().toString(),
        reviewer: "更新人"
      });
      if (!approvalPlan) return;

      const nextEntries = approvalPlan.action === "update" && existing
        ? entries().map((entry) => entry.id === existing.id ? approvalPlan.entry : entry)
        : [approvalPlan.entry, ...entries()];
      const selectedEntryId = approvalPlan.entry.id;
      setNextState({
        entries: nextEntries,
        sources: reviewViewModel.markDraftSourcesApproved(sources(), draft, selectedEntryId),
        pipeline: reviewViewModel.markDraftPipelinePublished(pipeline(), sources(), draft),
        drafts: drafts().filter((item) => item.id !== draftId)
      });
      selectPublishedEntry(selectedEntryId, editedType);
      reviewViewModel.selectFirstVisibleItem();
      switchView("wiki");
      render();
    }

    function openPublishedEntryForDraft({ title, type, draft } = {}) {
      const entry = reviewViewModel.findPublishedEntryForDraftTitle(
        type || draft?.type,
        title || draft?.title || draft?.entryName || ""
      );
      if (!entry) return false;
      selectPublishedEntry(entry.id, entry.type || type || getWikiDirectoryType());
      reviewViewModel.selectFirstVisibleItem();
      switchView("wiki");
      render();
      return true;
    }

    async function autoFixSelectedDraft() {
      const draftId = getSelectedDraftId();
      if (!draftId || !apiBase || !apiClient) return;
      const draft = drafts().find((item) => item.id === draftId);
      if (!draft) return;
      try {
        const payload = await apiClient.postJson("/api/drafts/auto-fix", {
          draftId,
          actor: "前端自动修复"
        });
        if (!payload.ok) throw new Error(payload.error || "自动修复失败");
        applyResponseState(payload);
        reviewViewModel.selectExistingOrFirstVisibleItem(draftId);
        appViewModel.setBackendAvailable(true);
        render();
      } catch (error) {
        appViewModel.setBackendAvailable(false);
        renderBackendStatus();
        alertUser(`自动修复失败：${error.message}`);
      }
    }

    async function rejectDraft(draftId) {
      const draft = drafts().find((item) => item.id === draftId);
      if (!draft) return;
      if (apiBase && appViewModel.getBackendAvailable()) {
        try {
          const payload = await apiClient.postJson("/api/drafts/reject", {
            draftId,
            expectedDraftRevision: draft.draftRevision || "legacy-local"
          });
          if (!payload.ok) throw new Error(payload.error || "退回失败");
          setState(payload.state);
          reviewViewModel.selectFirstVisibleItem();
          render();
          return;
        } catch {
          appViewModel.setBackendAvailable(false);
          renderBackendStatus();
        }
      }
      setNextState({
        drafts: drafts().filter((item) => item.id !== draftId),
        sources: reviewViewModel.markDraftSourcesRejected(sources(), draft)
      });
      reviewViewModel.selectFirstVisibleItem();
      render();
    }

    function applyResponseState(payload = {}) {
      if (payload.state) return setState(payload.state);
      if (payload.statePatch) return setState(applyEntryWorkflowStatePatch(getState(), payload.statePatch));
      return getState();
    }

    return {
      approveDraft,
      autoFixSelectedDraft,
      rejectDraft,
      approvePersonDuplicateReview: personDuplicateReviewActions.approve,
      rejectPersonDuplicateReview: personDuplicateReviewActions.reject,
      openPublishedEntryForDraft
    };
  }

  function createPublishedEntrySelector({ selectPublishedEntryRoute, setSelectedEntryId, setWikiDirectoryType }) {
    return (entryId, fallbackType = "") => {
      if (typeof selectPublishedEntryRoute === "function") return selectPublishedEntryRoute(entryId, fallbackType);
      setSelectedEntryId(entryId);
      setWikiDirectoryType(fallbackType);
    };
  }

  function createReviewActionStateAccess(getState, setState) {
    const state = () => {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    };
    const list = (key) => () => Array.isArray(state()[key]) ? state()[key] : [];
    return {
      drafts: list("drafts"),
      entries: list("entries"),
      sources: list("sources"),
      pipeline: list("pipeline"),
      personDuplicateReviewQueue: list("personDuplicateReviewQueue"),
      setNextState: (patch = {}) => {
        const nextState = { ...state(), ...patch };
        setState(nextState);
        return nextState;
      }
    };
  }

  function applyEntryWorkflowStatePatch(state = {}, patch = {}) {
    const next = { ...(state && typeof state === "object" ? state : {}) };
    const collections = new Set([
      ...Object.keys(patch.upsert || {}),
      ...Object.keys(patch.remove || {})
    ]);
    for (const key of collections) {
      const current = Array.isArray(next[key]) ? next[key] : [];
      const removedIds = new Set((patch.remove?.[key] || []).map((id) => String(id || "")));
      const incoming = Array.isArray(patch.upsert?.[key]) ? patch.upsert[key] : [];
      const incomingById = new Map(incoming
        .filter((item) => item && String(item.id || ""))
        .map((item) => [String(item.id), item]));
      const merged = current
        .filter((item) => !removedIds.has(String(item?.id || "")))
        .map((item) => incomingById.get(String(item?.id || "")) || item);
      const existingIds = new Set(merged.map((item) => String(item?.id || "")).filter(Boolean));
      const added = incoming.filter((item) => !existingIds.has(String(item?.id || "")));
      next[key] = [...added, ...merged];
    }
    return next;
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiReviewActionController = api;
})(typeof window !== "undefined" ? window : globalThis);
