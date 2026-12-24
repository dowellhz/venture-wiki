(function initWikiQaView(global) {
  function renderQaView({ $, qaResult, qaMessages = [], formatRichText, escapeHtml }) {
    const qaEngine = $("#qaEngine");
    const qaAnswer = $("#qaAnswer");
    if (qaEngine) qaEngine.textContent = renderQaEngineText({ qaResult, qaMessages });
    const historyList = $("#qaHistoryList");
    if (historyList) historyList.innerHTML = renderQaHistory(qaMessages, escapeHtml);
    if (!qaAnswer) return;
    if (!qaMessages.length) {
      qaAnswer.classList.add("empty");
      qaAnswer.innerHTML = renderQaAnswerHtml({ qaMessages, formatRichText, escapeHtml });
      return;
    }
    qaAnswer.classList.remove("empty");
    qaAnswer.innerHTML = renderQaAnswerHtml({ qaMessages, formatRichText, escapeHtml });
    qaAnswer.scrollTop = qaAnswer.scrollHeight;
  }

  function renderQaEngineText({ qaResult, qaMessages = [] } = {}) {
    return qaResult?.engine ? formatEngineName(qaResult.engine) : (qaMessages.length ? "对话中" : "未提问");
  }

  function renderQaAnswerHtml({ qaMessages = [], formatRichText, escapeHtml }) {
    if (!qaMessages.length) return '<div class="qa-empty-state">问题回答会显示在这里</div>';
    return [
      '<div class="qa-message-list">',
      qaMessages.map((message) => renderQaMessage(message, formatRichText, escapeHtml)).join(''),
      '</div>'
    ].join('');
  }

  function renderQaHistory(qaMessages, escapeHtml) {
    const questions = qaMessages
      .filter((message) => message.role === "user")
      .slice(-10)
      .reverse();
    if (!questions.length) {
      return '<div class="qa-history-empty">暂无历史问题</div>';
    }
    return questions.map((message, index) => [
      '<div class="qa-history-item ' + (index === 0 ? 'active' : '') + '">',
      '<span class="qa-history-icon">...</span>',
      '<span>' + escapeHtml(message.content || "未命名问题") + '</span>',
      '<time>' + escapeHtml(message.time || "刚刚") + '</time>',
      '</div>'
    ].join('')).join('');
  }

  function renderQaMessage(message, formatRichText, escapeHtml) {
    if (message.role === "user") {
      return [
        '<div class="qa-message qa-message-question">',
        '<div class="qa-avatar qa-avatar-user">U</div>',
        '<div class="qa-message-main">',
        '<div class="qa-message-bubble">' + escapeHtml(message.content || "") + '</div>',
        '<time>' + escapeHtml(message.time || "") + '</time>',
        '</div>',
        '</div>'
      ].join('');
    }
    const answer = stripInlineQaCitationCodes(message.answer || message.content || "");
    return [
      '<div class="qa-message qa-message-answer">',
      '<div class="qa-avatar qa-avatar-assistant">AI</div>',
      '<div class="qa-message-main qa-assistant-content">',
      '<div class="qa-message-bubble rich-text">' + formatRichText(answer) + '</div>',
      renderCitations(message.citations || [], escapeHtml),
      renderAnswerAudit(message.answerAudit, escapeHtml),
      renderRetrievalTrace(message.retrievalTrace, escapeHtml),
      '</div>',
      '</div>'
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

  function formatEngineName(engine) {
    if (engine === "deepseek") return "DeepSeek";
    if (engine === "agentic-deepseek") return "Agentic RAG";
    return "本地检索";
  }

  function renderCitations(citations, escapeHtml) {
    if (!citations.length) return "";
    return [
      '<div class="qa-citation-list">',
      citations.map((item) => renderSourceJump({
        id: item.id,
        title: item.title || item.sourceTitle || "来源",
        sourceId: item.sourceId || "",
        markdownPath: item.markdownPath || "",
        sourceTitle: item.sourceTitle || ""
      }, escapeHtml)).join(''),
      '</div>'
    ].join('');
  }

  function renderAnswerAudit(answerAudit, escapeHtml) {
    if (!answerAudit) return "";
    const warnings = answerAudit.warnings || [];
    return [
      '<details class="qa-trace-panel">',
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

  function renderRetrievalTrace(trace, escapeHtml) {
    if (!trace) return "";
    const strategy = trace.strategy || {};
    const queries = trace.queries || [];
    const contexts = trace.contexts || [];
    return [
      '<details class="qa-trace-panel">',
      '<summary>检索日志 <span>' + escapeHtml((strategy.labels || []).join("、") || "通用") + '</span></summary>',
      '<div class="qa-trace-section"><strong>检索策略</strong><p>' + escapeHtml(['方法：' + (strategy.methods || []).join(' / '), '来源优先级：' + (strategy.sourcePriority || []).join(' > ')].join('；')) + '</p></div>',
      '<div class="qa-trace-section"><strong>扩展查询</strong><div class="qa-trace-tags">' + (queries.map((item) => '<span>' + escapeHtml(item.reason || "检索") + '：' + escapeHtml(item.query || "") + '</span>').join('') || '<em>无</em>') + '</div></div>',
      '<div class="qa-trace-section"><strong>命中上下文</strong><div class="qa-trace-list">' + (contexts.map((item) => [
        '<div class="qa-trace-hit">',
        '<b>C' + escapeHtml(String(item.rank || "")) + ' · ' + escapeHtml(item.method || "") + '/' + escapeHtml(item.sourceType || "") + '</b>',
        renderSourceJump({
          id: item.rank ? 'C' + item.rank : '',
          title: item.sourceTitle || item.entryTitle || "无来源",
          sourceId: item.sourceId || "",
          markdownPath: item.markdownPath || "",
          sourceTitle: item.entryTitle || ""
        }, escapeHtml),
        '<small>' + escapeHtml(item.preview || "") + '</small>',
        '</div>'
      ].join('')).join('') || '<em>无</em>') + '</div></div>',
      '</details>'
    ].join('');
  }

  function renderSourceJump(item, escapeHtml) {
    const displayUrl = firstHttpUrl(item.url, item.sourceUrl, item.href, item.link);
    const label = [item.id, displayUrl ? shortenCitationUrl(displayUrl, 44) : item.title].filter(Boolean).join(" · ");
    const suffix = item.sourceTitle ? '<span>' + escapeHtml(item.sourceTitle) + '</span>' : "";
    if (!item.sourceId) {
      return '<span class="qa-source-chip muted">' + escapeHtml(label || "无来源记录") + suffix + '</span>';
    }
    return [
      '<button class="qa-source-chip" type="button"',
      ' data-qa-source="' + escapeHtml(item.sourceId || "") + '"',
      ' data-qa-file="' + escapeHtml(sourceArchiveRelativeFile(item.markdownPath || "")) + '"',
      ' title="' + escapeHtml(displayUrl || item.sourceTitle || item.title || "打开引用来源") + '">',
      escapeHtml(label || "引用来源"),
      suffix,
      '</button>'
    ].join('');
  }

  function firstHttpUrl(...values) {
    return values.map((value) => String(value || "").trim()).find((value) => /^https?:\/\//i.test(value)) || "";
  }

  function shortenCitationUrl(value, maxLength = 72) {
    const text = String(value || "").trim();
    if (text.length <= maxLength) return text;
    try {
      const url = new URL(text);
      const host = url.host;
      const path = `${url.pathname || ""}${url.search || ""}${url.hash || ""}`;
      const pathBudget = Math.max(10, maxLength - host.length - 1);
      const head = Math.max(8, Math.floor(pathBudget * 0.62));
      const tail = Math.max(5, pathBudget - head - 3);
      const suffix = path.length > pathBudget ? `${path.slice(0, head)}...${path.slice(-tail)}` : path;
      const compact = `${host}${suffix}`;
      return compact.length <= maxLength ? compact : `${compact.slice(0, Math.max(12, maxLength - 17))}...${compact.slice(-14)}`;
    } catch {
      return `${text.slice(0, Math.max(12, maxLength - 21))}...${text.slice(-18)}`;
    }
  }

  function sourceArchiveRelativeFile(markdownPath) {
    const value = String(markdownPath || "").replace(/\\/g, "/").trim();
    if (!value) return "";
    const marker = "/data/materials/";
    const index = value.indexOf(marker);
    if (index < 0) return value.split("/").pop() || "";
    const parts = value.slice(index + marker.length).split("/");
    return parts.slice(3).join("/");
  }

  global.WikiQaView = { renderQaView, renderQaEngineText, renderQaAnswerHtml, renderQaHistory, stripInlineQaCitationCodes };
})(window);
