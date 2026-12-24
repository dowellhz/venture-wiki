(function initWikiLegalDocumentView(global) {
  const formatters = global.WikiLegalDocumentViewFormatters || (
    typeof require !== "undefined" ? require("./legal-document-view-formatters.js") : {}
  );
  const messageView = global.WikiLegalDocumentMessageView || (
    typeof require !== "undefined" ? require("./legal-document-message-view.js") : {}
  );
  const {
    formatJurisdiction
  } = formatters;
  const {
    renderConversation,
    renderAnswerLoading
  } = messageView;

  function create({ query = () => null, escapeHtml = (value) => String(value || ""), markdownRenderer = global.WikiMarkdownRenderer } = {}) {
    function render(state = {}) {
      const root = query("#legalDocumentView");
      if (!root) return;
      const collections = Array.isArray(state.collections) ? state.collections : [];
      const files = Array.isArray(state.files) ? state.files : [];
      const messages = Array.isArray(state.messages) ? state.messages : [];
      const answerMode = normalizeAnswerMode(state.answerMode);
      const selectedCollection = collections.find((item) => item.id === state.selectedCollectionId) || null;
      root.innerHTML = `
        <div class="legal-document-layout">
          <div class="legal-focus-row">
            <section class="panel legal-reader-panel">
              <div class="panel-head">
                <div>
                  <h3>预览</h3>
                  <p>${escapeHtml(selectedCollection ? "点击文件或引用后在这里阅读原文上下文。" : "请选择或创建法律资料库。")}</p>
                </div>
              </div>
              ${selectedCollection ? renderReader(state, escapeHtml) : `<div class="legal-empty-reader">创建资料库后开始上传法律文件。</div>`}
            </section>
            <section class="panel legal-qa-panel">
              <div class="panel-head">
                <div>
                  <h3>法律问答</h3>
                </div>
                <button class="secondary-button legal-clear-qa-button" type="button"
                  data-legal-clear-session="1" ${state.selectedSessionId && messages.length && !state.asking ? "" : "disabled"}>清空</button>
              </div>
              <div class="legal-current-answer legal-message-list" role="region" aria-label="法律问答历史">
                ${messages.length ? renderConversation(messages, escapeHtml, markdownRenderer) : `<div class="qa-empty-state">问题回答会显示在这里</div>`}
                ${state.asking ? renderAnswerLoading() : ""}
              </div>
              <form class="legal-question-form" data-legal-ask>
                <select name="answerMode" aria-label="回答依据" ${selectedCollection && !state.asking ? "" : "disabled"}>
                  <option value="file" ${answerMode === "file" ? "selected" : ""}>根据文件</option>
                  <option value="common" ${answerMode === "common" ? "selected" : ""}>增加常识</option>
                </select>
                <textarea name="question" rows="1" ${selectedCollection && !state.asking ? "" : "disabled"} placeholder="输入法律问题"></textarea>
                <button class="primary-button" type="submit" ${selectedCollection && !state.asking ? "" : "disabled"}>${state.asking ? "查询中" : "提问"}</button>
              </form>
            </section>
          </div>
          <div class="legal-management-row">
            <aside class="panel legal-library-panel">
              <div class="panel-head">
                <div>
                  <h3>法律资料库</h3>
                  <p>私有资料库仅本人可见，共享资料库供团队查阅。</p>
                </div>
                ${renderVisibilityControl(selectedCollection, escapeHtml)}
              </div>
              <form class="legal-inline-form" data-legal-create-collection>
                <input name="name" required placeholder="新资料库名称" />
                <button class="primary-button" type="submit">创建</button>
              </form>
              <div class="legal-collection-list">
                ${collections.length ? collections.map((item) => renderCollection(item, state.selectedCollectionId, escapeHtml)).join("") : `<div class="empty">暂无法律资料库</div>`}
              </div>
            </aside>
            <section class="panel legal-file-panel">
              <div class="panel-head">
                <div>
                  <h3>上传文件</h3>
                  <p>${escapeHtml(selectedCollection?.name || "请选择资料库后上传文件。")}</p>
                </div>
              </div>
              ${selectedCollection ? renderFileWorkbench(files, selectedCollection, escapeHtml) : `<div class="legal-empty-reader">选择资料库后可上传中国法律或美国法律文件。</div>`}
            </section>
          </div>
        </div>
        ${state.message ? `<p class="legal-status-message">${escapeHtml(state.message)}</p>` : ""}
      `;
    }

    function renderCollection(item, selectedCollectionId, escapeHtml) {
      const active = item.id === selectedCollectionId ? " active" : "";
      return `
        <button class="legal-collection-item${active}" type="button" data-legal-collection="${escapeHtml(item.id)}">
          <span>${escapeHtml(item.name)}</span>
          <strong>${item.visibility === "shared" ? "共享 · " : ""}${escapeHtml(String(item.fileCount || 0))} 文件</strong>
        </button>
      `;
    }

    function renderFileWorkbench(files, selectedCollection, escapeHtml) {
      return `
        ${selectedCollection.canManage ? `<form class="legal-file-form" data-legal-add-file>
          <span class="legal-upload-target">资料库：${escapeHtml(selectedCollection?.name || "未选择")}</span>
          <input name="files" type="file" multiple accept=".txt,.md,.markdown,.pdf,.doc,.docx,.rtf,.odt,text/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
          <button class="primary-button" type="submit">上传并索引</button>
        </form>` : `<div class="legal-upload-target">共享资料库：文件由创建者或管理员维护</div>`}
        <div class="legal-file-list">
          ${files.length ? files.map((file) => renderFile(file, escapeHtml, selectedCollection.canManage)).join("") : `<div class="empty">暂无文件。支持 TXT、PDF、DOCX 等法律资料。</div>`}
        </div>
      `;
    }

    function renderVisibilityControl(collection, escapeHtml) {
      if (!collection) return "";
      if (!collection.canManage) {
        return collection.visibility === "shared" ? `<span class="legal-visibility-label">团队共享</span>` : "";
      }
      return `
        <label class="legal-visibility-toggle">
          <input type="checkbox" data-legal-visibility="${escapeHtml(collection.id)}" ${collection.visibility === "shared" ? "checked" : ""} />
          <span>团队共享</span>
        </label>
      `;
    }

    function renderReader(state, escapeHtml) {
      if (!state.readerFile) return `<div class="legal-empty-reader">点击文件或引用后在这里阅读抽取文本。</div>`;
      if (isPdfReader(state) && !state.activeCitation?.id) {
        return renderPdfReader(state, escapeHtml);
      }
      const lines = String(state.readerText || "").split("\n");
      const active = state.activeCitation || {};
      const lineStart = Number(active.lineStart || active.locator?.lineStart || 0);
      const lineEnd = Number(active.lineEnd || active.locator?.lineEnd || lineStart || 0);
      return `
        <article class="legal-reader" data-legal-reader-file="${escapeHtml(state.readerFile.id || "")}">
          <div class="legal-reader-title">
            <strong>${escapeHtml(state.readerFile.name || state.readerFile.filename || "法律文件")}</strong>
            ${active.id ? `<span>引用 ${escapeHtml(active.id)}</span>` : ""}
          </div>
          <pre>${lines.map((line, index) => {
            const lineNumber = index + 1;
            const activeLine = lineStart && lineNumber >= lineStart && lineNumber <= lineEnd;
            return `<span id="legal-line-${lineNumber}" class="${activeLine ? "active" : ""}"><em>${escapeHtml(line)}</em></span>`;
          }).join("\n")}</pre>
        </article>
      `;
    }

    function renderPdfReader(state, escapeHtml) {
      const file = state.readerFile || {};
      const url = `/api/legal/files/${encodeURIComponent(file.id || "")}/original`;
      return `
        <article class="legal-reader legal-reader-pdf" data-legal-reader-file="${escapeHtml(file.id || "")}">
          <div class="legal-reader-title">
            <strong>${escapeHtml(file.name || file.filename || "法律文件")}</strong>
            <span>原文预览</span>
          </div>
          <iframe class="legal-pdf-frame" src="${escapeHtml(url)}" title="${escapeHtml(file.name || file.filename || "法律文件")}"></iframe>
        </article>
      `;
    }

    function isPdfReader(state = {}) {
      const file = state.readerFile || {};
      const contentType = String(file.contentType || "").toLowerCase();
      const name = String(file.filename || file.name || "").toLowerCase();
      return contentType === "application/pdf" || name.endsWith(".pdf");
    }

    function renderFile(file, escapeHtml, canManage = false) {
      return `
        <article class="legal-file-item" data-legal-file="${escapeHtml(file.id || "")}">
          <strong>${escapeHtml(file.name || file.filename || "未命名文件")}</strong>
          <span>${escapeHtml(formatJurisdiction(file.jurisdiction))}</span>
          <span>${escapeHtml(file.contentType || "unknown")}</span>
          <em>${escapeHtml(file.indexingStatus || "pending")}</em>
          ${canManage ? `<button class="ghost-button legal-file-delete" type="button" data-legal-delete-file="${escapeHtml(file.id || "")}">删除</button>` : ""}
        </article>
      `;
    }

    return { render };
  }

  function normalizeAnswerMode(value = "") {
    const mode = String(value || "").toLowerCase();
    if (mode === "common") return mode;
    return "file";
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLegalDocumentView = api;
})(typeof window !== "undefined" ? window : globalThis);
