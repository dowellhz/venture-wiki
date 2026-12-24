(function initWikiAppStateSyncController(global) {
  function create(deps = {}) {
    const {
      stateClient,
      getState = () => ({}),
      appViewModel
    } = deps;

    function saveState() {
      stateClient.saveState(getState());
    }

    async function hydrateAuditEvents(limit = 20) {
      appViewModel.setAuditEvents(await stateClient.hydrateAuditEvents(limit));
    }

    return {
      saveState,
      hydrateAuditEvents
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppStateSyncController = api;
})(typeof window !== "undefined" ? window : globalThis);
