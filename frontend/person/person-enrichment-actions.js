(function initWikiPersonEnrichmentActions(global) {
  const personManualEnrichmentPipeline = typeof require === "function"
    ? require("../../person/services/person-manual-enrichment-pipeline.js")
    : global.WikiPersonManualEnrichmentPipeline;

  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient = null,
      personApiClient = null,
      appViewModel = {},
      findEntry = () => null,
      getState = () => ({}),
      entries = () => [],
      setState = () => {},
      saveState = () => {},
      setSelectedEntryId = () => {},
      render = () => {},
      renderBackendStatus = () => {},
      promptUser = (message, defaultValue = "") => global.prompt?.(message, defaultValue),
      alertUser = (message) => global.alert?.(message),
      personFactModel = null,
      id = (prefix) => `${prefix}_${Date.now().toString(36)}`,
      now = () => new Date().toISOString()
    } = deps;
    const manualEnrichmentPipeline = personFactModel?.extractCandidateFactsFromText && personManualEnrichmentPipeline
      ? personManualEnrichmentPipeline.createPersonManualEnrichmentPipeline({ factModel: personFactModel })
      : null;

    function state() {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    }

    async function createPersonManualEnrichment(entryId) {
      const entry = findEntry(entryId);
      if (!entry || entry.type !== "人物") return;
      const url = String(promptUser("输入人物资料来源 URL（可留空，只粘贴文本）：", "") || "").trim();
      const text = String(promptUser("粘贴官网/新闻/访谈中的人物资料文本：", "") || "").trim();
      if (!url && !text) return;
      await runPersonEnrichment(entryId, {
        mode: url ? "manual_url" : "manual_text",
        url,
        text,
        sourceName: url ? "" : "人工粘贴",
        actor: "当前用户"
      });
    }

    async function createPersonSearchClues(entryId) {
      const entry = findEntry(entryId);
      if (!entry || entry.type !== "人物") return;
      await runPersonEnrichment(entryId, { mode: "search", actor: "当前用户" });
    }

    async function runPersonEnrichment(entryId, payload = {}) {
      if (apiBase && apiClient) {
        try {
          if (!personApiClient) throw new Error("人物 API 客户端未初始化");
          const result = await personApiClient.createEnrichmentJob(entryId, payload);
          if (result.state) setState(result.state);
          appViewModel.setBackendAvailable?.(true);
          selectPublishedEntry(entryId, "人物");
          render();
          return result;
        } catch (error) {
          appViewModel.setBackendAvailable?.(false);
          renderBackendStatus();
          alertUser(`人物补全失败：${error.message}`);
          return null;
        }
      }
      return runPersonEnrichmentLocally(entryId, payload);
    }

    function runPersonEnrichmentLocally(entryId, payload = {}) {
      const entry = findEntry(entryId);
      if (!entry || !personFactModel) return null;
      const current = state();
      const result = payload.mode === "search"
        ? buildLocalPersonSearchClues(entry)
        : manualEnrichmentPipeline?.run(entry, payload, payload.mode || "manual_text");
      if (!result) {
        alertUser("人物补全质量门未加载，请刷新页面后重试。");
        return null;
      }
      const nextEntries = entries().map((item) => {
        if (item.id !== entryId) return item;
        const nextEntry = {
          ...item,
          evidence: personFactModel.mergeEvidence(item.evidence || [], result.evidence || []),
          personFacts: personFactModel.mergeFacts(item.personFacts || [], result.facts || []),
          personEnrichmentJobs: [{
            id: id("person_job"),
            entryId,
            mode: payload.mode || "manual_text",
            status: "candidate_ready",
            createdAt: now(),
            updatedAt: now(),
            result: {
              evidenceCount: (result.evidence || []).length,
              factCount: (result.facts || []).length
            }
          }, ...(item.personEnrichmentJobs || [])],
          updatedAt: now()
        };
        nextEntry.personProfile = {
          ...(nextEntry.personProfile || {}),
          dataStatus: nextEntry.personProfile?.dataStatus === "seeded" ? "enriched" : (nextEntry.personProfile?.dataStatus || "enriched")
        };
        return nextEntry;
      });
      setState({ ...current, entries: nextEntries });
      saveState();
      selectPublishedEntry(entryId, "人物");
      render();
      return result;
    }

    function buildLocalPersonSearchClues(entry = {}) {
      const companies = entry.personProfile?.currentCompanies || [];
      const primaryCompany = companies[0] || "";
      const queries = primaryCompany ? [
        `"${entry.title}" "${primaryCompany}" CEO`,
        `"${entry.title}" "${primaryCompany}" 官网`,
        `"${entry.title}" "${primaryCompany}" 采访`,
        `"${entry.title}" "${primaryCompany}" 演讲`,
        `"${entry.title}" "${primaryCompany}" 年报`,
        `"${entry.title}" "${primaryCompany}" 招股书`
      ] : [
        `"${entry.title}" 简介`,
        `"${entry.title}" 履历`,
        `"${entry.title}" 采访`,
        `"${entry.title}" 演讲`,
        `"${entry.title}" 教育经历`
      ];
      const cleanQueries = queries.filter((query) => !query.includes('""'));
      return {
        evidence: cleanQueries.map((query) => personFactModel.normalizeEvidence({
          id: id("evidence"),
          sourceType: "media",
          sourceName: "搜索线索",
          title: query,
          collectedAt: now(),
          collector: "search",
          excerpt: query,
          reliability: "low",
          usagePolicy: "link_only"
        })),
        facts: []
      };
    }

    async function acceptPersonFact(entryId, factId) {
      return decidePersonFact(entryId, factId, "accept");
    }

    async function rejectPersonFact(entryId, factId) {
      return decidePersonFact(entryId, factId, "reject");
    }

    async function decidePersonFact(entryId, factId, action) {
      if (!entryId || !factId) return null;
      if (apiBase && apiClient) {
        try {
          if (!personApiClient) throw new Error("人物 API 客户端未初始化");
          const result = await personApiClient.decideFact(entryId, factId, action, { actor: "当前用户" });
          if (result.state) setState(result.state);
          appViewModel.setBackendAvailable?.(true);
          selectPublishedEntry(entryId, "人物");
          render();
          return result;
        } catch (error) {
          appViewModel.setBackendAvailable?.(false);
          renderBackendStatus();
          alertUser(`人物事实审核失败：${error.message}`);
          return null;
        }
      }
      const current = state();
      const nextEntries = entries().map((item) => {
        if (item.id !== entryId || !personFactModel) return item;
        return personFactModel.applyFactDecision(item, factId, {
          status: action === "accept" ? "accepted" : "rejected"
        });
      });
      setState({ ...current, entries: nextEntries });
      saveState();
      selectPublishedEntry(entryId, "人物");
      render();
      return { ok: true };
    }

    function selectPublishedEntry(entryId, fallbackType = "") {
      if (typeof appViewModel?.selectPublishedEntryRoute === "function") {
        appViewModel.selectPublishedEntryRoute(entryId, fallbackType);
        return;
      }
      setSelectedEntryId(entryId);
    }

    return {
      createPersonManualEnrichment,
      createPersonSearchClues,
      runPersonEnrichment,
      acceptPersonFact,
      rejectPersonFact
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonEnrichmentActions = api;
})(typeof window !== "undefined" ? window : globalThis);
