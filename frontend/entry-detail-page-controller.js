(function initWikiEntryDetailPageController(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      documentRef = global.document,
      windowRef = global,
      apiBase = "",
      entryDetailViewModel,
      entryDetailController,
      getSelectedEntryId = () => "",
      getCurrentView = () => "",
      getWikiDirectoryType = () => "",
      hasSubmittedSearch = () => false,
      renderGlobalSearchMain = () => "",
      renderTypeDirectory = () => "",
      renderWikiHomeDirectory = () => "",
      renderDirectoryPageRoute = null,
      renderCompanyDirectoryPageRoute = null,
      renderBreadcrumb = () => "",
      renderMissingEntryDetail = () => "",
      hydrateEntryDetail = () => {},
      restoreCachedEntryDetail = () => {},
      ensureEntryDetailHydrated = () => "idle",
      isReadOnlyResearchReport = () => false,
      renderEntryReferences = () => {},
      scheduleDeferredRender = null,
      mountInlineEntryEditor = () => {},
      captureEntryQaFocus = () => null,
      captureEntryQaScroll = () => null,
      restoreEntryQaScroll = () => {},
      restoreEntryQaFocus = () => {},
      afterDirectoryRender = () => {},
      escapeHtml = (value) => String(value || ""),
      entryDetailPageView = global.WikiEntryDetailPageView?.create?.({
        query: $,
        documentRef,
        escapeHtml,
        renderBreadcrumb,
        getWikiDirectoryType
      })
    } = deps;

    function renderEntryDetail(options = {}) {
      if (options.deferForInteraction && shouldDeferEntryDetailRender()) {
        entryDetailViewModel.setDeferredRender(true);
        return;
      }
      setArticlePanelMode("");
      const selectedEntryId = getSelectedEntryId();
      if (hasSubmittedSearch()) {
        entryDetailPageView?.renderMain?.(renderGlobalSearchMain());
        entryDetailPageView?.clearTrace?.();
        return;
      }
      restoreCachedEntryDetail(selectedEntryId);
      const detailState = entryDetailViewModel.getEntryDetailState();
      if (!detailState.entry) {
        if (selectedEntryId && apiBase) {
          hydrateEntryDetail(selectedEntryId);
          entryDetailPageView?.renderMain?.(renderEntryDetailLoading({
            id: selectedEntryId,
            title: options.loadingEntryTitle || "",
            type: getWikiDirectoryType() || "公司"
          }));
          entryDetailPageView?.clearTrace?.();
          return;
        }
        if (selectedEntryId) {
          entryDetailPageView?.renderMain?.(renderMissingEntryDetail(selectedEntryId));
          entryDetailPageView?.clearTrace?.();
          return;
        }
        const wikiDirectoryType = getWikiDirectoryType();
        const remoteDirectoryRenderer = typeof renderDirectoryPageRoute === "function"
          ? renderDirectoryPageRoute
          : (wikiDirectoryType === "公司" ? renderCompanyDirectoryPageRoute : null);
        if (apiBase && wikiDirectoryType && typeof remoteDirectoryRenderer === "function") {
          const result = remoteDirectoryRenderer();
          if (result?.catch) result.catch(() => {
            entryDetailPageView?.renderMain?.(renderTypeDirectory(wikiDirectoryType));
            entryDetailPageView?.clearTrace?.();
            afterDirectoryRender({ wikiDirectoryType });
          });
          return;
        }
        entryDetailPageView?.renderMain?.(wikiDirectoryType ? renderTypeDirectory(wikiDirectoryType) : renderWikiHomeDirectory());
        entryDetailPageView?.clearTrace?.();
        afterDirectoryRender({ wikiDirectoryType });
        return;
      }
      const { entry, sectionEntries } = detailState;
      const entryQaFocus = captureEntryQaFocus(entry.id);
      const entryQaScroll = captureEntryQaScroll(entry.id);
      const hydrationStatus = ensureEntryDetailHydrated(entry);
      if (entry.__compact && hydrationStatus !== "loaded") {
        entryDetailPageView?.renderMain?.(renderEntryDetailLoading(entry));
        entryDetailPageView?.clearTrace?.();
        return;
      }
      setArticlePanelMode(isReadOnlyResearchReport(entry) ? "research-reader" : "");

      const deferHeavySections = options.deferHeavySections !== false && entry.type === "公司";
      entryDetailPageView?.renderMain?.(entryDetailController.renderEntryArticle(entry, sectionEntries, { deferHeavySections }));
      mountInlineEntryEditor();

      if (isReadOnlyResearchReport(entry)) entryDetailPageView?.clearTrace?.();
      else if (deferHeavySections) {
        entryDetailPageView?.renderReferencesPending?.();
        scheduleDeferred(() => {
          if (getCurrentView() === "wiki" && getSelectedEntryId() === entry.id) renderEntryReferences(entry);
        });
      } else renderEntryReferences(entry);
      if (deferHeavySections) entryDetailController.hydrateDeferredEntrySections?.(entry);
      restoreEntryQaScroll(entryQaScroll, { scrollToBottom: options.scrollEntryQaToBottom });
      restoreEntryQaFocus(entryQaFocus);
    }

    function scheduleDeferred(callback) {
      if (typeof callback !== "function") return;
      if (windowRef.requestIdleCallback) {
        windowRef.requestIdleCallback(callback, { timeout: 300 });
        return;
      }
      if (typeof scheduleDeferredRender === "function") {
        scheduleDeferredRender(callback);
        return;
      }
      if (windowRef.requestAnimationFrame) windowRef.requestAnimationFrame(() => windowRef.setTimeout(callback, 0));
      else windowRef.setTimeout?.(callback, 0);
    }

    function setArticlePanelMode(mode = "") {
      entryDetailPageView?.setArticlePanelMode?.(mode);
    }

    function openEntrySourceReference(anchorId) {
      const id = String(anchorId || "").trim();
      if (!id) return false;
      let sourceRow = documentRef.getElementById(id);
      if (!sourceRow) {
        const { entry } = entryDetailViewModel.getEntryDetailState();
        if (!entry) return false;
        entryDetailViewModel.setEntrySourceTypeFilter?.("all");
        renderEntryReferences(entry);
        sourceRow = documentRef.getElementById(id);
      }
      if (!sourceRow) return false;
      sourceRow.classList.add("source-row-highlight");
      sourceRow.setAttribute("tabindex", "-1");
      sourceRow.scrollIntoView?.({ behavior: "smooth", block: "center" });
      sourceRow.focus?.({ preventScroll: true });
      windowRef.setTimeout?.(() => sourceRow.classList.remove("source-row-highlight"), 1800);
      return true;
    }

    function renderEntryDetailLoading(entry) {
      return entryDetailPageView?.renderLoading?.(entry) || "";
    }

    function renderEntryDetailFromLiveUpdate() {
      entryDetailViewModel.setDeferredRender(false);
      renderEntryDetail({ deferForInteraction: true });
    }

    function flushDeferredEntryDetailRender() {
      if (!entryDetailViewModel.getDeferredRender()) return;
      if (hasActiveEntryDetailInteraction()) return;
      entryDetailViewModel.setDeferredRender(false);
      if (getCurrentView() === "wiki" && getSelectedEntryId()) renderEntryDetail();
    }

    function hasActiveEntryDetailInteraction() {
      return hasActiveEntryDetailSelection() || hasFocusedEntryDetailEditor();
    }

    function shouldDeferEntryDetailRender() {
      if (getCurrentView() !== "wiki" || !getSelectedEntryId()) return false;
      if (!hasActiveEntryDetailInteraction()) return false;
      return Boolean($("#entryDetail")?.hasChildNodes());
    }

    function hasActiveEntryDetailSelection() {
      const selection = windowRef.getSelection?.();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
      const detail = $("#entryDetail");
      if (!detail) return false;
      return detail.contains(selection.anchorNode) || detail.contains(selection.focusNode);
    }

    function hasFocusedEntryDetailEditor() {
      const active = documentRef.activeElement;
      const detail = $("#entryDetail");
      if (!active || !detail || !detail.contains(active)) return false;
      return Boolean(active.closest?.("input, textarea, select, [contenteditable='true'], [contenteditable='']"));
    }

    return {
      renderEntryDetail,
      setArticlePanelMode,
      renderEntryDetailLoading,
      openEntrySourceReference,
      renderEntryDetailFromLiveUpdate,
      flushDeferredEntryDetailRender,
      hasActiveEntryDetailInteraction,
      shouldDeferEntryDetailRender,
      hasActiveEntryDetailSelection,
      hasFocusedEntryDetailEditor
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailPageController = api;
})(typeof window !== "undefined" ? window : globalThis);
