(function initWikiEntryQaView(global) {
  function create(deps = {}) {
    const {
      documentRef = global.document,
      requestAnimationFrameRef = global.requestAnimationFrame || ((callback) => callback()),
      qaViewModel,
      escapeHtml = (value) => String(value || ""),
      formatRichText = (value) => String(value || ""),
      navIcon = () => "",
      shortenCitationUrl = (value) => String(value || ""),
      sourceArchiveRelativeFile = () => "",
      dedupeEntryQaCitations = (items) => items || [],
      citationDisplayUrl = () => "",
      entryQaCitationCode = () => "来源"
    } = deps;

    function renderEntryQaFloat(entry) {
      const entryQaState = qaViewModel.ensureEntryQaState(entry.id);
      const isOpen = entryQaState.open;
      const history = qaViewModel.getEntryQaHistory(entry.id);
      const result = history.length ? null : entryQaState.result;
      const hasAnswerContent = Boolean(history.length || result);
      const draftQuestion = entryQaState.draftQuestion || entryQaState.lastQuestion || "";
      return `
        <div class="entry-qa-float ${isOpen ? "open" : ""}">
          <button class="entry-qa-toggle" type="button" data-entry-qa-toggle="${entry.id}" title="问答">
            ${navIcon("qa")}
            <span>问答</span>
          </button>
          ${isOpen ? `
            <section class="entry-qa-panel" aria-label="${escapeHtml(entry.title)} 条目问答">
              <div class="entry-qa-head">
                <div>
                  <strong>${escapeHtml(entry.title)} · 问答</strong>
                  <p>仅基于当前条目的来源回答</p>
                </div>
                <button class="entry-qa-collapse" type="button" data-entry-qa-toggle="${entry.id}">收起</button>
              </div>
              <div class="entry-qa-answer ${hasAnswerContent ? "" : "empty"}">
                ${history.length ? renderEntryQaHistory(history, entry) : (result ? renderEntryQaAnswer(result, entry) : "回答会显示在这里")}
              </div>
              <form class="entry-qa-form" data-entry-qa-form="${entry.id}">
                <textarea data-entry-qa-question="${entry.id}" rows="1" placeholder="继续追问这个条目...">${escapeHtml(draftQuestion)}</textarea>
                <button class="entry-qa-submit" type="submit" ${entryQaState.pending ? "disabled" : ""}>${entryQaState.pending ? "检索中..." : "提问"}</button>
              </form>
            </section>
          ` : ""}
        </div>
      `;
    }

    function captureEntryQaFocus(entryId) {
      const active = documentRef.activeElement;
      const input = active?.closest?.("[data-entry-qa-question]");
      if (!input || input.dataset.entryQaQuestion !== entryId) return null;
      return {
        entryId,
        selectionStart: input.selectionStart ?? input.value.length,
        selectionEnd: input.selectionEnd ?? input.value.length
      };
    }

    function restoreEntryQaFocus(snapshot) {
      if (!snapshot || qaViewModel.getEntryQaState().pending) return;
      const input = documentRef.querySelector(`[data-entry-qa-question="${global.CSS?.escape?.(snapshot.entryId) || snapshot.entryId}"]`);
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange?.(snapshot.selectionStart, snapshot.selectionEnd);
    }

    function readAndClearEntryQaQuestion(entryId) {
      const input = entryQaQuestionInput(entryId);
      const question = input?.value.trim() || "";
      if (input && question) input.value = "";
      return question;
    }

    function restoreEntryQaQuestion(entryId, question) {
      const input = entryQaQuestionInput(entryId);
      if (!input) return false;
      input.value = String(question || "");
      return true;
    }

    function focusEntryQaQuestion(entryId, options = {}) {
      const input = entryQaQuestionInput(entryId);
      if (!input) return false;
      input.focus({ preventScroll: Boolean(options.preventScroll) });
      if (options.select) input.select?.();
      return true;
    }

    function entryQaQuestionInput(entryId) {
      const escapedId = global.CSS?.escape?.(String(entryId || "")) || String(entryId || "");
      return documentRef.querySelector(`[data-entry-qa-question="${escapedId}"]`);
    }

    function captureEntryQaScroll(entryId) {
      const answer = documentRef.querySelector(".entry-qa-answer");
      if (!answer) return null;
      return {
        entryId,
        scrollTop: answer.scrollTop,
        scrollHeight: answer.scrollHeight,
        clientHeight: answer.clientHeight,
        nearBottom: answer.scrollHeight - answer.scrollTop - answer.clientHeight < 48
      };
    }

    function restoreEntryQaScroll(snapshot, options = {}) {
      const answer = documentRef.querySelector(".entry-qa-answer");
      if (!answer || !snapshot) return;
      requestAnimationFrameRef(() => {
        if (options.scrollToBottom || snapshot.nearBottom) {
          answer.scrollTop = answer.scrollHeight;
          return;
        }
        answer.scrollTop = Math.min(snapshot.scrollTop, Math.max(0, answer.scrollHeight - answer.clientHeight));
      });
    }

    function replaceEntryQaFloat(entry, options = {}) {
      const current = documentRef.querySelector(".entry-qa-float");
      if (!entry || !current) return false;
      const scrollSnapshot = captureEntryQaScroll(entry.id);
      const template = documentRef.createElement("template");
      template.innerHTML = renderEntryQaFloat(entry).trim();
      const next = template.content.querySelector(".entry-qa-float");
      if (!next) return false;
      current.replaceWith(next);
      restoreEntryQaScroll(scrollSnapshot, { scrollToBottom: Boolean(options.scrollEntryQaToBottom) });
      return true;
    }

    function renderEntryQaHistory(history, entry = null) {
      return history.map((item) => renderEntryQaAnswer(item, entry)).join("");
    }

    function renderEntryQaAnswer(result, entry = null) {
      const citations = dedupeEntryQaCitations(result.citations || []);
      const displayAnswer = stripInlineQaCitationCodes(result.answer || "");
      return `
        <div class="entry-qa-message-list">
          ${result.question ? `
            <div class="entry-qa-message entry-qa-message-question">
              <div class="entry-qa-message-label">问题</div>
              <div class="entry-qa-message-bubble">${escapeHtml(result.question)}</div>
            </div>
          ` : ""}
          <div class="entry-qa-message entry-qa-message-answer">
            <div class="entry-qa-message-label">回答</div>
            <div class="entry-qa-message-bubble entry-qa-answer-text rich-text">${formatRichText(displayAnswer)}</div>
          </div>
        </div>
        ${result.pending ? "" : `<div class="entry-qa-sources">
          <div class="entry-qa-source-title">引用来源 <span>${citations.length}</span></div>
          <div class="entry-qa-source-list">
            ${citations.map((item) => {
              const citationUrl = citationDisplayUrl(item);
              const label = citationUrl ? shortenCitationUrl(citationUrl, 44) : (item.sourceTitle || item.title || "来源");
              const title = citationUrl || item.sourceTitle || item.title || "无来源记录";
              const code = entryQaCitationCode(entry, item);
              return `
                <button class="entry-qa-source-chip" type="button" data-entry-qa-source="${escapeHtml(item.sourceId || "")}" data-entry-qa-file="${escapeHtml(sourceArchiveRelativeFile(item.markdownPath || ""))}" title="${escapeHtml(title)}">
                  <span>${escapeHtml(code)}</span>
                  ${escapeHtml(label)}
                </button>
              `;
            }).join("")}
          </div>
        </div>`}
        ${result.pending ? "" : renderEntryQaAudit(result.answerAudit)}
        ${result.pending ? "" : renderEntryQaTrace(result.retrievalTrace)}
      `;
    }

    function renderEntryQaAudit(answerAudit) {
      if (!answerAudit) return "";
      const warnings = answerAudit.warnings || [];
      return [
        '<details class="qa-trace-panel entry-qa-trace" ' + (warnings.length ? 'open' : '') + '>',
        '<summary>答案审计 <span>' + escapeHtml(answerAudit.status || "") + '</span></summary>',
        '<div class="qa-trace-grid">',
        '<div><strong>覆盖率</strong><p>' + escapeHtml(String(answerAudit.coverage ?? "")) + '</p></div>',
        '<div><strong>已覆盖</strong><p>' + escapeHtml((answerAudit.coveredEvidence || []).join("、") || "无") + '</p></div>',
        '<div><strong>缺口</strong><p>' + escapeHtml((answerAudit.missingEvidence || []).join("、") || "无") + '</p></div>',
        '<div><strong>提示</strong><p>' + escapeHtml(warnings.join("、") || "无") + '</p></div>',
        '</div>',
        '</details>'
      ].join('');
    }

    function renderEntryQaTrace(trace) {
      if (!trace) return "";
      const strategy = trace.strategy || {};
      const queries = trace.queries || [];
      const contexts = trace.contexts || [];
      return [
        '<details class="qa-trace-panel entry-qa-trace">',
        '<summary>检索日志 <span>' + escapeHtml((strategy.labels || []).join("、") || "通用") + '</span></summary>',
        '<div class="qa-trace-section"><strong>检索策略</strong><p>' + escapeHtml(['方法：' + (strategy.methods || []).join(' / '), '来源优先级：' + (strategy.sourcePriority || []).join(' > ')].join('；')) + '</p></div>',
        '<div class="qa-trace-section"><strong>扩展查询</strong><div class="qa-trace-tags">' + (queries.map((item) => '<span>' + escapeHtml(item.reason || "检索") + '：' + escapeHtml(item.query || "") + '</span>').join('') || '<em>无</em>') + '</div></div>',
        '<div class="qa-trace-section"><strong>命中上下文</strong><div class="qa-trace-list">' + (contexts.map((item) => [
          '<div class="qa-trace-hit">',
          '<b>C' + escapeHtml(String(item.rank || "")) + ' · ' + escapeHtml(item.method || "") + '/' + escapeHtml(item.sourceType || "") + '</b>',
          '<p>' + escapeHtml(item.sourceTitle || item.entryTitle || "无来源") + '</p>',
          '<small>' + escapeHtml(item.preview || "") + '</small>',
          '</div>'
        ].join('')).join('') || '<em>无</em>') + '</div></div>',
        '</details>'
      ].join('');
    }

    function stripInlineQaCitationCodes(value = "") {
      return String(value || "")
        .replace(/\s*(?:\[(?:C|S)\d+\]){1,}(?=。|，|、|；|;|,|\.|!|\?|！|？|\s|$)/g, "")
        .replace(/([\u4e00-\u9fa5])\s+([\u4e00-\u9fa5])/g, "$1$2")
        .replace(/([\u4e00-\u9fa5])\s+([A-Za-z0-9])/g, "$1$2")
        .replace(/([A-Za-z0-9])\s+([\u4e00-\u9fa5])/g, "$1$2")
        .replace(/\s+([。！？；，、,.!?])/g, "$1")
        .trim();
    }

    return {
      renderEntryQaFloat,
      captureEntryQaFocus,
      restoreEntryQaFocus,
      readAndClearEntryQaQuestion,
      restoreEntryQaQuestion,
      focusEntryQaQuestion,
      captureEntryQaScroll,
      restoreEntryQaScroll,
      replaceEntryQaFloat,
      renderEntryQaHistory,
      renderEntryQaAnswer,
      stripInlineQaCitationCodes,
      renderEntryQaAudit,
      renderEntryQaTrace
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryQaView = api;
})(typeof window !== "undefined" ? window : globalThis);
