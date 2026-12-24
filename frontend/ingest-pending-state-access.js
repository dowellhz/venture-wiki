(function initWikiIngestPendingStateAccess(global) {
  function create({ getIngestPending, setIngestPending } = {}) {
    let pendingState = null;
    const pending = () => {
      const value = typeof getIngestPending === "function" ? getIngestPending() : pendingState;
      return value || null;
    };
    return {
      pending,
      getPending: pending,
      setPending: (nextPending) => {
        pendingState = nextPending || null;
        if (typeof setIngestPending === "function") setIngestPending(nextPending);
        return pendingState;
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestPendingStateAccess = api;
})(typeof window !== "undefined" ? window : globalThis);
