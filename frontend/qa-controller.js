(function () {
  function create(deps) {
    const {
      $,
      id,
      apiClient,
      hydrateAuditEvents,
      renderQa,
      renderAdmin,
      renderEntryDetail,
      renderEntryQaFloat = null,
      getEntryQaView = () => null,
      openSourceArchive,
      getState,
      getQaResult,
      setQaResult,
      getQaMessages,
      setQaMessages,
      getEntryQaState,
      setEntryQaState,
      getEntryQaHistory,
      setEntryQaHistory
    } = deps;

    async function askQuestion(event) {
      event.preventDefault();
      const input = $("#qaQuestion");
      const question = input.value.trim();
      if (!question) return;
      const conversationHistory = buildQaConversationHistory();
      const assistantMessageId = id("qa_assistant");
      input.value = "";
      setQaMessages([
        ...getQaMessages(),
        { id: id("qa_user"), role: "user", content: question },
        { id: assistantMessageId, role: "assistant", question, content: "正在生成回答...", pending: true, citations: [] }
      ]);
      trimQaMessages();
      setQaResult({ engine: "", question, answer: "正在生成回答...", citations: [] });
      renderQa();
      const progressTimers = startQaProgressMessages(assistantMessageId, [
        { delay: 1200, text: "正在检索知识库..." },
        { delay: 3500, text: "正在组织答案并核对引用..." }
      ]);
      try {
        const result = await apiClient.postJson("/api/ask", { question, conversationHistory });
        clearProgressTimers(progressTimers);
        if (result?.ok === false) throw new Error(result.error || "问答失败");
        setQaResult({ ...result, question });
        replaceQaMessage(assistantMessageId, {
          id: assistantMessageId,
          role: "assistant",
          question,
          content: getQaResult().answer || "",
          pending: false,
          ...getQaResult()
        });
        await hydrateAuditEvents();
      } catch (error) {
        clearProgressTimers(progressTimers);
        input.value = question;
        input.focus();
        input.select?.();
        setQaResult({ engine: "local", question, answer: `问答失败：${error.message}`, citations: [] });
        replaceQaMessage(assistantMessageId, {
          id: assistantMessageId,
          role: "assistant",
          question,
          content: getQaResult().answer,
          pending: false,
          error: true,
          ...getQaResult()
        });
      }
      renderQa();
      renderAdmin();
    }

    function startQaProgressMessages(messageId, stages = []) {
      return stages.map((stage) => setTimeout(() => {
        const message = getQaMessages().find((item) => item.id === messageId);
        if (!message?.pending) return;
        replaceQaMessage(messageId, { ...message, content: stage.text, answer: stage.text });
        if (getQaResult()) setQaResult({ ...getQaResult(), answer: stage.text });
        renderQa();
      }, stage.delay));
    }

    function clearProgressTimers(timers = []) {
      timers.forEach((timer) => clearTimeout(timer));
    }

    function buildQaConversationHistory() {
      return getQaMessages()
        .filter((message) => !message.pending)
        .slice(-20)
        .map((message) => ({
          role: message.role === "assistant" ? "assistant" : "user",
          text: String(message.content || message.answer || "").trim()
        }))
        .filter((item) => item.text);
    }

    function replaceQaMessage(messageId, nextMessage) {
      setQaMessages(getQaMessages().map((message) => message.id === messageId ? nextMessage : message));
    }

    function trimQaMessages() {
      if (getQaMessages().length <= 40) return;
      setQaMessages(getQaMessages().slice(-40));
    }

    function clearQaHistory() {
      setQaMessages([]);
      setQaResult(null);
      renderQa();
    }

    function fillQaQuestion(question) {
      const input = $("#qaQuestion");
      if (!input) return;
      input.value = String(question || "").trim();
      input.focus();
    }

    function toggleEntryQa(entryId) {
      const entryQaState = getEntryQaState();
      if (entryQaState.entryId !== entryId) {
        setEntryQaState({ entryId, open: true, pending: false, draftQuestion: "", lastQuestion: "", result: null });
      } else {
        setEntryQaState({ ...entryQaState, open: !entryQaState.open });
      }
      renderEntryQaPanel(entryId);
    }

    function updateEntryQaDraft(entryId, question) {
      const entryQaState = getEntryQaState();
      if (entryQaState.entryId !== entryId) {
        setEntryQaState({ entryId, open: true, pending: false, draftQuestion: question, lastQuestion: "", result: null });
        return;
      }
      setEntryQaState({ ...entryQaState, draftQuestion: question });
    }

    async function askEntryQuestion(event, entryId) {
      event.preventDefault();
      const entryQaView = getEntryQaView?.();
      const question = entryQaView?.readAndClearEntryQaQuestion?.(entryId) || "";
      if (!question) return;
      const pendingId = id("entryqa");
      const conversationHistory = buildEntryQaConversationHistory(entryId);
      setEntryQaHistory(entryId, [
        ...getEntryQaHistory(entryId),
        { id: pendingId, question, answer: "正在检索当前条目保存的信息...", citations: [], pending: true }
      ]);
      setEntryQaState({ ...getEntryQaState(), entryId, open: true, pending: true, draftQuestion: "", lastQuestion: "", result: null });
      renderEntryQaPanel(entryId, { scrollEntryQaToBottom: true });
      const progressTimers = startEntryQaProgressMessages(entryId, pendingId, [
        { delay: 900, text: "正在检索当前条目的来源..." },
        { delay: 2600, text: "正在组织答案并核对引用..." }
      ]);
      try {
        const result = await apiClient.postJson("/api/ask", { question, entryId, conversationHistory });
        clearProgressTimers(progressTimers);
        setEntryQaHistory(entryId, getEntryQaHistory(entryId).map((item) => (
          item.id === pendingId ? { ...result, id: pendingId, question, pending: false } : item
        )));
        setEntryQaState({ ...getEntryQaState(), pending: false, draftQuestion: "", lastQuestion: "", result: null });
        await hydrateAuditEvents();
      } catch (error) {
        clearProgressTimers(progressTimers);
        setEntryQaHistory(entryId, getEntryQaHistory(entryId).map((item) => (
          item.id === pendingId ? { id: pendingId, engine: "local", question, answer: `问答失败：${error.message}`, citations: [], pending: false } : item
        )));
        setEntryQaState({ ...getEntryQaState(), pending: false, draftQuestion: question, lastQuestion: question, result: null });
        entryQaView?.restoreEntryQaQuestion?.(entryId, question);
      }
      renderEntryQaPanel(entryId, { scrollEntryQaToBottom: true });
      if (getEntryQaState().lastQuestion) {
        entryQaView?.focusEntryQaQuestion?.(entryId, { select: true, preventScroll: true });
      }
      renderAdmin();
    }

    function startEntryQaProgressMessages(entryId, messageId, stages = []) {
      return stages.map((stage) => setTimeout(() => {
        const history = getEntryQaHistory(entryId);
        const message = history.find((item) => item.id === messageId);
        if (!message?.pending) return;
        setEntryQaHistory(entryId, history.map((item) => (
          item.id === messageId ? { ...item, answer: stage.text } : item
        )));
        renderEntryQaPanel(entryId, { scrollEntryQaToBottom: true });
      }, stage.delay));
    }

    function renderEntryQaPanel(entryId, options = {}) {
      const entry = (getState()?.entries || []).find((item) => item.id === entryId);
      const entryQaView = getEntryQaView?.();
      if (entry && entryQaView?.replaceEntryQaFloat?.(entry, options)) return true;
      if (!entry || typeof renderEntryQaFloat !== "function") {
        renderEntryDetail(options);
        return false;
      }
      renderEntryDetail(options);
      return false;
    }

    async function openEntryQaSource(sourceId, archiveFile = "") {
      if (!sourceId) return;
      const source = getState().sources.find((item) => item.id === sourceId);
      if (!source) return;
      const file = archiveFile || (source.archivePath ? "cleaned.md" : "parsed.txt");
      await openSourceArchive(sourceId, file, source.title || "引用来源");
    }

    function buildEntryQaConversationHistory(entryId) {
      return getEntryQaHistory(entryId)
        .filter((item) => !item.pending)
        .slice(-12)
        .flatMap((item) => ([
          { role: "user", text: String(item.question || "").trim() },
          { role: "assistant", text: String(item.answer || "").trim() }
        ]))
        .filter((item) => item.text);
    }

    return {
      askQuestion,
      startQaProgressMessages,
      clearProgressTimers,
      buildQaConversationHistory,
      replaceQaMessage,
      trimQaMessages,
      clearQaHistory,
      fillQaQuestion,
      toggleEntryQa,
      updateEntryQaDraft,
      askEntryQuestion,
      startEntryQaProgressMessages,
      renderEntryQaPanel,
      openEntryQaSource,
      buildEntryQaConversationHistory
    };
  }

  window.WikiQaController = { create };
})();
