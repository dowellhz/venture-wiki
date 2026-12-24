(function initWikiAdminActionController(global) {
  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient = null,
      getState = () => ({}),
      setState = () => {},
      adminViewModel,
      runtimeConfigController,
      normalizeCompanyTaxonomy = (value) => Array.isArray(value) ? value : [],
      defaultCompanyTaxonomy = [],
      readCompanyTaxonomyText = () => "",
      saveState = () => {},
      render = () => {},
      renderAdmin = () => {},
      hydrateAuditEvents = async () => {},
      hydrateWikiLintStatus = async () => {}
    } = deps;
    const { state, setNextState } = createAdminStateAccess(getState, setState);
    const runtimeConfigActions = createRuntimeConfigActions({ adminViewModel, runtimeConfigController });

    function saveCompanyTaxonomy() {
      try {
        const parsed = JSON.parse(readCompanyTaxonomyText());
        const normalized = normalizeCompanyTaxonomy(parsed);
        if (!normalized.length) throw new Error("至少需要一个一级类目，并且每个一级类目至少有一个二级类目。");
        setNextState({ companyTaxonomy: normalized });
        adminViewModel.setTaxonomyEditorMessage(`已保存 ${normalized.length} 个一级类目`);
        saveState();
        render();
      } catch (error) {
        adminViewModel.setTaxonomyEditorMessage(`保存失败：${error.message}`);
        renderAdmin();
      }
    }

    function resetCompanyTaxonomy() {
      setNextState({ companyTaxonomy: normalizeCompanyTaxonomy(defaultCompanyTaxonomy) });
      adminViewModel.setTaxonomyEditorMessage("已恢复默认分类");
      saveState();
      render();
    }

    async function runWikiLint() {
      if (!apiBase || !apiClient) return;
      setNextState({ lintFindings: state().lintFindings || [] });
      renderAdmin();
      try {
        const result = await apiClient.postJson("/api/wiki-lint/run", { actor: "前端手动检查" });
        adminViewModel.applyWikiLintStatus({
          lintFindings: result.findings || [],
          lintExecutions: result.state?.lintExecutions,
          lintRuns: result.state?.lintRuns
        });
        adminViewModel.invalidateWikiLintStatus();
        await hydrateAuditEvents();
        await hydrateWikiLintStatus();
      } catch (error) {
        adminViewModel.setModelTestResult({ ok: false, error: `Wiki 清洗检查失败：${error.message}` });
      }
      renderAdmin();
    }

    async function subscribeWeeklyFinancingEmail(button = null) {
      if (!apiBase || !apiClient) return;
      const scopedInput = button?.closest?.(".weekly-financing-subscribe-form")?.querySelector?.("input[type='email']");
      const input = scopedInput || (typeof document !== "undefined" ? document.querySelector("#weeklyFinancingSubscribeEmailInput") : null);
      const email = String(input?.value || "").trim();
      const originalText = button?.textContent || "";
      if (button) {
        button.disabled = true;
        button.textContent = "订阅中";
      }
      try {
        if (!email) throw new Error("请输入有效 email 地址");
        const result = await apiClient.postJson("/api/weekly-financing/subscribe", {
          email,
          source: "weekly-directory"
        });
        if (!result?.ok) throw new Error(result?.error || "订阅失败");
        if (input) input.value = "";
        if (button) button.textContent = "已订阅";
        adminViewModel.setModelTestResult({ ok: true, message: `已订阅速递：${result.email}` });
      } catch (error) {
        if (button) button.textContent = "订阅失败";
        adminViewModel.setModelTestResult({ ok: false, error: `订阅速递失败：${error.message}` });
      } finally {
        if (button) {
          setTimeout(() => {
            button.disabled = false;
            button.textContent = originalText || "订阅";
          }, 1600);
        }
      }
      renderAdmin();
    }

    const loadFactAuditPage = (afterId = "") => loadLintTaskPage("factAudit", afterId);
    const loadRemediationPage = (afterId = "") => loadLintTaskPage("remediation", afterId);
    async function loadLintTaskPage(field, afterId) {
      if (!apiBase || !apiClient) return;
      const parameter = field === "factAudit" ? "auditAfterEntryId" : "repairAfterFindingId";
      try {
        const result = await apiClient.requestJson(`/api/wiki-lint/status?${parameter}=${encodeURIComponent(afterId)}`);
        if (!result?.ok || !result[field]) throw new Error(result?.error || "任务状态读取失败");
        adminViewModel.applyWikiLintStatus(afterId ? { [field]: result[field] } : result);
        adminViewModel.setModelTestResult({ ok: true, message: "状态已刷新" });
      } catch (error) {
        adminViewModel.setModelTestResult({ ok: false, error: error.message });
      }
      renderAdmin();
    }

    async function reviewFactAuditFinding(button) {
      if (!apiBase || !apiClient || !button) return;
      const reason = String(button.closest?.(".audit-row")?.querySelector?.("[data-fact-audit-reason]")?.value || "").trim();
      try {
        if (!reason) throw new Error("请填写处理原因");
        const result = await apiClient.postJson("/api/wiki-lint/fact-audit/review", {
          findingId: button.dataset.factAuditReview, action: button.dataset.action, reason,
          expected: { jobId: button.dataset.jobId, inputRevision: button.dataset.inputRevision, reviewVersion: Number(button.dataset.reviewVersion) }
        });
        if (!result?.ok) throw new Error(result?.error || "处理未保存，请刷新后重试");
        adminViewModel.setModelTestResult({ ok: true, message: "审计处理已保存" });
      } catch (error) {
        adminViewModel.setModelTestResult({ ok: false, error: error.message });
      }
      adminViewModel.invalidateWikiLintStatus();
      await hydrateWikiLintStatus();
      renderAdmin();
    }

    async function applyWikiLintFinding(findingId, candidateId = "") {
      if (!apiBase || !apiClient || !findingId) return;
      try {
        const result = await apiClient.postJson("/api/wiki-lint/apply", { findingId, candidateId, actor: "前端手动应用" });
        if (result.state) adminViewModel.applyWikiLintStatus(result.state, { replaceState: true });
        if (result.lint?.findings) adminViewModel.applyWikiLintStatus({ lintFindings: result.lint.findings });
        adminViewModel.invalidateWikiLintStatus();
        await hydrateAuditEvents();
        await hydrateWikiLintStatus();
      } catch (error) {
        adminViewModel.setModelTestResult({ ok: false, error: `应用清洗失败：${error.message}` });
      }
      render();
    }

    async function applyWikiLintRemediation(findingId) {
      if (!apiBase || !apiClient || !findingId) return;
      try {
        const result = await apiClient.postJson("/api/wiki-lint/remediation/apply", { findingId, actor: "前端应用 AI 修补" });
        if (result.state) adminViewModel.applyWikiLintStatus(result.state, { replaceState: true });
        adminViewModel.invalidateWikiLintStatus();
        await hydrateAuditEvents();
        await hydrateWikiLintStatus();
      } catch (error) {
        adminViewModel.setModelTestResult({ ok: false, error: `应用 AI 修补失败：${error.message}` });
      }
      render();
    }

    async function saveWikiLintConfigPatch(patch = {}) {
      if (!apiBase || !apiClient) return;
      try {
        const current = state().lintConfig || {};
        const result = await apiClient.postJson("/api/wiki-lint/config", {
          mode: current.mode || "trust-ai",
          autoApplyKinds: current.autoApplyKinds || undefined,
          remediationEnabled: Boolean(current.remediationEnabled),
          remediationAutoApply: Boolean(current.remediationAutoApply),
          ...patch,
          actor: "前端配置"
        });
        if (result.state) setState(result.state);
        else if (result.lintConfig) setNextState({ lintConfig: result.lintConfig });
        await hydrateAuditEvents();
      } catch (error) {
        adminViewModel.setModelTestResult({ ok: false, error: `保存清洗配置失败：${error.message}` });
      }
      render();
    }

    async function setWikiLintMode(mode) {
      return saveWikiLintConfigPatch({ mode });
    }

    async function setWikiLintRemediationConfig(field, value) {
      if (!["remediationEnabled", "remediationAutoApply"].includes(field)) return;
      return saveWikiLintConfigPatch({ [field]: value === true || value === "1" || value === "true" });
    }

    return {
      ...runtimeConfigActions,
      saveCompanyTaxonomy,
      resetCompanyTaxonomy,
      subscribeWeeklyFinancingEmail,
      runWikiLint,
      applyWikiLintFinding,
      reviewFactAuditFinding,
      loadFactAuditPage,
      loadRemediationPage,
      applyWikiLintRemediation,
      setWikiLintMode,
      setWikiLintRemediationConfig
    };
  }

  function createRuntimeConfigActions({ adminViewModel, runtimeConfigController }) {
    const markConfigDraftActive = () => adminViewModel.setConfigDraftActive(true);
    return {
      testModelConnection: (role = "main") => runtimeConfigController.testModelConnection(role),
      selectRuntimeModelProfile: (profileId, role = "main") => {
        markConfigDraftActive();
        return runtimeConfigController.selectRuntimeModelProfile(profileId, role);
      },
      updateRuntimeModelName: (modelName, role = "main") => {
        markConfigDraftActive();
        return runtimeConfigController.updateRuntimeModelName(modelName, role);
      },
      updateRuntimeWebSearchProvider: (provider) => {
        markConfigDraftActive();
        return runtimeConfigController.updateRuntimeWebSearchProvider(provider);
      },
      updateRuntimeSearchConfigField: (field, value, siteId = "") => {
        markConfigDraftActive();
        return runtimeConfigController.updateRuntimeSearchConfigField(field, value, siteId);
      },
      saveRuntimeConfig: async (scope = "all") => {
        const saved = await runtimeConfigController.saveRuntimeConfig(scope);
        if (saved) adminViewModel.setConfigDraftActive(false);
        return saved;
      },
      toggleFeishuConnectionEditor: (index) => runtimeConfigController.toggleFeishuConnectionEditor(index),
      updateFeishuVerificationVisibility: (select) => runtimeConfigController.updateFeishuVerificationVisibility(select),
      confirmFeishuConnectionEdit: () => runtimeConfigController.confirmFeishuConnectionEdit(),
      deleteFeishuConnection: (index) => runtimeConfigController.deleteFeishuConnection(index),
      testFeishuConnection: (index = null) => runtimeConfigController.testFeishuConnection(index),
      testWebSearchConnection: () => runtimeConfigController.testWebSearchConnection(),
      testOpenDeepResearchConnection: () => runtimeConfigController.testOpenDeepResearchConnection(),
      testChromiumSearchConnection: () => runtimeConfigController.testChromiumSearchConnection(),
      refreshChromiumSearchStatus: () => runtimeConfigController.refreshChromiumSearchStatus(),
      probeChromiumSearchEngine: (engine) => runtimeConfigController.probeChromiumSearchEngine(engine),
      toggleFeishuLongConnection: (action) => runtimeConfigController.toggleFeishuLongConnection(action)
    };
  }

  function createAdminStateAccess(getState, setState) {
    const state = () => {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    };
    return {
      state,
      setNextState: (patch = {}) => {
        const nextState = { ...state(), ...patch };
        setState(nextState);
        return nextState;
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAdminActionController = api;
})(typeof window !== "undefined" ? window : globalThis);
