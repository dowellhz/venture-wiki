(function initWikiAppEvents(global) {
  function bindAppEvents(deps) {
    const { $, document, actions } = deps;
    const logger = deps.logger || { error: () => {} };
    const ingestEventsController = deps.ingestEventsController || global.WikiIngestEventsController?.create?.({ documentRef: document });
    const qaEventsController = deps.qaEventsController || global.WikiQaEventsController?.create?.({ documentRef: document, query: $ });
    const entryDetailFlushSelector = "#entryDetail";
    const batchResultsFlushSelector = "#batchIngestResults";
    const appFlushSelector = ".view.active";
    const adminFlushSelector = [
      "#crawlerConfig",
      "#backgroundTaskConfig",
      "#modelConfig",
      "#connectorList",
      "#companyTaxonomyConfig",
      "#wikiLintPanel"
    ].join(",");
    const userManagementFlushSelector = "#userManagementConfig";

    function flushDeferredInteractionRenders(event = null) {
      const target = event?.target;
      if (shouldFlushForTarget(target, entryDetailFlushSelector)) actions.flushDeferredEntryDetailRender?.();
      if (shouldFlushForTarget(target, appFlushSelector)) actions.flushDeferredAppRender?.();
      if (shouldFlushForTarget(target, batchResultsFlushSelector)) actions.flushDeferredBatchResultsRender?.();
    }

    function flushDeferredAdminRenders(event) {
      if (shouldFlushForTarget(event?.target, userManagementFlushSelector)) {
        actions.flushDeferredUserManagementRender?.(event);
      }
      if (shouldFlushForTarget(event?.target, adminFlushSelector)) {
        actions.flushDeferredAdminConfigRender?.(event);
      }
    }

    function shouldFlushForTarget(target, selector) {
      if (!target) return true;
      return Boolean(target.closest?.(selector));
    }

    const clickActions = deps.clickActions || global.WikiAppClickActions?.create?.({ document, actions }) || [];

    document.addEventListener("click", async (event) => {
      for (const action of clickActions) {
        const target = event.target.closest(action.selector);
        if (!target || action.enabled?.(target) === false) continue;
        if (target.dataset.actionPending === "1") return;
        if (action.clearSelection) clearActiveDocumentSelection();
        markPaginationButtonPending(target, action.selector);
        const pendingFeedback = beginActionFeedback(target, action);
        try {
          await Promise.resolve(action.run(target, event));
        } catch (error) {
          logger.error("App action failed", error);
        } finally {
          endActionFeedback(pendingFeedback);
        }
        return;
      }
    });
    document.addEventListener("selectionchange", () => flushDeferredInteractionRenders());
    document.addEventListener("mouseup", (event) => {
      const target = event.target;
      global.setTimeout?.(() => flushDeferredInteractionRenders({ target }), 0);
    });
    document.addEventListener("keyup", flushDeferredInteractionRenders);
    document.addEventListener("focusout", (event) => {
      flushDeferredInteractionRenders(event);
      flushDeferredAdminRenders(event);
    });

    $("#globalSearch").addEventListener("focus", (event) => {
      event.currentTarget.readOnly = false;
    });
    $("#globalSearch").addEventListener("blur", (event) => {
      if (!event.currentTarget.value) event.currentTarget.readOnly = true;
    });
    $("#globalSearch").addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      actions.submitGlobalSearch();
    });
    $("#globalSearch").addEventListener("search", () => {
      actions.submitGlobalSearch();
    });
    document.addEventListener("input", (event) => {
      const entryQaInput = event.target.closest("[data-entry-qa-question]");
      if (entryQaInput) {
        actions.updateEntryQaDraft?.(entryQaInput.dataset.entryQaQuestion, entryQaInput.value);
        return;
      }
      const usRadarSearch = event.target.closest("[data-us-radar-search]");
      if (usRadarSearch) {
        actions.setUsCompanyRadarSearch?.(usRadarSearch.value);
        return;
      }
      const urlInput = event.target.closest("[data-source-url-input]");
      if (!urlInput) return;
      const entryId = urlInput.dataset.sourceUrlInput;
      actions.ensureTrailingUrlInput(entryId);
      actions.updateRegenerateButtonState(entryId);
    });
    document.addEventListener("change", (event) => {
      const modelSelect = event.target.closest("[data-runtime-model-role]");
      if (modelSelect) {
        const selectedProvider = modelSelect.value;
        const role = modelSelect.dataset.runtimeModelRole || "main";
        modelSelect.blur?.();
        actions.selectRuntimeModelProfile(selectedProvider, role);
        return;
      }
      const modelNameSelect = event.target.closest("[data-runtime-model-name-role]");
      if (modelNameSelect) {
        actions.updateRuntimeModelName(modelNameSelect.value, modelNameSelect.dataset.runtimeModelNameRole || "main");
        return;
      }
      const webSearchProviderSelect = event.target.closest("#runtimeWebSearchProviderInput");
      if (webSearchProviderSelect) {
        actions.updateRuntimeWebSearchProvider?.(webSearchProviderSelect.value);
        return;
      }
      const runtimeSearchField = event.target.closest("[data-runtime-search-field]");
      if (runtimeSearchField) {
        actions.updateRuntimeSearchConfigField?.(
          runtimeSearchField.dataset.runtimeSearchField,
          runtimeSearchField.value,
          runtimeSearchField.dataset.runtimeStartupSite || ""
        );
        return;
      }
      const feishuSubscriptionSelect = event.target.closest('[data-feishu-field="subscriptionMode"]');
      if (feishuSubscriptionSelect) {
        actions.updateFeishuVerificationVisibility(feishuSubscriptionSelect);
        return;
      }
      const companyStageFilter = event.target.closest("[data-company-stage-filter]");
      if (companyStageFilter) {
        actions.setCompanyStageFilter(companyStageFilter.dataset.companyStageFilter, companyStageFilter.checked);
        return;
      }
      const companyCategoryFilter = event.target.closest("[data-company-category-filter]");
      if (companyCategoryFilter) {
        actions.setCompanyCategoryFilter(companyCategoryFilter.dataset.companyCategoryFilter, companyCategoryFilter.checked);
        return;
      }
      const fileInput = event.target.closest("[data-source-file-input]");
      if (!fileInput) return;
      const entryId = fileInput.dataset.sourceFileInput;
      actions.ensureTrailingFileInput(entryId);
      actions.updateRegenerateButtonState(entryId);
    });
    $("#uploaderInput").addEventListener("blur", () => actions.rememberUploader($("#uploaderInput").value));
    $("#uploaderInput").addEventListener("change", () => actions.rememberUploader($("#uploaderInput").value));
    $("#companyIngestForm")?.addEventListener("submit", actions.processIngestion);
    $("#personIngestForm")?.addEventListener("submit", actions.processIngestion);
    $("#researchReportIngestForm")?.addEventListener("submit", actions.processIngestion);
    $("#paperAnalysisIngestForm")?.addEventListener("submit", actions.processPaperAnalysis);
    $("#prospectusAnalysisIngestForm")?.addEventListener("submit", actions.processProspectusAnalysis);
    ingestEventsController?.bindUploadDropEvents?.(document);
    ingestEventsController?.bindIngestTextareaLimits?.(document);
    qaEventsController?.bindQaEvents?.(actions);
    document.addEventListener("submit", (event) => {
      const authForm = event.target.closest("#authLoginForm");
      if (authForm) {
        actions.loginSiteAdmin(event);
      }
    });
    $("#companyResearchForm")?.addEventListener("submit", actions.researchCompany);
    $("#batchIngestForm")?.addEventListener("submit", actions.processBatchIngestion);
    $("#entryForm").addEventListener("submit", actions.createManualEntry);
    $("#newEntryBtn").addEventListener("click", () => $("#entryDialog").showModal());
    $("#cancelEntryBtn").addEventListener("click", () => $("#entryDialog").close());
    $("#closeArchiveDialogBtn")?.addEventListener("click", () => $("#archiveDialog")?.close());
    $("#archiveDialog")?.addEventListener("click", (event) => {
      if (event.target === event.currentTarget) event.currentTarget.close();
    });
    $("#seedBtn").addEventListener("click", actions.resetSeedState);
  }

  function clearActiveDocumentSelection() {
    const selection = global.getSelection?.();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    selection.removeAllRanges?.();
  }

  function markPaginationButtonPending(target, selector) {
    if (selector !== "[data-company-page]" && selector !== "[data-directory-page]") return;
    target.classList.add("pending");
    target.setAttribute("aria-busy", "true");
  }

  function beginActionFeedback(target, action = {}) {
    const pendingLabel = String(action.pendingLabel || "").trim();
    if (!pendingLabel || !target) return null;
    const canDisable = typeof target.disabled === "boolean";
    const previous = {
      target,
      html: target.innerHTML,
      disabled: canDisable ? target.disabled : null,
      ariaBusy: target.getAttribute("aria-busy"),
      pending: target.dataset.actionPending
    };
    target.dataset.actionPending = "1";
    target.classList.add("action-pending");
    target.setAttribute("aria-busy", "true");
    if (canDisable) target.disabled = true;
    target.textContent = pendingLabel;
    return previous;
  }

  function endActionFeedback(feedback) {
    if (!feedback?.target) return;
    const { target } = feedback;
    target.classList.remove("action-pending");
    if (feedback.pending) target.dataset.actionPending = feedback.pending;
    else delete target.dataset.actionPending;
    if (feedback.ariaBusy === null) target.removeAttribute("aria-busy");
    else target.setAttribute("aria-busy", feedback.ariaBusy);
    if (feedback.disabled !== null) target.disabled = feedback.disabled;
    if (target.isConnected) target.innerHTML = feedback.html;
  }

  global.WikiAppEvents = { bind: bindAppEvents };
})(window);
