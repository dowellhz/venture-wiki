(function initWikiAppStartupController(global) {
  function create(deps = {}) {
    const {
      windowRef = global,
      documentRef = global.document,
      apiBase = "",
      appVersion = "v0.8-js",
      handlePopState = () => {},
      hydrateUploaderInput = () => {},
      syncIngestForms = () => {},
      applyRouteFromUrl = () => {},
      switchView = () => {},
      getCurrentView = () => "",
      renderAuthScreen = () => {},
      hydrateAuthState = () => {},
      render = () => {},
      hydrateServerState = async () => {},
      hydrateLastBatchIngestStatus = async () => {},
      query = (selector) => documentRef?.querySelector?.(selector)
    } = deps;

    function start() {
      windowRef?.addEventListener?.("popstate", handlePopState);
      hydrateUploaderInput();
      syncIngestForms();
      applyRouteFromUrl({ replace: true });
      switchView(getCurrentView(), { replace: true });
      renderAppVersion();
      if (apiBase) {
        renderAuthScreen();
        const authHydration = hydrateAuthState();
        return { authHydration, serverHydration: null };
      }

      unlockLocalApp();
      render();
      const serverHydration = Promise.resolve(hydrateServerState())
        .then(() => hydrateLastBatchIngestStatus())
        .catch(() => {});
      return { authHydration: null, serverHydration };
    }

    function renderAppVersion() {
      const version = query("#appVersion");
      if (version) version.textContent = apiBase ? `${appVersion} http` : `${appVersion} local`;
    }

    function unlockLocalApp() {
      documentRef?.body?.classList?.remove?.("auth-locked");
      query("#authOverlay")?.remove?.();
    }

    return { start };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppStartupController = api;
})(typeof window !== "undefined" ? window : globalThis);
