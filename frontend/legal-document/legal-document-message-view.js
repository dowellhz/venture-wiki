(function initWikiLegalDocumentMessageView(global) {
  const formatters = global.WikiLegalDocumentViewFormatters || (
    typeof require !== "undefined" ? require("./legal-document-view-formatters.js") : {}
  );
  const {
    normalizeLegalMarkdown,
    parseInlineNumberedList,
    formatCitationTitle
  } = formatters;

  function renderCurrentExchange(exchange, escapeHtml, markdownRenderer) {
    return `
      <div class="legal-current-question">
        <div class="legal-message-label">问题</div>
        <div class="legal-question-text">${escapeHtml(exchange.question || "法律问题")}</div>
      </div>
      ${exchange.answer ? renderMessage(exchange.answer, escapeHtml, markdownRenderer) : ""}
    `;
  }

  function renderConversation(messages = [], escapeHtml, markdownRenderer) {
    return (Array.isArray(messages) ? messages : [])
      .filter(Boolean)
      .map((message) => renderMessage(message, escapeHtml, markdownRenderer))
      .join("");
  }

  function renderMessage(message, escapeHtml, markdownRenderer) {
    const role = message.role === "user" ? "user" : "assistant";
    const citations = message.citations || [];
    const content = normalizeVisibleCitationMarkers(message.answer || message.content || "", citations);
    return `
      <article class="legal-chat-message legal-chat-message-${role} legal-message legal-message-${role}">
        <div class="legal-message-heading">
          <div class="legal-message-label">${role === "user" ? "问题" : "回答"}</div>
        </div>
        ${renderMessageContent(content, escapeHtml, { role, markdownRenderer })}
        ${role === "assistant" ? renderAssistantActions(message, citations, escapeHtml) : renderCitations(citations, escapeHtml)}
        ${role === "assistant" ? renderTrace(message.retrievalTrace, escapeHtml) : ""}
      </article>
    `;
  }

  function selectCurrentExchange(messages = []) {
    const normalizedMessages = Array.isArray(messages) ? messages.filter(Boolean) : [];
    if (!normalizedMessages.length) return null;
    const lastUserIndex = findLastIndex(normalizedMessages, (message) => message.role === "user");
    if (lastUserIndex >= 0) {
      const user = normalizedMessages[lastUserIndex];
      const answer = normalizedMessages.slice(lastUserIndex + 1).find((message) => message.role !== "user") || null;
      return { question: user.content || user.answer || "", answer };
    }
    const answer = normalizedMessages.findLast?.((message) => message.role !== "user")
      || normalizedMessages.slice().reverse().find((message) => message.role !== "user")
      || null;
    return answer ? { question: "法律问题", answer } : null;
  }

  function findLastIndex(items = [], predicate = () => false) {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      if (predicate(items[index], index)) return index;
    }
    return -1;
  }

  function renderMessageContent(content, escapeHtml, { role = "assistant", markdownRenderer = null } = {}) {
    const text = String(content || "").trim();
    if (!text) return `<p></p>`;
    if (role === "assistant" && typeof markdownRenderer?.renderMarkdownDocument === "function") {
      return `<div class="legal-message-content legal-markdown-body wiki-markdown-body">${markdownRenderer.renderMarkdownDocument(normalizeLegalMarkdown(text))}</div>`;
    }
    const blocks = text.split(/\n{2,}/).map((item) => item.trim()).filter(Boolean);
    return `
      <div class="legal-message-content">
        ${blocks.map((block) => renderMessageBlock(block, escapeHtml)).join("")}
      </div>
    `;
  }

  function renderAnswerLoading() {
    return `
      <article class="legal-chat-message legal-chat-message-assistant legal-message legal-message-assistant legal-message-loading" aria-live="polite">
        <div class="legal-message-label">回答</div>
        <div class="legal-loading-row">
          <span class="legal-loading-spinner" aria-hidden="true"></span>
          <p>正在检索法律材料并生成回答...</p>
        </div>
      </article>
    `;
  }

  function renderMessageBlock(block, escapeHtml) {
    const inlineNumberedList = parseInlineNumberedList(block);
    if (inlineNumberedList) {
      const intro = inlineNumberedList.intro ? `<p>${escapeHtml(inlineNumberedList.intro)}</p>` : "";
      return `${intro}<ul>${inlineNumberedList.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
    }
    const normalizedBlock = String(block || "").trim();
    const lines = normalizedBlock.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length > 1 && lines.every((line) => /^(?:[-*]|\d+[.)]|L\d+[.)]?)/i.test(line))) {
      return `<ul>${lines.map((line) => `<li>${escapeHtml(line.replace(/^(?:[-*]|\d+[.)])\s*/, ""))}</li>`).join("")}</ul>`;
    }
    if (/^L\d+[.)]?/i.test(normalizedBlock)) return `<p class="legal-evidence-line">${escapeHtml(normalizedBlock)}</p>`;
    return `<p>${escapeHtml(normalizedBlock)}</p>`;
  }

  function renderCitations(citations, escapeHtml) {
    if (!citations.length) return "";
    return `
      <div class="legal-citation-list">
        ${citations.map((citation) => renderCitationChip(citation, escapeHtml)).join("")}
      </div>
    `;
  }

  function renderAssistantActions(message, citations, escapeHtml) {
    if (!message.id && !citations.length) return "";
    return `
      <div class="legal-answer-actions">
        ${message.id ? `<button class="legal-export-pdf-button" type="button" data-legal-export-pdf="${escapeHtml(message.id)}" aria-label="下载本条问答 PDF" title="下载本条问答 PDF">${renderPdfDownloadIcon()}</button>` : ""}
        ${renderCitations(citations, escapeHtml)}
      </div>
    `;
  }

  function renderPdfDownloadIcon() {
    return `
      <span class="legal-pdf-icon" aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <path class="legal-pdf-page" d="M8 3.5h10.5L25 10v18.5H8z"/>
          <path class="legal-pdf-fold" d="M18.5 3.5V10H25"/>
          <rect class="legal-pdf-badge" x="5.5" y="16" width="19" height="9" rx="2"/>
          <text x="15" y="22.4" text-anchor="middle">PDF</text>
          <path class="legal-pdf-arrow" d="M24 18v5.5m0 0-2-2m2 2 2-2"/>
        </svg>
      </span>
    `;
  }

  function renderCitationChip(citation, escapeHtml) {
    if (citation.sourceType === "web" && citation.url) {
      return `
        <a class="qa-source-chip" href="${escapeHtml(citation.url)}" target="_blank" rel="noopener noreferrer">
          ${escapeHtml(citation.id || "引用")} · ${escapeHtml(formatCitationTitle(citation))}
        </a>
      `;
    }
    return `
      <button class="qa-source-chip" type="button"
        data-legal-citation-file="${escapeHtml(citation.fileId || "")}"
        data-legal-citation="${encodeURIComponent(JSON.stringify(citation))}">
        ${escapeHtml(citation.id || "引用")} · ${escapeHtml(formatCitationTitle(citation))}
      </button>
    `;
  }

  function normalizeVisibleCitationMarkers(value = "", citations = []) {
    const allowed = new Map((citations || []).map((citation) => [String(citation.id || "").toLowerCase(), citation.id]));
    return String(value || "")
      .replace(/\[\s*(?:citation\s*:\s*)?([LW]\d+)\s*\]/gi, (_match, id) => {
        const normalizedId = allowed.get(String(id || "").toLowerCase());
        return normalizedId ? `[${normalizedId}]` : "";
      })
      .replace(/\[\s*citations?\s*:[^\]]+\]/gi, "")
      .replace(/[ \t]+([。；，、,.!?！？])/g, "$1");
  }

  function renderTrace(trace, escapeHtml) {
    if (!hasTraceContent(trace)) return "";
    return `
      <details class="qa-trace-panel">
        <summary>检索状态 <span>${escapeHtml(formatTraceStatus(trace))}</span></summary>
        <div class="qa-trace-section">
          <strong>文件状态</strong>
          <p>已索引 ${escapeHtml(String(trace.indexedFileCount || 0))} 个，待索引 ${escapeHtml(String(trace.pendingFileCount || 0))} 个，失败 ${escapeHtml(String(trace.failedFileCount || 0))} 个。</p>
        </div>
        <div class="qa-trace-section">
          <strong>检索策略</strong>
          <p>${escapeHtml(trace.strategy || "unknown")} · 候选块 ${escapeHtml(String(trace.candidateChunkCount || 0))} · 命中 ${escapeHtml(String(trace.hitCount || 0))}</p>
        </div>
        <div class="qa-trace-section">
          <strong>向量状态</strong>
          <p>${escapeHtml(trace.vectorSearchStatus || "unknown")} · 已向量化 ${escapeHtml(String(trace.vectorIndexedChunkCount || 0))} 块 · 维度 ${escapeHtml(String(trace.vectorEmbeddingDim || 0))}</p>
        </div>
      </details>
    `;
  }

  function hasTraceContent(trace) {
    return Boolean(trace && typeof trace === "object" && Object.keys(trace).length);
  }

  function formatTraceStatus(trace = {}) {
    const status = String(trace.status || "").trim();
    const labels = {
      grounded: "已引用材料",
      no_evidence: "未检索到依据",
      common_knowledge: "增加常识",
      common_knowledge_with_files: "材料+常识",
      common_knowledge_unavailable: "常识不可用",
      web_augmented: "文件+联网",
      web_no_sources: "联网无来源",
      no_index: "索引未完成"
    };
    if (labels[status]) return labels[status];
    if (status) return status;
    if (Number(trace.hitCount || 0) > 0 || Number(trace.returnedCitationCount || 0) > 0 || Number(trace.modelCitationCount || 0) > 0) return "已命中材料";
    if (Number(trace.indexedFileCount || 0) > 0) return "未检索到依据";
    return "未记录";
  }

  const api = { renderCurrentExchange, renderConversation, renderAnswerLoading, selectCurrentExchange };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLegalDocumentMessageView = api;
})(typeof window !== "undefined" ? window : globalThis);
