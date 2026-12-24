(function initWikiHtmlTextFormatters(global) {
  function formatCitations(text) {
    return String(text || "")
      .replace(/[（(]\s*(?:\[(?:S|R)\d+]\s*)+[）)]/g, "")
      .replace(/([（(])\s*(?:\[(?:S|R)\d+]\s*)+[，,；;、:：]\s*/g, "$1")
      .replace(/\s*\[(?:S|R)\d+]\s*/g, " ")
      .replace(/[（(]\s*[）)]/g, "")
      .replace(/\s+([）)])/g, "$1")
      .replace(/\s+([。；;，,、])/g, "$1");
  }

  function excerpt(text, length) {
    const value = String(text || "");
    return value.slice(0, length) + (value.length > length ? "..." : "");
  }

  function normalizeDisplayText(text) {
    const value = String(text || "");
    if (!global.WikiTextCleaning?.cleanDisplayText) return value.trim();
    if (global.WikiMarkdownFormatters?.isCompactMarkdownTableBlock?.(value)) return value.trim();
    if (!value.split(/\n+/).some((line) => global.WikiMarkdownFormatters?.isMarkdownTableLine?.(line))) {
      return global.WikiTextCleaning.cleanDisplayText(value);
    }
    return value
      .split(/\n+/)
      .map((line) => {
        const trimmed = line.trim();
        return global.WikiMarkdownFormatters?.isMarkdownTableLine?.(trimmed) ? trimmed : global.WikiTextCleaning.cleanDisplayText(trimmed);
      })
      .filter(Boolean)
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function splitDisplayBlock(block) {
    if (!block) return [];
    const markdown = global.WikiMarkdownFormatters || {};
    if (markdown.isMarkdownTableBlock?.(block) || markdown.isCompactMarkdownTableBlock?.(block)) return [block];
    if (/^[-*]\s+/m.test(block) || /^#{1,6}\s+/.test(block) || /^>\s?/.test(block)) return [block];
    if (block.length <= 240) return [block];
    const sentences = block.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [block];
    const paragraphs = [];
    let current = "";
    for (const sentence of sentences) {
      const next = `${current}${sentence}`.trim();
      if (current && next.length > 220) {
        paragraphs.push(current.trim());
        current = sentence.trim();
      } else {
        current = next;
      }
    }
    if (current) paragraphs.push(current.trim());
    return paragraphs;
  }

  function formatEditorText(text, options = {}) {
    const normalized = normalizeDisplayText(restoreMarkdownBreaks(text))
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*+/g, "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)]\((https?:\/\/[^)]+)\)/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const lines = normalized.split(/\n+/).map((line) => normalizeEditorLine(line, options)).filter(Boolean);
    if (options.singleLine) return lines.join(" ");
    return buildEditorParagraphs(lines).join("\n\n");
  }

  function normalizeEditorLine(line, options = {}) {
    return String(line || "")
      .replace(/^#{1,6}\s*/, "")
      .replace(/^[-*]\s*/, "")
      .replace(/^>\s*/, "")
      .replace(options.preserveNumberedHeadings ? /^$/ : /^\d+\.\s*/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildEditorParagraphs(lines) {
    const paragraphs = [];
    let current = "";
    for (const line of lines) {
      if (isShortEditorHeading(line)) {
        if (current) {
          paragraphs.push(current.trim());
          current = "";
        }
        paragraphs.push(line);
        continue;
      }
      const next = `${current}${current ? " " : ""}${line}`.trim();
      if (current && next.length > 420) {
        paragraphs.push(current.trim());
        current = line;
      } else {
        current = next;
      }
    }
    if (current) paragraphs.push(current.trim());
    return paragraphs;
  }

  function isShortEditorHeading(line) {
    return line.length <= 28 && !/[。！？!?；;，,]/.test(line) && /[\u4e00-\u9fa5A-Za-z]/.test(line);
  }

  function restoreMarkdownBreaks(text) {
    return stripNoiseTokens(decodeHtmlEntitiesDeep(String(text || "")))
      .replace(/\\([_+\-.])/g, "$1")
      .replace(/\\n/g, "\n")
      .replace(/\r\n/g, "\n")
      .replace(/&lt;br\s*\/?&gt;/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/\s*p\s*>/gi, "\n\n")
      .replace(/<\s*p[^>]*>/gi, "")
      .replace(/!\[[^\]]*]\([^)]+\)/g, "")
      .replace(/\s+>>>\s*/g, "\n")
      .replace(/\s+>>\s*/g, "\n")
      .replace(/\s+>\s*/g, "\n")
      .replace(/([。！？!?；;])\s*-\s+/g, "$1\n- ")
      .replace(/\s+-\s+(?=\*\*[\u4e00-\u9fa5A-Za-z0-9]|[\u4e00-\u9fa5]{2,}|[A-Z][A-Za-z]{2,})/g, "\n- ")
      .replace(/\s+-\s+\*\*/g, "\n- **")
      .replace(/\s+#\s+/g, "\n\n# ")
      .replace(/([。！？!?])#\s+/g, "$1\n\n# ")
      .replace(/([。！？!?；;：:])\s*(?=(?:\d{1,2}[.、]|[一二三四五六七八九十]+、)\s*[\u4e00-\u9fa5A-Za-z])/g, "$1\n")
      .replace(/\s+(?=(?:\d{1,2}[.、]|[一二三四五六七八九十]+、)\s*[\u4e00-\u9fa5A-Za-z])/g, "\n")
      .replace(/([。！？!?；;])\s*([^。！？!?；;\n]{2,24}(?:包括|如下)[:：])\s*(?=\((?:i|ii|iii|iv|v|vi|vii|viii|ix|x)\)\s*)/gi, "$1\n$2\n")
      .replace(/([：:；;。])\s*(?=\((?:i|ii|iii|iv|v|vi|vii|viii|ix|x)\)\s*)/gi, "$1\n")
      .replace(/\s+(?=\((?:i|ii|iii|iv|v|vi|vii|viii|ix|x)\)\s*)/gi, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function decodeHtmlEntitiesDeep(text) {
    let value = String(text || "");
    for (let index = 0; index < 3; index += 1) {
      const next = decodeHtmlEntities(value);
      if (next === value) break;
      value = next;
    }
    return value;
  }

  function decodeHtmlEntities(text) {
    return String(text || "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;/g, "'");
  }

  function stripNoiseTokens(text) {
    return String(text || "")
      .replace(/\b(?:code|token|state|session|auth|access_token|refresh_token)=[A-Za-z0-9._~+/=-]{24,}\)?/gi, " ")
      .replace(/\b[A-Za-z0-9+/]{80,}={0,2}\b/g, " ")
      .replace(/[?&](?:code|token|state|session|auth|access_token|refresh_token)=[^\s)]+/gi, " ");
  }

  function splitIntroParagraphs(text) {
    const normalized = String(text || "").replace(/\r\n/g, "\n").trim();
    if (!normalized) return [];
    const explicit = normalized.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
    if (explicit.length > 1) return explicit;
    const lines = normalized.split(/\n+/).map((part) => part.trim()).filter(Boolean);
    if (lines.length > 1) return lines;
    if (normalized.length <= 260) return [normalized];

    const sentences = normalized.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [normalized];
    const paragraphs = [];
    let current = "";
    sentences.forEach((sentence) => {
      const next = `${current}${sentence}`.trim();
      if (current && next.length > 260) {
        paragraphs.push(current.trim());
        current = sentence;
      } else {
        current = next;
      }
    });
    if (current.trim()) paragraphs.push(current.trim());
    return paragraphs;
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function normalizeHttpUrl(value = "") {
    const text = String(value || "").trim().replace(/[).,，。；;]+$/g, "");
    if (/^https?:\/\//i.test(text)) return text;
    if (/^(?:www\.)?[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(text)) return `https://${text}`;
    return "";
  }

  global.WikiHtmlTextFormatters = {
    formatCitations,
    excerpt,
    normalizeDisplayText,
    splitDisplayBlock,
    formatEditorText,
    normalizeEditorLine,
    buildEditorParagraphs,
    isShortEditorHeading,
    restoreMarkdownBreaks,
    decodeHtmlEntitiesDeep,
    decodeHtmlEntities,
    stripNoiseTokens,
    splitIntroParagraphs,
    escapeHtml,
    normalizeHttpUrl
  };
})(window);
