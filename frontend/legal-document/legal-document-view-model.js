(function initWikiLegalDocumentViewModel(global) {
  function create() {
    let state = {
      loading: false,
      message: "",
      collections: [],
      selectedCollectionId: "",
      files: [],
      sessions: [],
      selectedSessionId: "",
      messages: [],
      answerMode: "file",
      asking: false,
      readerFile: null,
      readerText: "",
      activeCitation: null
    };

    function getState() {
      return state;
    }

    function patch(patchState = {}) {
      state = { ...state, ...patchState };
      return state;
    }

    function setCollections(collections = []) {
      const nextCollections = Array.isArray(collections) ? collections : [];
      const selectedCollectionId = state.selectedCollectionId || nextCollections[0]?.id || "";
      return patch({ collections: nextCollections, selectedCollectionId });
    }

    function selectCollection(collectionId = "") {
      return patch({ selectedCollectionId: String(collectionId || ""), files: [], sessions: [], selectedSessionId: "", messages: [] });
    }

    function setCollectionDetail({ collection = null, files = [] } = {}) {
      const collections = collection
        ? state.collections.map((item) => item.id === collection.id ? { ...item, ...collection } : item)
        : state.collections;
      return patch({
        selectedCollectionId: collection?.id || state.selectedCollectionId,
        collections,
        files: Array.isArray(files) ? files : []
      });
    }

    function updateCollection(collection = null) {
      if (!collection?.id) return state;
      return patch({
        collections: state.collections.map((item) => item.id === collection.id ? { ...item, ...collection } : item)
      });
    }

    function setSessions(sessions = []) {
      const nextSessions = Array.isArray(sessions) ? sessions : [];
      const selectedStillExists = nextSessions.some((session) => session.id === state.selectedSessionId);
      return patch({
        sessions: nextSessions,
        selectedSessionId: selectedStillExists ? state.selectedSessionId : (nextSessions[0]?.id || "")
      });
    }

    function setSession(session = null) {
      if (!session) return patch({ selectedSessionId: "", messages: [] });
      return patch({
        selectedSessionId: session.id || "",
        messages: Array.isArray(session.messages) ? session.messages : []
      });
    }

    function appendMessages(...items) {
      return patch({ messages: [...state.messages, ...items.filter(Boolean)] });
    }

    function setReader(payload = {}) {
      return patch({
        readerFile: payload.file || null,
        readerText: payload.text || "",
        activeCitation: payload.citation || null
      });
    }

    return {
      getState,
      patch,
      setCollections,
      selectCollection,
      setCollectionDetail,
      updateCollection,
      setSessions,
      setSession,
      appendMessages,
      setReader
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLegalDocumentViewModel = api;
})(typeof window !== "undefined" ? window : globalThis);
