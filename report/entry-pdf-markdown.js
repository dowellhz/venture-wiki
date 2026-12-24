const { normalizeCompactMarkdownTables } = require("../text/markdown-table-normalizer.js");
const { selectFinalReportBody } = require("./markdown-report-normalization-service.js");

function normalizePdfMarkdown(markdown) {
  return normalizeLooseTables(normalizeCompactMarkdownTables(restoreMarkdownBreaks(selectFinalReportBody(markdown))))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function restoreMarkdownBreaks(text) {
  return String(text || "")
    .replace(/\\n/g, "\n")
    .replace(/\r/g, "")
    .replace(/&lt;(?:br\s*\/?|\/\s*br\s*)&gt;/gi, "\n")
    .replace(/<(?:br\s*\/?|\/\s*br\s*)>/gi, "\n")
    .replace(/<\/\s*p\s*>/gi, "\n\n")
    .replace(/<\s*p[^>]*>/gi, "")
    .split("\n")
    .reduce((lines, line) => {
      const previous = lines[lines.length - 1] || "";
      if (/^#{1,6}\s*$/.test(previous.trim()) && line.trim()) {
        lines[lines.length - 1] = `${previous.trim()} ${line.trim()}`;
      } else {
        lines.push(line);
      }
      return lines;
    }, [])
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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
      if (rows.length > 1) rows[rows.length - 1][width - 1] = `${rows[rows.length - 1][width - 1]} ${row.join(" ")}`.trim();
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
    if (row.length >= 2) rows.push([row[0], row.slice(1).join("； ")]);
  });
  return rows;
}

function isLikelyRowMarker(cell) {
  return /^(?:Strengths|Weaknesses|Opportunities|Threats)\b/i.test(cell) ||
    /^(?:优势|劣势|机会|威胁|风险|建议|结论)\b/.test(cell);
}

function inferHeaderWidth(cells) {
  const knownHeader = /^(?:分析|维度|内容|业务|价值|指标|数据|数据来源|时间|年份|轮次|投资方|融资金额|估值|项目|说明|阶段|市场|服务|国家|类型|公司|名称|技术|落地案例|规模)$/;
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

function splitMarkdownBlocks(markdown) {
  const lines = String(markdown || "").replace(/\r/g, "").split("\n");
  const blocks = [];
  let buffer = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isTableStart(lines, index)) {
      flushText(blocks, buffer);
      buffer = [];
      const tableLines = [line, lines[index + 1]];
      index += 2;
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) {
        tableLines.push(lines[index]);
        index += 1;
      }
      index -= 1;
      blocks.push({ type: "table", rows: parseMarkdownTable(tableLines) });
      continue;
    }
    buffer.push(line);
  }
  flushText(blocks, buffer);
  return blocks;
}

function flushText(blocks, lines) {
  const text = lines.join("\n").trim();
  if (text) blocks.push({ type: "text", text });
}

function isTableStart(lines, index) {
  return /^\s*\|.*\|\s*$/.test(lines[index] || "") &&
    /^\s*\|[\s:|-]+\|\s*$/.test(lines[index + 1] || "");
}

function parseMarkdownTable(lines) {
  return lines
    .filter((_line, index) => index !== 1)
    .map((line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cleanInlineMarkdown(cell.trim())));
}

function cleanInlineMarkdown(value) {
  return String(value || "")
    .replace(/^>\s?/gm, "")
    .replace(/[🐻🐂]\s*/gu, "")
    .replace(/\*\*([\s\S]*?)\*\*/g, "$1")
    .replace(/__([\s\S]*?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)]\([^)]+\)/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/__/g, "")
    .trim();
}

function cleanText(value) {
  return normalizeInlineEnumerations(String(value || "").replace(/\r/g, ""))
    .replace(/\s*(?:\[(?:S|R)\d+]\s*)+/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([。；;，,、])/g, "$1")
    .trim();
}

function normalizeInlineEnumerations(value) {
  return String(value || "")
    .replace(/([。；;]\s*)(?=(?:\d{1,2}|[一二三四五六七八九十])(?:[）)、.．]))/g, "$1\n")
    .replace(/(\s+)(?=(?:\d{1,2}|[一二三四五六七八九十])(?:[）)、.．])\s*[\u4e00-\u9fa5A-Za-z])/g, "\n")
    .replace(/([。；;]\s*)(?=\([ivxlcdm]+\))/gi, "$1\n");
}

module.exports = {
  normalizePdfMarkdown,
  splitMarkdownBlocks,
  cleanInlineMarkdown,
  cleanText
};
