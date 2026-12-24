(function initWikiMarkdownInlineFormatters(global) {
  const htmlText = global.WikiHtmlTextFormatters || {};
  const { escapeHtml = (value) => String(value || ""), formatCitations = (value) => String(value || ""), normalizeHttpUrl = () => "" } = htmlText;

  function tableCell(value) {
    return cleanFinancingCell(value).replace(/\|/g, "／") || "-";
  }

  function cleanFinancingCell(value) {
    return String(value || "")
      .replace(/\s*\[[SR]\d+]\s*/g, " ")
      .replace(/[（(]\s*$/g, "")
      .replace(/^\s*[）)]/g, "")
      .replace(/[：:,，、;；\s]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function formatInlineMarkdown(text) {
    return formatCitations(escapeHtml(text)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>"));
  }

  function formatLinkFieldValue(value) {
    const text = String(value || "").trim();
    if (!text) return "";
    const parts = text.split(/\s*(?:[,，、；;]|\s+)\s*/).filter(Boolean);
    const links = parts.map((part) => {
      const url = normalizeHttpUrl(part);
      if (!url) return escapeHtml(part);
      return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(part)}</a>`;
    });
    return links.join("、");
  }

  function isWebsiteLinkField(label = "") {
    return /^(?:官网\s*\/\s*产品链接|官网\/产品链接|官网|产品链接)$/i.test(String(label || "").trim());
  }

  function formatMarkdownImage(line) {
    const match = String(line || "").match(/^!\[([^\]]*)]\(([^)]+)\)$/);
    if (!match) return `<p>${formatInlineMarkdown(line)}</p>`;
    const alt = escapeHtml(match[1] || "材料图片");
    const src = sanitizeImageSrc(match[2] || "");
    if (!src) return "";
    return `<figure class="markdown-image"><img src="${src}" alt="${alt}" loading="lazy" /></figure>`;
  }

  function sanitizeImageSrc(src) {
    const value = String(src || "").trim();
    if (/^\/data\/materials\//.test(value) || /^\/api\/source-archive\?/.test(value) || /^data:image\//.test(value)) {
      return escapeHtml(value);
    }
    return "";
  }

  global.WikiMarkdownInlineFormatters = {
    tableCell,
    cleanFinancingCell,
    formatInlineMarkdown,
    formatLinkFieldValue,
    isWebsiteLinkField,
    formatMarkdownImage,
    sanitizeImageSrc
  };
})(window);
