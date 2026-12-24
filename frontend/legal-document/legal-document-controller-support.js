(function initWikiLegalDocumentControllerSupport(global) {
  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error("文件读取失败"));
      reader.onload = (event) => {
        const result = String(reader.result || event?.target?.result || "");
        resolve(result.includes(",") ? result.split(",").pop() : result);
      };
      reader.readAsDataURL(file);
    });
  }

  function inferContentType(filename = "") {
    const lower = String(filename || "").toLowerCase();
    if (lower.endsWith(".pdf")) return "application/pdf";
    if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (lower.endsWith(".txt") || lower.endsWith(".md")) return "text/plain";
    return "application/octet-stream";
  }

  function normalizeJurisdiction(value = "") {
    return String(value || "").toLowerCase() === "us" ? "us" : "cn";
  }

  function normalizeAnswerMode(value = "") {
    return String(value || "").toLowerCase() === "common" ? "common" : "file";
  }

  function inferCollectionJurisdiction(collections = [], selectedCollectionId = "") {
    const selected = (collections || []).find((item) => item.id === selectedCollectionId) || {};
    const text = `${selected.name || ""} ${selected.description || ""}`.toLowerCase();
    return /美国|美國|\bus\b|u\.s\.|united states|cfr|treasury/.test(text) ? "us" : "cn";
  }

  function scrollCitationIntoView(citation = {}) {
    const line = Number(citation.lineStart || citation.locator?.lineStart || 0);
    const documentRef = getDocument();
    if (!line || !documentRef) return;
    setTimeout(() => {
      const lineElement = documentRef.getElementById?.(`legal-line-${line}`);
      const scroller = lineElement?.closest?.("pre") || lineElement?.closest?.(".legal-reader")?.querySelector?.("pre");
      if (scroller && typeof lineElement.offsetTop === "number") {
        const targetTop = lineElement.offsetTop - (scroller.clientHeight || 0) / 2 + (lineElement.clientHeight || 0) / 2;
        scroller.scrollTop = Math.max(0, targetTop);
        return;
      }
      lineElement?.scrollIntoView?.({ block: "center" });
    }, 0);
  }

  function readQaScrollTop() {
    const value = getDocument()?.querySelector?.(".legal-message-list")?.scrollTop;
    return Number.isFinite(value) ? value : 0;
  }

  function restoreQaScrollTop(value = 0) {
    const messageList = getDocument()?.querySelector?.(".legal-message-list");
    if (messageList) messageList.scrollTop = Math.max(0, Number(value) || 0);
  }

  function scrollMessagesToBottom() {
    const messageList = getDocument()?.querySelector?.(".legal-message-list");
    if (!messageList) return;
    messageList.scrollTop = Math.max(0, Number(messageList.scrollHeight) || 0);
  }

  function scrollLatestQuestionToTop() {
    const documentRef = getDocument();
    const messageList = documentRef?.querySelector?.(".legal-message-list");
    if (!messageList) return;
    const questions = Array.from(
      messageList.querySelectorAll?.(".legal-message-user") || documentRef.querySelectorAll?.(".legal-message-list .legal-message-user") || []
    );
    const latestQuestion = questions.at(-1);
    if (!latestQuestion) {
      messageList.scrollTop = Math.max(0, Number(messageList.scrollHeight) || 0);
      return;
    }
    const listTop = Number(messageList.offsetTop) || 0;
    const questionTop = Number(latestQuestion.offsetTop) || 0;
    messageList.scrollTop = Math.max(0, questionTop - listTop);
  }

  function scrollReaderPanelIntoView() {
    const readerPanel = getDocument()?.querySelector?.(".legal-reader-panel");
    readerPanel?.scrollIntoView?.({ block: "start", inline: "nearest" });
  }

  function readPageScrollPosition() {
    const documentRef = getDocument();
    const windowRef = typeof window !== "undefined" ? window : global.window;
    return {
      windowX: Number(windowRef?.scrollX || 0),
      windowY: Number(windowRef?.scrollY || 0),
      workspaceTop: Number(documentRef?.querySelector?.(".workspace")?.scrollTop || 0)
    };
  }

  function restorePageScrollPosition(position = {}) {
    const documentRef = getDocument();
    const windowRef = typeof window !== "undefined" ? window : global.window;
    const workspace = documentRef?.querySelector?.(".workspace");
    if (workspace) workspace.scrollTop = Math.max(0, Number(position.workspaceTop) || 0);
    if (windowRef?.scrollTo) {
      windowRef.scrollTo(Number(position.windowX) || 0, Number(position.windowY) || 0);
    }
  }

  function navigateLegalMessagePdf(client, messageId = "") {
    if (!messageId || !client?.exportMessagePdfUrl) return;
    const href = client.exportMessagePdfUrl(messageId);
    const locationRef = global.location || (typeof location !== "undefined" ? location : null);
    if (locationRef?.assign) locationRef.assign(href);
    else if (locationRef) locationRef.href = href;
  }

  function createLegalErrorRenderer(viewModel, view) {
    return (error) => {
      viewModel.patch({ asking: false, message: error.message || String(error || "操作失败") });
      view.render(viewModel.getState());
    };
  }

  function createLegalFileAdder({ client, viewModel, view, loadCollection }) {
    return async (input = {}) => {
      const collectionId = viewModel.getState().selectedCollectionId;
      if (!collectionId) return;
      await client.addFile(collectionId, input);
      await loadCollection(collectionId, { silent: true });
      view.render(viewModel.getState());
    };
  }

  function createLegalEventBinder({ handleSubmit, handleClick, handleKeydown, handleChange }) {
    return (documentRef = global.document) => {
      documentRef?.addEventListener?.("submit", handleSubmit);
      documentRef?.addEventListener?.("click", handleClick);
      documentRef?.addEventListener?.("keydown", handleKeydown);
      documentRef?.addEventListener?.("change", handleChange);
    };
  }

  function createLegalVisibilityUpdater({ client, viewModel, view }) {
    return async (visibility) => {
      const collectionId = viewModel.getState().selectedCollectionId;
      if (!collectionId || !client.updateCollectionVisibility) return;
      const payload = await client.updateCollectionVisibility(collectionId, visibility);
      viewModel.updateCollection(payload.collection);
      view.render(viewModel.getState());
    };
  }

  function createLegalVisibilityChangeHandler({ updateVisibility, showError }) {
    return (event) => {
      const toggle = event.target.closest?.("[data-legal-visibility]");
      if (!toggle) return;
      updateVisibility(toggle.checked ? "shared" : "private").catch((error) => showError(error));
    };
  }

  function getDocument() {
    if (typeof document !== "undefined") return document;
    return global.document || null;
  }

  const api = {
    readFileAsBase64,
    inferContentType,
    normalizeJurisdiction,
    normalizeAnswerMode,
    inferCollectionJurisdiction,
    scrollCitationIntoView,
    readQaScrollTop,
    restoreQaScrollTop,
    scrollMessagesToBottom,
    scrollLatestQuestionToTop,
    scrollReaderPanelIntoView,
    readPageScrollPosition,
    restorePageScrollPosition,
    navigateLegalMessagePdf,
    createLegalErrorRenderer,
    createLegalFileAdder,
    createLegalEventBinder,
    createLegalVisibilityUpdater,
    createLegalVisibilityChangeHandler
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLegalDocumentControllerSupport = api;
})(typeof window !== "undefined" ? window : globalThis);
