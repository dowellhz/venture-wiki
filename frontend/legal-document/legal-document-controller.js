(function initWikiLegalDocumentController(global) {
  const support = global.WikiLegalDocumentControllerSupport || (
    typeof require !== "undefined" ? require("./legal-document-controller-support.js") : {}
  );
  const {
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
  } = support;

  function create({ client, viewModel, view, getCurrentView = () => "" } = {}) {
    let hydrated = false;
    const showError = createLegalErrorRenderer(viewModel, view);
    const addFile = createLegalFileAdder({ client, viewModel, view, loadCollection });
    const updateCollectionVisibility = createLegalVisibilityUpdater({ client, viewModel, view });
    const handleChange = createLegalVisibilityChangeHandler({ updateVisibility: updateCollectionVisibility, showError });
    const bind = createLegalEventBinder({ handleSubmit, handleClick, handleKeydown, handleChange });
    async function render() {
      if (getCurrentView() !== "legal") return;
      if (!hydrated) await hydrate();
      view.render(viewModel.getState());
      scrollMessagesToBottom();
    }

    async function hydrate() {
      viewModel.patch({ loading: true, message: "" });
      try {
        const payload = await client.listCollections();
        viewModel.setCollections(payload.collections || []);
        const selectedId = viewModel.getState().selectedCollectionId;
        if (selectedId) await loadCollection(selectedId, { silent: true });
        hydrated = true;
      } catch (error) {
        viewModel.patch({ message: error.message || "法律资料库加载失败" });
      } finally {
        viewModel.patch({ loading: false });
      }
    }

    async function loadCollection(collectionId, options = {}) {
      viewModel.selectCollection(collectionId);
      try {
        const payload = await client.getCollection(collectionId);
        viewModel.setCollectionDetail(payload);
        await loadSessions(collectionId, { silent: true });
        if (!options.silent) {
          view.render(viewModel.getState());
          scrollMessagesToBottom();
        }
      } catch (error) {
        viewModel.patch({ message: error.message || "资料库加载失败" });
        if (!options.silent) view.render(viewModel.getState());
      }
    }

    async function loadSessions(collectionId, options = {}) {
      if (!collectionId || !client.listSessions) return;
      const payload = await client.listSessions(collectionId);
      viewModel.setSessions(payload.sessions || []);
      const sessionId = viewModel.getState().selectedSessionId;
      if (sessionId) await loadSession(sessionId, { silent: true });
      if (!options.silent) {
        view.render(viewModel.getState());
        scrollMessagesToBottom();
      }
    }

    async function loadSession(sessionId, options = {}) {
      if (!sessionId || !client.getSession) return;
      const payload = await client.getSession(sessionId);
      viewModel.setSession(payload.session || null);
      if (!options.silent) {
        view.render(viewModel.getState());
        scrollMessagesToBottom();
      }
    }

    async function createCollection(name) {
      const payload = await client.createCollection({ name });
      const state = viewModel.getState();
      viewModel.setCollections([payload.collection, ...state.collections]);
      await loadCollection(payload.collection.id, { silent: true });
      view.render(viewModel.getState());
    }

    async function uploadFiles(files = [], options = {}) {
      for (const file of Array.from(files || [])) {
        const dataBase64 = await readFileAsBase64(file);
        await addFile({
          name: file.name,
          filename: file.name,
          contentType: file.type || inferContentType(file.name),
          jurisdiction: normalizeJurisdiction(options.jurisdiction),
          size: file.size || 0,
          dataBase64
        });
      }
    }

    async function deleteFile(fileId) {
      const state = viewModel.getState();
      if (!fileId || !state.selectedCollectionId) return;
      const ok = typeof global.confirm === "function" ? global.confirm("确定删除这个法律文件及其索引吗？") : true;
      if (!ok) return;
      await client.deleteFile?.(fileId);
      if (state.readerFile?.id === fileId) viewModel.setReader({});
      await loadCollection(state.selectedCollectionId, { silent: true });
      view.render(viewModel.getState());
    }

    async function clearSessionMessages() {
      const state = viewModel.getState();
      if (!state.selectedSessionId || state.asking) return;
      const payload = await client.clearSessionMessages?.(state.selectedSessionId);
      if (payload?.session) viewModel.setSession(payload.session); else viewModel.patch({ messages: [] });
      if (state.selectedCollectionId) await loadSessions(state.selectedCollectionId, { silent: true });
      if (payload?.session) viewModel.setSession(payload.session);
      view.render(viewModel.getState());
      restoreQaScrollTop(0);
    }

    async function ask(question, options = {}) {
      const { selectedCollectionId: collectionId, selectedSessionId: sessionId } = viewModel.getState();
      if (!collectionId) return;
      if (viewModel.getState().asking) return;
      const answerMode = normalizeAnswerMode(options.answerMode || viewModel.getState().answerMode);
      const pageScroll = readPageScrollPosition();
      viewModel.appendMessages({ role: "user", content: question });
      viewModel.patch({ asking: true, message: "", answerMode });
      view.render(viewModel.getState());
      scrollLatestQuestionToTop();
      restorePageScrollPosition(pageScroll);
      try {
        const payload = sessionId && client.askSession
          ? await client.askSession(sessionId, { question, answerMode })
          : await client.ask(collectionId, { question, answerMode });
        if (payload.session?.id && client.getSession) {
          await loadSessions(collectionId, { silent: true });
          await loadSession(payload.session.id, { silent: true });
        } else {
          viewModel.appendMessages({
            role: "assistant",
            answer: payload.answer,
            citations: payload.citations || [],
            retrievalTrace: payload.retrievalTrace || null
          });
        }
        if (payload.citations?.[0]) await openCitation(payload.citations[0], { silent: true });
      } catch (error) {
        viewModel.patch({ message: error.message || String(error || "法律问答失败") });
        throw error;
      } finally {
        viewModel.patch({ asking: false });
        view.render(viewModel.getState());
        scrollLatestQuestionToTop();
        restorePageScrollPosition(pageScroll);
      }
    }

    async function openFile(fileId, citation = null, options = {}) {
      if (!fileId) return;
      const qaScrollTop = options.preserveQaScroll ? readQaScrollTop() : null;
      const payload = client.getFileDisplay ? await client.getFileDisplay(fileId) : await client.getFileContent(fileId);
      viewModel.setReader({ file: payload.file, text: payload.display?.text || payload.text || "", citation });
      if (!options.silent) view.render(viewModel.getState());
      if (options.preserveQaScroll) restoreQaScrollTop(qaScrollTop);
      if (options.focusReader) scrollReaderPanelIntoView();
      scrollCitationIntoView(citation || {});
    }

    async function openCitation(citation = {}, options = {}) {
      await openFile(citation.fileId, citation, options);
    }

    function handleSubmit(event) {
      const createForm = event.target.closest?.("[data-legal-create-collection]");
      if (createForm) {
        event.preventDefault();
        const input = createForm.querySelector('input[name="name"]');
        const name = String(input?.value || "").trim();
        if (name) createCollection(name).catch((error) => showError(error));
        createForm.reset();
        return;
      }
      const fileForm = event.target.closest?.("[data-legal-add-file]");
      if (fileForm) {
        event.preventDefault();
        const input = fileForm.querySelector('input[name="files"]');
        const state = viewModel.getState();
        const jurisdiction = inferCollectionJurisdiction(state.collections, state.selectedCollectionId);
        if (input?.files?.length) uploadFiles(input.files, { jurisdiction }).catch((error) => showError(error));
        fileForm.reset();
        return;
      }
      const questionForm = event.target.closest?.("[data-legal-ask]");
      if (questionForm) {
        event.preventDefault();
        const textarea = questionForm.querySelector('textarea[name="question"]');
        const answerMode = questionForm.querySelector('select[name="answerMode"]')?.value || "file";
        const question = String(textarea?.value || "").trim();
        if (question) ask(question, { answerMode }).catch((error) => showError(error));
        questionForm.reset();
      }
    }

    function handleKeydown(event) {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      const textarea = event.target?.closest?.('textarea[name="question"]');
      const questionForm = textarea?.closest?.("[data-legal-ask]");
      if (!textarea || !questionForm) return;
      event.preventDefault();
      if (questionForm.requestSubmit) {
        questionForm.requestSubmit();
        return;
      }
      const question = String(textarea.value || "").trim();
      const answerMode = questionForm.querySelector?.('select[name="answerMode"]')?.value || "file";
      if (question) ask(question, { answerMode }).catch((error) => showError(error));
      questionForm.reset();
    }

    function handleClick(event) {
      const exportButton = event.target.closest?.("[data-legal-export-pdf]");
      if (exportButton) return navigateLegalMessagePdf(client, exportButton.dataset.legalExportPdf || "");
      const clearSessionButton = event.target.closest?.("[data-legal-clear-session]");
      if (clearSessionButton) {
        clearSessionMessages().catch((error) => showError(error));
        return;
      }
      const collectionButton = event.target.closest?.("[data-legal-collection]");
      if (collectionButton) {
        loadCollection(collectionButton.dataset.legalCollection || "").catch((error) => showError(error));
        return;
      }
      const deleteButton = event.target.closest?.("[data-legal-delete-file]");
      if (deleteButton) {
        deleteFile(deleteButton.dataset.legalDeleteFile || "").catch((error) => showError(error));
        return;
      }
      const fileItem = event.target.closest?.("[data-legal-file]");
      if (fileItem) {
        openFile(fileItem.dataset.legalFile || "", null, { focusReader: true }).catch((error) => showError(error));
        return;
      }
      const citation = event.target.closest?.("[data-legal-citation-file]");
      if (citation) {
        const raw = decodeURIComponent(citation.dataset.legalCitation || "");
        openCitation(JSON.parse(raw || "{}"), { preserveQaScroll: true }).catch((error) => showError(error));
        return;
      }
    }

    function resetHydration() { hydrated = false; }

    return {
      render, hydrate, bind, resetHydration, loadCollection, loadSessions, loadSession,
      createCollection, updateCollectionVisibility, addFile, ask, openFile, openCitation, uploadFiles, deleteFile, clearSessionMessages,
      exportMessagePdf: (messageId = "") => navigateLegalMessagePdf(client, messageId)
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLegalDocumentController = api;
})(typeof window !== "undefined" ? window : globalThis);
