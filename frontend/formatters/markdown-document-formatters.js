(function initWikiMarkdownDocumentFormatters(global) {
  const htmlText = global.WikiHtmlTextFormatters || {};
  const inline = global.WikiMarkdownInlineFormatters || {};
  const table = global.WikiMarkdownTableFormatters || {};
  const { restoreMarkdownBreaks = (value) => String(value || "") } = htmlText;
  const { formatInlineMarkdown = (value) => String(value || "") } = inline;
  const {
    collectMarkdownTableLines = () => null,
    collectLoosePipeTableSource = (lines, startIndex) => ({ text: lines[startIndex] || "", endIndex: startIndex }),
    splitLoosePipeTableLine = () => [],
    normalizeMarkdownTableLines = (lines) => lines,
    formatMarkdownTable = () => ""
  } = table;

  function formatMarkdownDocument(text) {
    const normalized = restoreMarkdownDocumentBreaks(text)
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!normalized) return "";
    const blocks = splitMarkdownDocumentBlocks(normalized);
    return blocks.map((block) => {
      if (block.type === "hr") return "<hr class=\"markdown-rule\" />";
      if (block.type === "table") return formatMarkdownTable(block.lines);
      if (block.type === "heading") {
        const level = Math.min(Math.max(block.level, 2), 4);
        return `<h${level} class="markdown-heading">${formatInlineMarkdown(block.text)}</h${level}>`;
      }
      if (block.type === "list") {
        const tag = block.ordered ? "ol" : "ul";
        return `<${tag} class="markdown-list">${block.items.map((item) => `<li>${formatInlineMarkdown(item)}</li>`).join("")}</${tag}>`;
      }
      if (block.type === "quote") {
        return `<blockquote>${block.lines.map((line) => `<p>${formatInlineMarkdown(line.replace(/^>\s?/, ""))}</p>`).join("")}</blockquote>`;
      }
      return `<p>${formatInlineMarkdown(block.lines.join(" ").trim())}</p>`;
    }).join("");
  }

  function splitMarkdownDocumentBlocks(text) {
    const lines = String(text || "").split("\n");
    const blocks = [];
    let paragraph = [];
    const flushParagraph = () => {
      const lines = paragraph.map((line) => line.trim()).filter(Boolean);
      if (lines.length) blocks.push({ type: "paragraph", lines });
      paragraph = [];
    };

    for (let index = 0; index < lines.length; index += 1) {
      const raw = lines[index] || "";
      const line = raw.trim();
      if (!line) {
        flushParagraph();
        continue;
      }
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        flushParagraph();
        const split = splitHeadingText(heading[2].trim());
        blocks.push({ type: "heading", level: heading[1].length, text: split.heading });
        if (split.rest) blocks.push({ type: "paragraph", lines: [split.rest] });
        continue;
      }
      if (/^-{3,}$/.test(line)) {
        flushParagraph();
        blocks.push({ type: "hr" });
        continue;
      }
      const tableSource = collectMarkdownTableLines(lines, index);
      if (tableSource) {
        flushParagraph();
        blocks.push({ type: "table", lines: normalizeMarkdownTableLines(tableSource.lines) });
        index = tableSource.endIndex;
        continue;
      }
      const looseTableSource = collectLoosePipeTableSource(lines, index);
      const looseTableBlocks = splitLoosePipeTableLine(looseTableSource.text);
      if (looseTableBlocks.length) {
        flushParagraph();
        blocks.push(...looseTableBlocks);
        index = looseTableSource.endIndex;
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        flushParagraph();
        const items = [];
        while (index < lines.length && /^[-*]\s+/.test((lines[index] || "").trim())) {
          items.push((lines[index] || "").trim().replace(/^[-*]\s+/, ""));
          index += 1;
        }
        index -= 1;
        blocks.push({ type: "list", ordered: false, items });
        continue;
      }
      if (/^\d+[.)]\s+/.test(line)) {
        flushParagraph();
        const items = [];
        while (index < lines.length && /^\d+[.)]\s+/.test((lines[index] || "").trim())) {
          items.push((lines[index] || "").trim().replace(/^\d+[.)]\s+/, ""));
          index += 1;
        }
        index -= 1;
        blocks.push({ type: "list", ordered: true, items });
        continue;
      }
      if (/^>\s?/.test(line)) {
        flushParagraph();
        const quoteLines = [];
        while (index < lines.length && /^>\s?/.test((lines[index] || "").trim())) {
          quoteLines.push((lines[index] || "").trim());
          index += 1;
        }
        index -= 1;
        blocks.push({ type: "quote", lines: quoteLines });
        continue;
      }
      paragraph.push(line);
    }
    flushParagraph();
    return blocks;
  }

  function restoreMarkdownDocumentBreaks(text) {
    return restoreMarkdownBreaks(text)
      .split("\n")
      .map((line) => {
        const trimmed = line.trim();
        if (table.isMarkdownTableLine?.(trimmed)) return line;
        return line.replace(/[ \t]+---[ \t]+/g, "\n\n---\n\n");
      })
      .join("\n")
      .replace(/---[ \t]*(#{1,6}\s+)/g, "---\n\n$1")
      .replace(/[ \t]+(#{1,6}\s+)/g, "\n\n$1")
      .replace(/([。！？!?；;])\s*([一二三四五六七八九十]+、[^\n。！？!?；;]{2,28})(?=\s)/g, "$1\n\n## $2\n\n")
      .replace(/([。！？!?；;])\s*(\d+[.)]\s+[^\n。！？!?；;]{2,28})(?=\s)/g, "$1\n\n$2\n\n");
  }

  function splitHeadingText(text) {
    const value = String(text || "").trim();
    const chinesePrefix = value.match(/^([一二三四五六七八九十]+、)([\s\S]+)$/);
    if (chinesePrefix) {
      const body = chinesePrefix[2].trim();
      const firstSpace = body.search(/\s/);
      if (firstSpace < 0) return { heading: value, rest: "" };
      const lead = body.slice(0, firstSpace).trim();
      const rest = body.slice(firstSpace).trim();
      const heading = `${chinesePrefix[1]}${lead}`.trim();
      if (/^[+＋/／、与和及-]/.test(rest) || (heading.includes("：") && rest.length <= 36 && !/[。！？!?；;]/.test(rest))) {
        return { heading: value, rest: "" };
      }
      if (heading.length <= 34) return { heading, rest };
    }
    const chineseNumbered = value.match(/^([一二三四五六七八九十]+、[^\s。！？!?；;]{2,28})(?:\s+([\s\S]+))?$/);
    if (chineseNumbered) return { heading: chineseNumbered[1].trim(), rest: (chineseNumbered[2] || "").trim() };
    const numericNumbered = value.match(/^(\d+[.)]\s+[^\s。！？!?；;]{2,28})(?:\s+([\s\S]+))?$/);
    if (numericNumbered) return { heading: numericNumbered[1].trim(), rest: (numericNumbered[2] || "").trim() };
    if (value.length > 48) {
      const sentence = value.match(/^([^。！？!?；;]{4,32})\s+([\s\S]+)$/);
      if (sentence) return { heading: sentence[1].trim(), rest: sentence[2].trim() };
    }
    return { heading: value, rest: "" };
  }

  global.WikiMarkdownDocumentFormatters = {
    formatMarkdownDocument,
    splitMarkdownDocumentBlocks,
    restoreMarkdownDocumentBreaks,
    splitHeadingText
  };
})(window);
