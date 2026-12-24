import MarkdownIt from "markdown-it";
import createDOMPurify from "dompurify";
import { protectMarkdownMath, restoreMarkdownMathHtml } from "./markdown-math-renderer.js";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: false
});
const STRONG_BOUNDARY_MARKER = "WIKI_STRONG_BOUNDARY";

const defaultLinkOpen = md.renderer.rules.link_open || function renderDefaultLinkOpen(tokens, index, options, _env, self) {
  return self.renderToken(tokens, index, options);
};

md.renderer.rules.link_open = function renderLinkOpen(tokens, index, options, env, self) {
  const token = tokens[index];
  const href = token.attrGet("href") || "";
  if (isLocalCompanyDetailHref(href)) {
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noopener noreferrer");
  }
  return defaultLinkOpen(tokens, index, options, env, self);
};

md.renderer.rules.table_open = () => "<div class=\"markdown-table-wrap\"><table class=\"markdown-table\">";
md.renderer.rules.table_close = () => "</table></div>";

const DOMPurify = createDOMPurify(window);

// Return inert nodes only for plain-text extraction. Links, media, embedded
// documents and all attributes are unnecessary in this path.
function parseTextFragment(source) {
  return DOMPurify.sanitize(source, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ["p", "div", "span", "br", "b", "i", "em", "strong", "li", "ul", "ol", "table", "tr", "td", "th", "pre", "code"],
    ALLOWED_ATTR: [],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false
  });
}

function renderMarkdownDocument(text) {
  const normalized = normalizeDirtyMarkdown(String(text || ""));
  const math = protectMarkdownMath(normalized);
  const html = stripStrongBoundaryMarkers(restoreMarkdownMathHtml(md.render(math.text), math.placeholders));
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, mathMl: true },
    ADD_ATTR: ["target", "rel", "role", "aria-label", "xmlns", "encoding", "stretchy", "mathvariant"]
  });
}

function isLocalCompanyDetailHref(href) {
  const value = String(href || "").trim();
  return /^\/?\?view=wiki&entry=/i.test(value) || /^\/?\?view=us&usCompany=/i.test(value);
}

function normalizeDirtyMarkdown(text) {
  return normalizeCjkStrongBoundaries(normalizeLooseTables(restoreMarkdownBreaks(text)))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeCjkStrongBoundaries(text) {
  const marker = `<!--${STRONG_BOUNDARY_MARKER}-->`;
  return String(text || "").replace(/\*\*[^*\r\n]+?\*\*/g, (strong) => `${marker}${strong}${marker}`);
}

function stripStrongBoundaryMarkers(html) {
  return String(html || "")
    .replaceAll(`&lt;!--${STRONG_BOUNDARY_MARKER}--&gt;`, "")
    .replaceAll(`<!--${STRONG_BOUNDARY_MARKER}-->`, "");
}

function restoreMarkdownBreaks(text) {
  return decodeHtmlEntities(String(text || ""))
    .replace(/\\n/g, "\n")
    .replace(/\r\n/g, "\n")
    .replace(/&lt;(?:br\s*\/?|\/\s*br\s*)&gt;/gi, "\n")
    .replace(/<(?:br\s*\/?|\/\s*br\s*)>/gi, "\n")
    .replace(/<\/\s*p\s*>/gi, "\n\n")
    .replace(/<\s*p[^>]*>/gi, "")
    .replace(/\s+#\s+/g, "\n\n# ")
    .replace(/([。！？!?])#\s+/g, "$1\n\n# ");
}

function decodeHtmlEntities(text) {
  return String(text || "").replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g, entity =>
    entity === "&nbsp;" ? " " : md.utils.unescapeAll(entity));
}

function normalizeLooseTables(text) {
  const lines = String(text || "").split("\n");
  const output = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] || "";
    const collected = collectLooseTable(lines, index);
    if (collected) {
      output.push(...collected.before);
      output.push(...formatLooseTable(collected));
      index = collected.endIndex;
      continue;
    }
    output.push(line);
  }
  return output.join("\n");
}

function collectLooseTable(lines, startIndex) {
  const line = String(lines[startIndex] || "");
  if ((line.match(/[|｜]/g) || []).length < 4) return null;
  const parts = [line.trim()];
  let endIndex = startIndex;
  let skippedBlank = false;
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const next = String(lines[index] || "").trim();
    if (!next) {
      const following = String(lines[index + 1] || "").trim();
      if (!skippedBlank && /[|｜]/.test(following) && !/^(#{1,6})\s+|^-{3,}$/.test(following)) {
        skippedBlank = true;
        continue;
      }
      break;
    }
    if (/^(#{1,6})\s+/.test(next) || /^-{3,}$/.test(next)) break;
    if (!/[|｜]/.test(next)) break;
    parts.push(next);
    endIndex = index;
  }
  const parsed = parseLooseTable(parts.join(" "));
  if (!parsed) return null;
  return { ...parsed, endIndex };
}

function parseLooseTable(text) {
  const value = String(text || "").trim();
  const pipeIndex = value.search(/[|｜]/);
  if (pipeIndex < 0) return null;
  const beforeText = value.slice(0, pipeIndex).trim();
  const tail = value.slice(pipeIndex);
  const cells = tail.split(/[|｜]/).map((cell) => cell.trim()).filter(Boolean);
  const before = [];
  if (beforeText) {
    const heading = splitPossibleHeading(beforeText);
    if (heading.tableCell) cells.unshift(heading.tableCell);
    else before.push(...heading.lines);
  }
  const rows = splitLooseTableRows(cells);
  if (rows.length < 2 || rows[0].length < 2) return null;
  return { before, rows };
}

function splitPossibleHeading(text) {
  const value = String(text || "").trim();
  const heading = value.match(/^([一二三四五六七八九十]+、[^\s。！？!?；;]{2,36})(?:\s+(.+))?$/);
  if (heading) {
    const lines = [`## ${heading[1].trim()}`];
    const rest = (heading[2] || "").trim();
    if (!rest) return { lines, tableCell: "" };
    if (rest.length <= 16 && !/[。！？!?；;]/.test(rest)) return { lines, tableCell: rest };
    lines.push(rest);
    return { lines, tableCell: "" };
  }
  if (value.length <= 16 && !/[。！？!?；;]/.test(value)) return { lines: [], tableCell: value };
  return { lines: [value], tableCell: "" };
}

function splitLooseTableRows(cells) {
  const explicitRows = splitLooseRowsBySeparator(cells);
  if (explicitRows.length >= 2) return explicitRows;
  const markerRows = splitLooseRowsByMarkers(cells);
  if (markerRows.length >= 2) return markerRows;
  const headerWidth = inferHeaderWidth(cells);
  if (!headerWidth) return [];
  const rows = [cells.slice(0, headerWidth)];
  let cursor = headerWidth;
  while (cursor < cells.length) {
    const row = cells.slice(cursor, cursor + headerWidth);
    if (row.length < headerWidth) {
      rows[rows.length - 1][headerWidth - 1] = `${rows[rows.length - 1][headerWidth - 1]} ${row.join(" ")}`.trim();
      break;
    }
    rows.push(row);
    cursor += headerWidth;
  }
  return rows;
}

function splitLooseRowsBySeparator(cells) {
  const separatorStart = cells.findIndex(isMarkdownTableSeparatorCell);
  if (separatorStart < 1) return [];
  let separatorEnd = separatorStart;
  while (separatorEnd < cells.length && isMarkdownTableSeparatorCell(cells[separatorEnd])) {
    separatorEnd += 1;
  }
  const width = separatorEnd - separatorStart;
  const header = cells.slice(separatorStart - width, separatorStart);
  if (width < 2 || header.length !== width) return [];
  const rows = [header];
  let cursor = separatorEnd;
  while (cursor < cells.length) {
    const row = cells.slice(cursor, cursor + width);
    if (row.length < width) {
      if (rows.length > 1) {
        rows[rows.length - 1][width - 1] = `${rows[rows.length - 1][width - 1]} ${row.join(" ")}`.trim();
      }
      break;
    }
    rows.push(row);
    cursor += width;
  }
  return rows;
}

function isMarkdownTableSeparatorCell(cell) {
  return /^:?-{3,}:?$/.test(String(cell || "").trim());
}

function splitLooseRowsByMarkers(cells) {
  const markerIndexes = [];
  cells.forEach((cell, index) => {
    if (isLikelyRowMarker(cell)) markerIndexes.push(index);
  });
  if (markerIndexes.length < 2) return [];
  const firstMarker = markerIndexes[0];
  const header = cells.slice(0, firstMarker);
  if (header.length < 2) return [];
  const rows = [header];
  markerIndexes.forEach((start, markerPosition) => {
    const end = markerPosition + 1 < markerIndexes.length ? markerIndexes[markerPosition + 1] : cells.length;
    const row = cells.slice(start, end);
    if (row.length < 2) return;
    rows.push([row[0], row.slice(1).join("； ")]);
  });
  return rows;
}

function isLikelyRowMarker(cell) {
  return /^(?:Strengths|Weaknesses|Opportunities|Threats)\b/i.test(cell) ||
    /^(?:优势|劣势|机会|威胁|风险|建议|结论)\b/.test(cell);
}

function inferHeaderWidth(cells) {
  const knownHeader = /^(?:分析|维度|内容|业务|价值|指标|数据|时间|年份|轮次|投资方|融资金额|估值|项目|说明|阶段|市场|服务|国家|类型|公司|名称)$/;
  for (const width of [3, 4, 5, 2, 6]) {
    if (cells.length < width * 2) continue;
    const head = cells.slice(0, width);
    const headerHits = head.filter((cell) => knownHeader.test(cell)).length;
    if (headerHits >= Math.min(2, width)) return width;
  }
  return 0;
}

function formatLooseTable({ rows }) {
  const header = rows[0];
  const separator = header.map(() => "---");
  return [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...rows.slice(1).map((row) => `| ${row.join(" | ")} |`)
  ];
}

window.WikiMarkdownRenderer = {
  parseTextFragment,
  renderMarkdownDocument,
  normalizeDirtyMarkdown
};
