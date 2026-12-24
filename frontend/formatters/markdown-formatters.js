(function initWikiMarkdownFormatters(global) {
  const htmlText = global.WikiHtmlTextFormatters || {};
  const inline = global.WikiMarkdownInlineFormatters || {};
  const table = global.WikiMarkdownTableFormatters || {};
  const document = global.WikiMarkdownDocumentFormatters || {};
  const { normalizeDisplayText = (value) => String(value || "").trim(), splitDisplayBlock = (value) => [String(value || "")],
    restoreMarkdownBreaks = (value) => String(value || "") } = htmlText;
  const { formatInlineMarkdown = (value) => String(value || ""), formatMarkdownImage = () => "" } = inline;
  const {
    isCompactMarkdownTableBlock = () => false,
    isMarkdownTableBlock = () => false,
    formatCompactMarkdownTable = () => "",
    formatMarkdownTable = () => ""
  } = table;

  function formatRichText(text, options = {}) {
    const normalized = normalizeDisplayEnumerations(normalizeDisplayText(restoreMarkdownBreaks(text)));
    if (options.preserveLineBreaks) {
      return formatPreservedLines(normalized, options);
    }
    const blocks = normalized
      .split(/\n{2,}/)
      .flatMap((block) => splitListAwareDisplayBlock(block.trim()))
      .filter(Boolean);
    if (!blocks.length) return "";
    return blocks.map((block) => formatMarkdownBlock(block, options)).join("");
  }

  function splitListAwareDisplayBlock(block) {
    const lines = String(block || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
    if (!lines.some(isOrderedListLine)) return splitDisplayBlock(block);

    const blocks = [];
    const proseLines = [];
    const listItems = [];
    let currentItem = "";
    const flushProse = () => {
      if (!proseLines.length) return;
      blocks.push(...splitDisplayBlock(proseLines.join("\n")));
      proseLines.length = 0;
    };
    const flushList = () => {
      if (currentItem) listItems.push(currentItem);
      currentItem = "";
      if (!listItems.length) return;
      blocks.push(listItems.join("\n"));
      listItems.length = 0;
    };

    lines.forEach((line) => {
      if (isOrderedListLine(line)) {
        flushProse();
        if (currentItem) listItems.push(currentItem);
        currentItem = line;
        return;
      }
      if (currentItem) {
        currentItem = (currentItem + " " + line).trim();
        return;
      }
      proseLines.push(line);
    });
    flushList();
    flushProse();
    return blocks;
  }

  function normalizeDisplayEnumerations(text) {
    return String(text || "")
      .replace(/([。；;]\s*)(?=(?:\d{1,2}|[一二三四五六七八九十])(?:[）)、.．]))/g, "$1\n")
      .replace(/(\s+)(?=(?:\d{1,2}|[一二三四五六七八九十])(?:[）)、.．])\s*[\u4e00-\u9fa5A-Za-z])/g, "\n")
      .replace(/([。；;]\s*)(?=\([ivxlcdm]+\))/gi, "$1\n");
  }

  function formatMarkdownBlock(block, options = {}) {
    const lines = block.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return "";
    if (isCompactMarkdownTableBlock(block)) return formatCompactMarkdownTable(block);
    if (isMarkdownTableBlock(lines.join("\n"))) return formatMarkdownTable(lines);
    if (lines.length === 1 && /^#{1,6}\s+/.test(lines[0])) {
      return `<h4 class="markdown-heading">${formatInlineMarkdown(lines[0].replace(/^#{1,6}\s+/, ""))}</h4>`;
    }
    if (lines.every((line) => /^[-*]\s+/.test(line))) {
      return `<ul class="markdown-list">${lines.map((line) => `<li>${formatInlineMarkdown(line.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
    }
    if (lines.every(isOrderedListLine)) {
      return formatDisplayList(lines, options);
    }
    if (lines.every((line) => /^>\s?/.test(line))) {
      return `<blockquote>${lines.map((line) => `<p>${formatInlineMarkdown(line.replace(/^>\s?/, ""))}</p>`).join("")}</blockquote>`;
    }
    if (options.intro) return `<p>${formatInlineMarkdown(lines.map((line) => line.replace(/^>\s?/, "")).join(" "))}</p>`;
    if (lines.length === 1 && /^!\[[^\]]*]\([^)]+\)$/.test(lines[0])) return formatMarkdownImage(lines[0]);
    return lines.map((line) => `<p>${formatInlineMarkdown(line.replace(/^>\s?/, ""))}</p>`).join("");
  }

  function formatPreservedLines(text, options = {}) {
    const lines = String(text || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const blocks = [];
    let orderedLines = [];
    const flushOrderedLines = () => {
      if (!orderedLines.length) return;
      blocks.push(formatDisplayList(orderedLines, options));
      orderedLines = [];
    };
    for (const line of lines) {
      if (isOrderedListLine(line)) {
        orderedLines.push(line);
        continue;
      }
      flushOrderedLines();
      blocks.push(`<p>${formatInlineMarkdown(line.replace(/^>\s?/, ""))}</p>`);
    }
    flushOrderedLines();
    return blocks.join("");
  }

  function isOrderedListLine(line) {
    return /^\d{1,2}[.)、．]\s*[\u4e00-\u9fa5A-Za-z0-9]/.test(String(line || ""));
  }

  function formatDisplayList(lines, options = {}) {
    const tag = options.preferBulletList ? "ul" : "ol";
    return `<${tag} class="markdown-list">${lines.map((line) => `<li>${formatInlineMarkdown(line.replace(/^\d{1,2}[.)、．]\s*/, ""))}</li>`).join("")}</${tag}>`;
  }

  global.WikiMarkdownFormatters = {
    ...inline,
    ...table,
    ...document,
    formatRichText,
    normalizeDisplayEnumerations,
    formatMarkdownBlock,
    splitListAwareDisplayBlock
  };
})(window);
