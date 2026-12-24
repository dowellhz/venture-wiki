(function initWikiQaViewModel(global) {
  function create() {
    let qaResult = null;
    let qaMessages = [];
    let entryQaState = emptyEntryQaState();
    const entryQaHistories = new Map();

    function getQaResult() {
      return qaResult;
    }

    function setQaResult(nextResult) {
      qaResult = nextResult || null;
      return qaResult;
    }

    function getQaMessages() {
      return qaMessages;
    }

    function setQaMessages(nextMessages) {
      qaMessages = Array.isArray(nextMessages) ? nextMessages : [];
      return qaMessages;
    }

    function getRenderState() {
      return {
        qaResult,
        qaMessages
      };
    }

    function emptyEntryQaState(entryId = "") {
      return { entryId, open: false, pending: false, draftQuestion: "", lastQuestion: "", result: null };
    }

    function getEntryQaState() {
      return entryQaState;
    }

    function setEntryQaState(nextState) {
      entryQaState = {
        ...emptyEntryQaState(),
        ...(nextState && typeof nextState === "object" ? nextState : {})
      };
      return entryQaState;
    }

    function ensureEntryQaState(entryId) {
      const id = String(entryId || "").trim();
      if (entryQaState.entryId !== id) setEntryQaState(emptyEntryQaState(id));
      return entryQaState;
    }

    function getEntryQaHistory(entryId) {
      return entryQaHistories.get(String(entryId || "").trim()) || [];
    }

    function setEntryQaHistory(entryId, history = []) {
      const id = String(entryId || "").trim();
      if (!id) return [];
      const items = (Array.isArray(history) ? history : []).slice(-12);
      if (items.length) entryQaHistories.set(id, items);
      else entryQaHistories.delete(id);
      return getEntryQaHistory(id);
    }

    return {
      getQaResult,
      setQaResult,
      getQaMessages,
      setQaMessages,
      getRenderState,
      emptyEntryQaState,
      getEntryQaState,
      setEntryQaState,
      ensureEntryQaState,
      getEntryQaHistory,
      setEntryQaHistory
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof global !== "undefined") global.WikiQaViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
