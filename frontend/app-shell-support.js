(function initWikiAppShellSupport(global) {
  function createDelegates({ appViewModel, canAccessView, getCurrentView, setCurrentView, renderSchedulerController }) {
    return {
      normalizeRouteView: (view) => appViewModel.normalizeRouteView(view),
      enforceCurrentViewPermissions: () => { if (!canAccessView(getCurrentView())) setCurrentView("user"); },
      shouldDeferAppRender: () => renderSchedulerController.shouldDeferAppRender(),
      hasActiveDocumentSelection: () => renderSchedulerController.hasActiveDocumentSelection(),
      flushDeferredAppRender: () => renderSchedulerController.flushDeferredAppRender()
    };
  }
  const defaultShouldHydrateAuxiliaryForView = (view) => ["admin", "user", "feishu", "radar", "status"].includes(String(view || ""));
  function hasLoadedDetailContent(entry = {}) {
    if (!entry || entry.__compact) return false;
    if (String(entry.companyIntro || entry.personProfile?.profileText || entry.summary || "").trim()) return true;
    return Object.values(entry.sections || {}).some((value) => String(value || "").trim());
  }
  function isNextEntryNewer(nextEntry = {}, currentEntry = {}) {
    const nextUpdatedAt = Date.parse(nextEntry.updatedAt || "");
    const currentUpdatedAt = Date.parse(currentEntry.updatedAt || "");
    return Number.isFinite(nextUpdatedAt) && Number.isFinite(currentUpdatedAt) && nextUpdatedAt > currentUpdatedAt;
  }
  function shouldPreserveDetailedEntry(nextEntry = {}, currentEntry = {}) {
    if (!nextEntry?.id || !currentEntry?.id || !nextEntry.__compact || currentEntry.__compact) return false;
    return !isNextEntryNewer(nextEntry, currentEntry) && hasLoadedDetailContent(currentEntry);
  }
  function preserveSourcesForEntries(nextSources = [], currentSources = [], preservedEntries = []) {
    const sourceIds = new Set(preservedEntries.flatMap((entry) => Array.isArray(entry?.sourceIds) ? entry.sourceIds : []).filter(Boolean));
    if (!sourceIds.size) return nextSources;
    const merged = new Map((Array.isArray(nextSources) ? nextSources : []).map((source) => [source?.id, source]).filter(([id]) => id));
    for (const source of Array.isArray(currentSources) ? currentSources : []) {
      if (source?.id && sourceIds.has(source.id) && !merged.has(source.id)) merged.set(source.id, source);
    }
    return Array.from(merged.values());
  }
  function preserveLoadedEntryDetails(nextState = {}, currentState = {}) {
    if (!nextState || typeof nextState !== "object") return nextState || {};
    const nextEntries = Array.isArray(nextState.entries) ? nextState.entries : [];
    const currentEntries = Array.isArray(currentState?.entries) ? currentState.entries : [];
    if (!nextEntries.length || !currentEntries.length) return nextState;
    const currentById = new Map(currentEntries.map((entry) => [entry?.id, entry]).filter(([id]) => id));
    const preservedIds = new Set();
    const entries = nextEntries.map((entry) => {
      const current = currentById.get(entry?.id);
      if (!shouldPreserveDetailedEntry(entry, current)) return entry;
      preservedIds.add(entry.id);
      return current;
    });
    if (!preservedIds.size) return nextState;
    return {
      ...nextState, entries,
      sources: preserveSourcesForEntries(nextState.sources, currentState.sources, entries.filter((entry) => preservedIds.has(entry?.id)))
    };
  }
  function createWorkspaceLoader({
    query, stateClient, getState, getAuthState, getCurrentView, onReady,
    readerBusy = () => false, schedule = (run, delay) => global.setTimeout(run, delay)
  }) {
    let active = null;

    function notice(text = "", retry = null) {
      const editor = query("#companyTaxonomyConfig");
      if (editor && !text) editor.hidden = false;
      const status = query("#workspaceLoadStatus");
      if (!status) return;
      status.hidden = !text;
      status.querySelector("span").textContent = text;
      const button = status.querySelector("button");
      button.hidden = !retry;
      button.onclick = retry;
    }

    function reset() {
      if (!active) return;
      active.controller.abort();
      active = null;
      notice();
    }

    function isCurrent(job) {
      const auth = getAuthState();
      return active === job && auth.authenticated && auth.user === job.user && getState()?.__workspacePending;
    }

    function start() {
      reset();
      const baseline = { ...getState() };
      if (!baseline.__workspacePending) return;
      const job = { baseline, user: getAuthState().user, controller: new AbortController() };
      active = job;
      schedule(() => {
        if (job.started || !isCurrent(job)) return;
        // Give a slow foreground read one bounded head start. Review can still start immediately.
        if (readerBusy()) return schedule(() => load(job), 1200);
        return load(job);
      }, 300);
    }

    async function load(job) {
      if (job.started || !isCurrent(job)) return;
      job.started = true;
      let workspace;
      try {
        workspace = await stateClient.hydrateWorkspace(job.controller.signal);
      } catch (error) {
        if (!isCurrent(job)) return;
        notice(`工作区数据加载失败，${error.message || "请稍后重试"}`, () => {
          if (!isCurrent(job)) return;
          job.started = false;
          notice("正在重新加载工作区…");
          return load(job);
        });
        return;
      }
      if (!isCurrent(job)) return;
      active = null;
      notice();
      const current = getState();
      const next = { ...current };
      delete next.__workspacePending;
      // Late metadata must not replace a loaded article, its sources, or edits made since login.
      for (const key of ["schemaVersion", "counts", "drafts", "companyTaxonomy", "financingRadar",
        "personDuplicateReviewQueue", "personDuplicateReviewSummary"]) {
        if (current[key] === job.baseline[key] && key in workspace) next[key] = workspace[key];
      }
      onReady(next);
    }

    function waitForWorkspace() {
      const view = getCurrentView();
      if (!active || !["review", "admin"].includes(view)) return false;
      if (!getState()?.__workspacePending) {
        reset();
        return false;
      }
      const status = query("#workspaceLoadStatus");
      if (status?.hidden) notice("正在加载工作区…");
      if (view === "admin") {
        const editor = query("#companyTaxonomyConfig");
        if (editor) editor.hidden = true;
      } else {
        for (const selector of ["#watchFeedPanel", "#reviewInboxPanel"]) {
          const panel = query(selector);
          if (panel) panel.hidden = true;
        }
        query("#draftDetail")?.replaceChildren?.();
      }
      load(active);
      return true;
    }

    return { start, reset, waitForWorkspace };
  }

  const api = { createWorkspaceLoader, createDelegates, defaultShouldHydrateAuxiliaryForView, preserveLoadedEntryDetails };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppShellSupport = api;
})(typeof window !== "undefined" ? window : globalThis);
