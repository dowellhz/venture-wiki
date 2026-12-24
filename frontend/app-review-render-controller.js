(function initWikiAppReviewRenderController(global) {
  function create(deps = {}) {
    const {
      query,
      templates = {},
      getState = () => ({}),
      setState = () => {},
      getSelectedDraftId = () => "",
      setSelectedDraftId = () => {},
      stateClient = null,
      ingestViewModel,
      reviewViewModel,
      richTextEditorController,
      syncCompanyIntroSection = (_type, sections) => sections || {},
      escapeHtml = (value) => String(value || ""),
      formatRichText = (value) => String(value || ""),
      formatEditorText = (value) => String(value || ""),
      excerpt = (value) => String(value || ""),
      formatDisplayTimestamp = (value) => String(value || ""),
      getAuditEvents = () => [],
      reviewInboxController = null,
      logger = global.console,
      reviewView = global.WikiReviewView
    } = deps;
    const draftHydration = new Map();

    function state() {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    }

    function renderDrafts() {
      reviewInboxController?.render?.();
      reviewInboxController?.hydrate?.({ force: true }).catch?.(() => {});
      const currentState = state();
      const previousSelectedDraftId = getSelectedDraftId();
      const ingestPending = ingestViewModel.getPending();
      const selectedModel = reviewViewModel.getReviewModel();
      const detailStatus = selectedModel.kind === "draft"
        ? ensureDraftDetailHydrated(selectedModel.draft)
        : "idle";
      const reviewModel = selectedModel.kind === "draft" && selectedModel.draft?.__compact
        ? {
            ...selectedModel,
            kind: detailStatus === "error" ? "draft_detail_error" : "draft_detail_loading",
            detailError: draftHydration.get(selectedModel.draft.id)?.error || ""
          }
        : selectedModel;
      const nextSelectedDraftId = reviewView.renderDraftsView({
        $: query,
        templates,
        sources: currentState.sources,
        drafts: currentState.drafts,
        ingestPending,
        selectedDraftId: previousSelectedDraftId,
        reviewModel,
        syncCompanyIntroSection,
        escapeHtml,
        formatRichText,
        formatEditorText,
        excerpt,
        formatDisplayTimestamp,
        auditEvents: getAuditEvents(),
        lintExecutions: currentState.lintExecutions || []
      });
      setSelectedDraftId(nextSelectedDraftId);
      if (reviewModel.kind === "draft" && nextSelectedDraftId && nextSelectedDraftId !== ingestPending?.id) {
        const draft = (currentState.drafts || []).find((item) => item.id === nextSelectedDraftId);
        richTextEditorController.mountDraftCompanyIntroEditor(draft?.companyIntro || draft?.summary || "");
        richTextEditorController.mountDraftSectionEditors();
        richTextEditorController.bindCompanyIntroSync();
      }
      if (previousSelectedDraftId !== nextSelectedDraftId) setSelectedDraftId(nextSelectedDraftId || "");
    }

    function ensureDraftDetailHydrated(draft = null) {
      if (!draft?.id || !draft.__compact || !stateClient?.hydrateDraftDetail) return "loaded";
      const current = draftHydration.get(draft.id);
      if (current?.status === "loading" || current?.status === "error") return current.status;
      draftHydration.set(draft.id, { status: "loading", error: "" });
      Promise.resolve(stateClient.hydrateDraftDetail(draft.id))
        .then((payload) => {
          if (!payload?.ok || !payload.draft?.id) throw new Error(payload?.error || "草稿详情加载失败");
          mergeDraftDetailPayload(payload);
          draftHydration.set(draft.id, { status: "loaded", error: "" });
          if (getSelectedDraftId() === draft.id) renderDrafts();
        })
        .catch((error) => {
          logger?.warn?.("草稿详情加载失败", error);
          draftHydration.set(draft.id, { status: "error", error: error?.message || String(error) });
          if (getSelectedDraftId() === draft.id) renderDrafts();
        });
      return "loading";
    }

    function mergeDraftDetailPayload(payload = {}) {
      const current = state();
      const draft = payload.draft;
      const drafts = Array.isArray(current.drafts) ? current.drafts : [];
      const draftIndex = drafts.findIndex((item) => item?.id === draft.id);
      const nextDrafts = draftIndex >= 0
        ? drafts.map((item, index) => index === draftIndex ? draft : item)
        : [...drafts, draft];
      const sourceById = new Map((current.sources || []).map((source) => [source?.id, source]).filter(([id]) => id));
      for (const source of payload.sources || []) {
        if (source?.id) sourceById.set(source.id, source);
      }
      setState({
        ...current,
        drafts: nextDrafts,
        sources: Array.from(sourceById.values())
      });
    }

    return { ensureDraftDetailHydrated, mergeDraftDetailPayload, renderDrafts };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppReviewRenderController = api;
})(typeof window !== "undefined" ? window : globalThis);
