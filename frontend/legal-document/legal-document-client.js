(function initWikiLegalDocumentClient(global) {
  function create({ apiClient } = {}) {
    function listCollections() {
      return apiClient.requestJson("/api/legal/collections");
    }

    function createCollection(payload = {}) {
      return apiClient.postJson("/api/legal/collections", payload);
    }

    function getCollection(collectionId) {
      return apiClient.requestJson(`/api/legal/collections/${encodeURIComponent(collectionId)}`);
    }

    function updateCollectionVisibility(collectionId, visibility) {
      return apiClient.requestJson(`/api/legal/collections/${encodeURIComponent(collectionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visibility })
      });
    }

    function addFile(collectionId, payload = {}) {
      return apiClient.postJson(`/api/legal/collections/${encodeURIComponent(collectionId)}/files`, payload);
    }

    function getFileContent(fileId) {
      return apiClient.requestJson(`/api/legal/files/${encodeURIComponent(fileId)}/content`);
    }

    function getFileDisplay(fileId) {
      return apiClient.requestJson(`/api/legal/files/${encodeURIComponent(fileId)}/display`);
    }

    function deleteFile(fileId) {
      return apiClient.requestJson(`/api/legal/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
    }

    function ask(collectionId, payload = {}) {
      return apiClient.postJson(`/api/legal/collections/${encodeURIComponent(collectionId)}/qa`, payload);
    }

    function listSessions(collectionId) {
      return apiClient.requestJson(`/api/legal/collections/${encodeURIComponent(collectionId)}/sessions`);
    }

    function getSession(sessionId) {
      return apiClient.requestJson(`/api/legal/qa/sessions/${encodeURIComponent(sessionId)}`);
    }

    function askSession(sessionId, payload = {}) {
      return apiClient.postJson(`/api/legal/qa/sessions/${encodeURIComponent(sessionId)}/messages`, payload);
    }

    function clearSessionMessages(sessionId) {
      return apiClient.requestJson(`/api/legal/qa/sessions/${encodeURIComponent(sessionId)}/messages`, { method: "DELETE" });
    }

    function exportMessagePdfUrl(messageId) {
      return apiClient.path(`/api/legal/qa/messages/${encodeURIComponent(messageId)}/pdf`);
    }

    return {
      listCollections,
      createCollection,
      getCollection,
      updateCollectionVisibility,
      addFile,
      getFileContent,
      getFileDisplay,
      deleteFile,
      ask,
      listSessions,
      getSession,
      askSession,
      clearSessionMessages,
      exportMessagePdfUrl
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLegalDocumentClient = api;
})(typeof window !== "undefined" ? window : globalThis);
