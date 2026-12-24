(function initWikiEntryActionController(global) {
  const personApiClientFactory = global.WikiPersonApiClient || optionalRequire("./person/person-api-client.js");
  const personEnrichmentActionsFactory = global.WikiPersonEnrichmentActions || optionalRequire("./person/person-enrichment-actions.js");
  const personPromotionFactory = global.WikiEntryActionPersonPromotion || optionalRequire("./entry-action-person-promotion.js");
  const entryState = global.WikiEntryStateMachine || optionalRequire("../entry/entry-state-machine.js") || {};
  const actionSupport = global.WikiEntryActionSupport || optionalRequire("./entry-action-support.js");
  const ENTRY_STATES = entryState.ENTRY_STATES || { DRAFT: "草稿", PUBLISHED: "已发布", ARCHIVED: "已归档" };

  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      apiClient = null,
      apiPath = (path) => path,
      getState = () => ({}),
      getDisplayState = getState,
      setState = () => {},
      appViewModel,
      entryDetailViewModel,
      saveState = () => {},
      id = (prefix) => `${prefix}_${Date.now().toString(36)}`,
      now = () => new Date().toISOString(),
      buildSections = (_type, text) => ({ 简介: text || "" }),
      personFactModel = global.WikiPersonFactModel?.create?.({ now, id }) || null,
      switchView = () => {},
      render = () => {},
      renderEntryDetail = () => {},
      renderBackendStatus = () => {},
      confirmUser = (message) => global.confirm?.(message),
      promptUser = (message, defaultValue = "") => global.prompt?.(message, defaultValue),
      alertUser = (message) => global.alert?.(message),
      setSelectedEntryId = () => {},
      setWikiDirectoryType = () => {},
      navigateTo = (href) => { global.location.href = href; }
    } = deps;
    const personApiClient = deps.personApiClient || personApiClientFactory?.create?.({ apiClient }) || null;
    const personPromotion = deps.personPromotion || personPromotionFactory?.create?.({
      personFactModel,
      entryStates: ENTRY_STATES,
      now,
      id
    }) || {};

    const { state, entries, findEntry, isUsCompanyEntry, isLikelyUsCompanyId } =
      actionSupport.createStateAccess({ getState, getDisplayState });

    const personActions = deps.personEnrichmentActions || personEnrichmentActionsFactory?.create?.({
      apiBase,
      apiClient,
      personApiClient,
      appViewModel,
      findEntry,
      getState,
      entries,
      setState,
      saveState,
      setSelectedEntryId,
      render,
      renderBackendStatus,
      promptUser,
      alertUser,
      personFactModel,
      id,
      now
    }) || {};
    const actionUi = actionSupport.createUi({
      findEntry, entryDetailViewModel, isUsCompanyEntry, isLikelyUsCompanyId,
      selectPublishedEntry, renderEntryDetail, appViewModel, alertUser, navigateTo, apiPath, apiClient
    });
    const personActionDelegates = createPersonActionDelegates(personActions);

    async function deleteEntry(entryId) {
      const entry = findEntry(entryId);
      if (!entry) return;
      const confirmed = confirmUser(`确定删除条目「${entry.title}」吗？\n\n来源记录会保留，但该条目会从 Wiki 列表中移除。`);
      if (!confirmed) return;
      if (apiBase) {
        await deleteEntryViaApi(entryId, entry);
        return;
      }
      deleteEntryLocally(entryId, entry);
    }

    async function deleteEntryViaApi(entryId, entry) {
      try {
        const payload = await apiClient.postJson("/api/entries/delete", {
          entryId,
          expectedRevision: Number.isInteger(Number(entry.entryRevision)) ? Number(entry.entryRevision) : undefined,
          actor: "当前用户"
        });
        if (!payload.ok) throw new Error(payload.error || "删除失败");
        setState(payload.state);
        selectDirectoryAfterEntryRemoval(entry.type);
        appViewModel.setBackendAvailable(true);
        switchView("wiki");
        render();
      } catch (error) {
        appViewModel.setBackendAvailable(false);
        renderBackendStatus();
        alertUser(`删除失败：${error.message}`);
      }
    }

    function deleteEntryLocally(entryId, entry) {
      const current = state();
      const nextState = {
        ...current,
        entries: entries().filter((item) => item.id !== entryId),
        sources: (current.sources || []).map((source) => ({
          ...source,
          usedBy: (source.usedBy || []).filter((idValue) => idValue !== entryId)
        }))
      };
      if (nextState.financingRadar?.candidates) {
        nextState.financingRadar = {
          ...nextState.financingRadar,
          candidates: nextState.financingRadar.candidates.map((candidate) => {
            if (candidate.entryId !== entryId && candidate.autoIngestEntryId !== entryId) return candidate;
            return {
              ...candidate,
              entryId: "",
              entryTitle: "",
              autoIngestEntryId: "",
              autoIngestStatus: candidate.autoIngestStatus === "succeeded" ? "" : (candidate.autoIngestStatus || "")
            };
          })
        };
      }
      setState(nextState);
      selectDirectoryAfterEntryRemoval(entry.type);
      switchView("wiki");
      render();
    }

    function createManualEntry(event) {
      event.preventDefault();
      const title = $("#entryTitleInput")?.value.trim() || "";
      const type = $("#entryTypeInput")?.value || "公司";
      const summary = $("#entrySummaryInput")?.value.trim() || "";
      const createdAt = now();
      const entry = {
        id: id("entry"),
        title,
        type,
        status: ENTRY_STATES.DRAFT,
        owner: "当前用户",
        createdAt,
        ingestedAt: createdAt,
        updatedAt: createdAt,
        watch: false,
        summary,
        companyIntro: type === "公司" ? summary : "",
        tags: [type, "人工创建"],
        sections: buildSections(type, summary),
        timeline: [{ date: new Date(createdAt).getFullYear().toString(), text: "人工创建条目草稿" }],
        sourceIds: [],
        versions: [{ at: now(), by: "当前用户", reason: "人工创建条目" }]
      };
      setState({ ...state(), entries: [entry, ...entries()] });
      selectPublishedEntry(entry.id, type);
      $("#entryDialog")?.close?.();
      $("#entryForm")?.reset?.();
      switchView("wiki");
      render();
    }

    async function promoteSeededPerson(entryId) {
      const entry = findEntry(entryId);
      if (!entry || entry.type !== "人物" || entry.personProfile?.dataStatus !== "seeded") {
        alertUser("没有找到可转为正式条目的人物种子。");
        return;
      }
      const formalEntry = buildFormalPersonEntry(entry);
      if (entries().some((item) => item.id === formalEntry.id)) {
        selectPublishedEntry(formalEntry.id, "人物");
        renderEntryDetail();
        return;
      }
      if (apiBase && apiClient) {
        try {
          const payload = await apiClient.postJson("/api/entries/create", {
            entry: formalEntry,
            actor: "当前用户",
            reason: "从 CEO 种子人物转为正式条目"
          });
          if (!payload.ok) throw new Error(payload.error || "创建失败");
          if (payload.state) setState(payload.state);
          appViewModel.setBackendAvailable?.(true);
        } catch (error) {
          appViewModel.setBackendAvailable?.(false);
          renderBackendStatus();
          alertUser(`转为正式条目失败：${error.message}`);
          return;
        }
      } else {
        setState({ ...state(), entries: [formalEntry, ...entries()] });
        saveState();
      }
      selectPublishedEntry(formalEntry.id, "人物");
      switchView("wiki");
      render();
    }

    function selectPublishedEntry(entryId, fallbackType = "") {
      if (typeof appViewModel?.selectPublishedEntryRoute === "function") {
        appViewModel.selectPublishedEntryRoute(entryId, fallbackType);
        return;
      }
      setSelectedEntryId(entryId);
      if (fallbackType) setWikiDirectoryType(fallbackType);
    }

    function selectDirectoryAfterEntryRemoval(type = "") {
      if (type === "公司" && typeof appViewModel?.selectCompanyDirectoryRoute === "function") {
        appViewModel.selectCompanyDirectoryRoute({ page: 1 });
        return;
      }
      if (typeof appViewModel?.selectWikiTypeRoute === "function") {
        appViewModel.selectWikiTypeRoute(type || "公司", { page: 1 });
        return;
      }
      setSelectedEntryId("");
      setWikiDirectoryType(type);
    }

    function buildFormalPersonEntry(seed = {}) {
      return personPromotion.buildFormalPersonEntry?.(seed);
    }

    return {
      ...actionUi,
      deleteEntry,
      createManualEntry,
      promoteSeededPerson,
      ...personActionDelegates,
      buildFormalPersonEntry
    };
  }

  function createPersonActionDelegates(personActions) {
    return {
      createPersonManualEnrichment: (entryId) => personActions.createPersonManualEnrichment?.(entryId),
      createPersonSearchClues: (entryId) => personActions.createPersonSearchClues?.(entryId),
      runPersonEnrichment: (entryId, payload = {}) => personActions.runPersonEnrichment?.(entryId, payload),
      acceptPersonFact: (entryId, factId) => personActions.acceptPersonFact?.(entryId, factId),
      rejectPersonFact: (entryId, factId) => personActions.rejectPersonFact?.(entryId, factId)
    };
  }

  function optionalRequire(path) {
    try {
      if (typeof require === "function") return require(path);
    } catch {}
    return null;
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryActionController = api;
})(typeof window !== "undefined" ? window : globalThis);
