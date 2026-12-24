(function initWikiSourcesView(global) {
  function renderSourcesView({
    $,
    sources,
    escapeHtml,
    formatRichText,
    excerpt,
    formatAuditTime,
    formatDisplayTimestamp
  }) {
    const sourceCount = $("#sourceCount");
    const sourceList = $("#sourceList");
    if (sourceCount) sourceCount.textContent = sources.length;
    if (sourceList) {
      sourceList.innerHTML = renderSourceListHtml({
        sources,
        escapeHtml,
        formatRichText,
        excerpt,
        formatAuditTime,
        formatDisplayTimestamp
      });
    }
  }

  function renderSourceListHtml({
    sources = [],
    escapeHtml,
    formatRichText,
    excerpt,
    formatAuditTime,
    formatDisplayTimestamp
  }) {
    return sources.map((source) => `
      <article class="source-card">
        <h4>${escapeHtml(source.title)}</h4>
        <div class="source-meta">
          <span>${escapeHtml(source.type)}</span>
          <span>${escapeHtml(source.channel)}</span>
          <span>${escapeHtml(formatDisplayTimestamp(source.createdAt) || "")}</span>
        </div>
        <div class="rich-text compact-rich-text">${formatRichText(source.summary)}</div>
        ${source.parsedText ? `<div class="audit-item"><strong>AI 整理文本</strong><div class="rich-text compact-rich-text">${formatRichText(excerpt(source.parsedText, 420))}</div></div>` : ""}
        ${source.publicPages?.length ? `
          <div class="raw-pages">
            <strong>原始网页</strong>
            ${source.publicPages.map((page) => `
              <div class="raw-page-item">
                <a href="${escapeHtml(page.url)}" target="_blank" rel="noreferrer">${escapeHtml(page.title || page.url)}</a>
                <p class="muted">${page.intent ? `${escapeHtml(page.intent)} · ` : ""}${page.query ? `搜索词：${escapeHtml(page.query)} · ` : ""}${escapeHtml(page.url)} · 抓取时间：${escapeHtml(formatAuditTime(page.crawledAt))}</p>
                <div class="rich-text compact-rich-text">${formatRichText(excerpt(page.rawText || page.searchSummary || "", 260))}</div>
                ${page.searchSummary && !page.rawText ? `<p class="muted">搜索摘要仅供人工核验，未作为正文事实来源。</p>` : ""}
              </div>
            `).join("")}
          </div>
        ` : ""}
        <p class="muted">上传/任务：${escapeHtml(source.uploader)} · 版本：${escapeHtml(source.fileVersion)} · 状态：${escapeHtml(source.verified)}</p>
        <p class="muted">地址：${escapeHtml(source.path)}</p>
        ${source.originalPath ? `<p class="muted">原始上传：${escapeHtml(source.originalPath)}</p>` : ""}
      </article>
    `).join("");
  }

  function renderSourceArchiveLinks({ source, sourceArchiveUrl, escapeHtml }) {
    if (!source?.id) return "";
    const files = [
      { file: "source.json", label: "来源记录 JSON" },
      { file: "summary.txt", label: "来源摘要" },
      { file: "parsed.txt", label: "AI 整理文本" },
      ...(source.archivePath ? [
        { file: "manifest.json", label: "归档 manifest" },
        { file: "uploaded.txt", label: "入库原文" },
        { file: "cleaned.txt", label: "清洗正文" }
      ] : []),
      ...Array.from({ length: source.publicPages?.length || 0 }, (_, index) => {
        const pageNo = String(index + 1).padStart(2, "0");
        return [
          { file: `public-pages/page-${pageNo}.txt`, label: `网页 ${index + 1} 文本` },
          { file: `public-pages/page-${pageNo}.json`, label: `网页 ${index + 1} JSON` }
        ];
      }).flat()
    ];
    return `
      <div class="archive-links">
        <strong>本地缓存</strong>
        <div class="archive-link-list">
          ${files.map((item) => `
            <a href="${sourceArchiveUrl(source.id, item.file)}" data-source-archive-source="${escapeHtml(source.id)}" data-source-archive-file="${escapeHtml(item.file)}" data-source-archive-label="${escapeHtml(item.label)}">${escapeHtml(item.label)}</a>
          `).join("")}
        </div>
        ${source.archivePath ? `<p class="muted">缓存目录：${escapeHtml(source.archivePath)}</p>` : `<p class="muted">该来源为旧数据或本地示例，显示的是状态文件中的本地缓存记录。</p>`}
      </div>
    `;
  }

  function renderSourceArchiveDialogLoading({
    $,
    source,
    file,
    label,
    escapeHtml
  }) {
    const dialog = $("#archiveDialog");
    const title = $("#archiveDialogTitle");
    const meta = $("#archiveDialogMeta");
    const body = $("#archiveDialogBody");
    if (!dialog || !title || !meta || !body) return;

    title.textContent = label || file || "缓存内容";
    meta.innerHTML = `
      ${source?.title ? `<span class="pill">来源：${escapeHtml(source.title)}</span>` : ""}
      ${source?.channel ? `<span class="pill">渠道：${escapeHtml(source.channel)}</span>` : ""}
      <span class="pill">文件：${escapeHtml(file)}</span>
    `;
    body.innerHTML = `<div class="archive-dialog-loading">正在读取本地缓存...</div>`;
    if (!dialog.open) dialog.showModal();
  }

  function renderSourceArchiveDialogContent({ $, file, text, contentType = "", formatRichText, escapeHtml }) {
    const body = $("#archiveDialogBody");
    if (!body) return;
    const displayText = contentType.includes("application/json") || String(file || "").endsWith(".json")
      ? formatJsonForDisplay(text)
      : normalizeArchiveDisplayText(file, text);
    body.innerHTML = shouldRenderMarkdownArchive(file, contentType)
      ? `<div class="archive-content-markdown rich-text">${formatRichText(displayText)}</div>`
      : `<pre class="archive-content-pre">${linkifyArchiveText(displayText, escapeHtml)}</pre>`;
  }

  function renderSourceArchiveDialogError({ $, error, escapeHtml }) {
    const body = $("#archiveDialogBody");
    if (body) body.innerHTML = `<div class="archive-dialog-error">读取失败：${escapeHtml(error.message || String(error))}</div>`;
  }

  function shouldRenderMarkdownArchive(file, contentType) {
    const value = String(file || "").toLowerCase();
    if (contentType.includes("application/json") || value.endsWith(".json")) return false;
    return contentType.includes("text/markdown") ||
      value.endsWith(".md") ||
      value.endsWith(".markdown") ||
      value.endsWith(".txt");
  }

  function normalizeArchiveDisplayText(file, text) {
    const value = String(text || "");
    if (!/public-pages\/page-\d+\.(?:md|txt)$/i.test(String(file || ""))) return value;
    const lines = value.split(/\n+/);
    const title = lines.find((line) => /^#\s+/.test(line.trim())) || "";
    const body = lines
      .filter((line) => !/^\s*-\s+(?:URL|Query|Intent|Extractor|Extraction quality)[:：]/i.test(line))
      .filter((line) => !/^#\s+/.test(line.trim()))
      .join("\n");
    const cleaned = global.WikiTextCleaning?.cleanDisplayText
      ? global.WikiTextCleaning.cleanDisplayText(body)
      : body.trim();
    return [title, cleaned].filter(Boolean).join("\n\n") || value;
  }

  function formatJsonForDisplay(text) {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }

  function linkifyArchiveText(text, escapeHtml) {
    return escapeHtml(text).replace(/https?:\/\/[^\s<>"']+/g, (rawUrl) => {
      const cleanUrl = rawUrl.replace(/[),，。；;、]+$/g, "");
      const tail = rawUrl.slice(cleanUrl.length);
      const href = cleanUrl.replace(/&amp;/g, "&");
      return `<a href="${href}" target="_blank" rel="noreferrer">${cleanUrl}</a>${tail}`;
    });
  }

  global.WikiSourcesView = {
    renderSourcesView,
    renderSourceListHtml,
    renderSourceArchiveLinks,
    renderSourceArchiveDialogLoading,
    renderSourceArchiveDialogContent,
    renderSourceArchiveDialogError,
    formatJsonForDisplay,
    linkifyArchiveText
  };
})(window);
