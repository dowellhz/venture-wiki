(function initWikiMarkdownTableFormatters(global) {
  const inline = global.WikiMarkdownInlineFormatters || {};
  const { tableCell = (value) => String(value || ""), formatInlineMarkdown = (value) => String(value || "") } = inline;

  function collectMarkdownTableLines(lines, startIndex) {
    const first = (lines[startIndex] || "").trim();
    if (!isMarkdownTableLine(first)) return null;

    const tableLines = [first];
    let cursor = startIndex + 1;
    let lastTableIndex = startIndex;
    while (cursor < lines.length) {
      const next = (lines[cursor] || "").trim();
      if (!next) {
        const nextNonBlankIndex = findNextNonBlankLineIndex(lines, cursor + 1);
        if (nextNonBlankIndex >= 0 && isMarkdownTableLine((lines[nextNonBlankIndex] || "").trim())) {
          cursor = nextNonBlankIndex;
          continue;
        }
        break;
      }
      if (!isMarkdownTableLine(next)) break;
      if (shouldStartNewMarkdownTable(tableLines, lines, cursor)) break;
      tableLines.push(next);
      lastTableIndex = cursor;
      cursor += 1;
    }

    if (tableLines.length < 2) return null;
    return { lines: tableLines, endIndex: lastTableIndex };
  }

  function shouldStartNewMarkdownTable(tableLines, lines, cursor) {
    if (!Array.isArray(tableLines) || tableLines.length < 3) return false;
    const current = (lines[cursor] || "").trim();
    const nextNonBlankIndex = findNextNonBlankLineIndex(lines, cursor + 1);
    if (nextNonBlankIndex < 0) return false;
    const next = (lines[nextNonBlankIndex] || "").trim();
    if (!isMarkdownTableLine(current) || !isMarkdownSeparatorLine(next)) return false;
    const firstColumnCount = parseTableCells(tableLines[0]).length;
    const currentColumnCount = parseTableCells(current).length;
    const separatorColumnCount = parseTableCells(next).length;
    if (currentColumnCount < 2 || firstColumnCount !== currentColumnCount || currentColumnCount !== separatorColumnCount) return false;
    return isLikelyMarkdownTableHeader(current);
  }

  function isMarkdownSeparatorLine(line) {
    return /^\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(String(line || "").trim());
  }

  function isLikelyMarkdownTableHeader(line) {
    const cells = parseTableCells(line);
    if (cells.length < 2) return false;
    const headerKeywords = /^(?:指标|经营指标|财务指标|项目|年份|年度|时间|期间|轮次|投资方|金额|估值|数据|类型|名称|说明|类别|口径|单位)$/;
    const keywordCount = cells.filter((cell) => headerKeywords.test(cell)).length;
    const shortCellCount = cells.filter((cell) => cell.length > 0 && cell.length <= 24 && !/^\d[\d,.%()（）-]*$/.test(cell)).length;
    return keywordCount >= 1 || shortCellCount >= Math.max(2, Math.ceil(cells.length * 0.6));
  }

  function findNextNonBlankLineIndex(lines, startIndex) {
    for (let index = startIndex; index < lines.length; index += 1) {
      if ((lines[index] || "").trim()) return index;
    }
    return -1;
  }

  function splitLoosePipeTableLine(line) {
    const value = String(line || "").trim();
    if ((value.match(/[|｜]/g) || []).length < 6) return [];
    const tableStart = value.search(/[|｜]/);
    if (tableStart < 0) return [];
    let before = value.slice(0, tableStart).trim();
    const tail = value.slice(tableStart);
    const cells = tail.split(/[|｜]/).map((cell) => cell.trim()).filter(Boolean);
    if (before && before.length <= 16 && !/[。！？!?；;]/.test(before)) {
      cells.unshift(before);
      before = "";
    }
    const columnCount = inferLooseTableColumnCount(cells);
    if (!columnCount) return [];
    const tableCellCount = Math.floor(cells.length / columnCount) * columnCount;
    if (tableCellCount < columnCount * 2) return [];
    const tableCells = cells.slice(0, tableCellCount);
    const extra = cells.slice(tableCellCount).join(" | ").trim();
    const rows = [];
    for (let index = 0; index < tableCells.length; index += columnCount) {
      rows.push(`| ${tableCells.slice(index, index + columnCount).join(" | ")} |`);
    }
    const blocks = before ? [{ type: "paragraph", lines: [before] }] : [];
    blocks.push({ type: "table", lines: normalizeMarkdownTableLines(rows) });
    if (extra) blocks.push({ type: "paragraph", lines: [extra] });
    return blocks;
  }

  function collectLoosePipeTableSource(lines, startIndex) {
    const parts = [(lines[startIndex] || "").trim()];
    let endIndex = startIndex;
    for (let index = startIndex + 1; index < lines.length; index += 1) {
      const line = (lines[index] || "").trim();
      if (!line || /^(#{1,6})\s+/.test(line) || /^-{3,}$/.test(line) || !/[|｜]/.test(line)) break;
      parts.push(line);
      endIndex = index;
    }
    return { text: parts.join(" "), endIndex };
  }

  function inferLooseTableColumnCount(cells) {
    const knownHeader = /^(?:业务|内容|价值|指标|数据|时间|年份|轮次|投资方|融资金额|估值|项目|说明|阶段|市场|服务|国家|类型|公司|名称)$/;
    for (const count of [3, 4, 5, 2, 6]) {
      if (cells.length < count * 2) continue;
      const head = cells.slice(0, count);
      const headerLike = head.filter((cell) => cell.length <= 16 && knownHeader.test(cell)).length;
      const shortHead = head.every((cell) => cell.length > 0 && cell.length <= 20);
      if ((headerLike >= Math.min(2, count) || shortHead) && Math.floor(cells.length / count) >= 2) return count;
    }
    return 0;
  }

  function normalizeMarkdownTableLines(lines) {
    if (lines.length >= 2 && /^\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(lines[1])) return lines;
    const columnCount = parseTableCells(lines[0]).length;
    const separator = `| ${Array.from({ length: columnCount }).map(() => "---").join(" | ")} |`;
    return [lines[0], separator, ...lines.slice(1)];
  }

  function extractMarkdownTableBlocks(text) {
    const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
    const tables = [];
    for (let index = 0; index < lines.length; index += 1) {
      const table = collectMarkdownTableLines(lines, index);
      if (!table) continue;
      tables.push(normalizeMarkdownTableLines(table.lines));
      index = table.endIndex;
    }
    return tables;
  }

  function isMarkdownTableBlock(value) {
    const lines = String(value || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
    return lines.length >= 2 && isMarkdownTableLine(lines[0]) && /^\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(lines[1]);
  }

  function isMarkdownTableLine(value) {
    const text = String(value || "").trim();
    return /^\|.+\|$/.test(text) && text.split("|").length >= 4;
  }

  function isCompactMarkdownTableBlock(value) {
    const text = String(value || "").trim();
    if (!/^\|.+\|/.test(text) || !/\|\|/.test(text) || text.split("|").length < 10) return false;
    const head = parseTableCells(text.split(/\s*\|\|\s*/)[0] || "");
    return head.length >= 2 && head.some((cell) => /年份|年度|时间|指标|数据|营收|收入|净利润|金额|轮次|投资方/.test(cell));
  }

  function extractCompactMarkdownTable(value) {
    const text = String(value || "");
    const start = text.search(/\|\s*(?:年份|年度|时间|指标|数据|营收|收入|净利润|金额|轮次|投资方)\s*\|/);
    if (start < 0) return null;
    const tail = text.slice(start);
    if (!/\|\|/.test(tail)) return null;
    const endMatch = tail.match(/(?:\|\|[^。；;\n]*){1,}(?:[。；;]|$)/);
    const raw = endMatch ? tail.slice(0, endMatch.index + endMatch[0].length) : tail;
    const cleaned = raw.replace(/[。；;]\s*$/, "").trim();
    return isCompactMarkdownTableBlock(cleaned) ? { index: start, text: cleaned } : null;
  }

  function formatMarkdownTable(lines) {
    const tableGroups = splitEmbeddedMarkdownTables(lines);
    if (tableGroups.length > 1) return tableGroups.map((group) => formatSingleMarkdownTable(group)).join("");
    return formatSingleMarkdownTable(lines);
  }

  function splitEmbeddedMarkdownTables(lines) {
    const source = Array.isArray(lines) ? lines.map((line) => String(line || "").trim()).filter(Boolean) : [];
    if (source.length < 4) return [source];
    const groups = [];
    let current = [];
    for (let index = 0; index < source.length; index += 1) {
      const line = source[index];
      const next = source[index + 1] || "";
      if (current.length >= 3 && isMarkdownTableLine(line) && isMarkdownSeparatorLine(next) && isLikelyMarkdownTableHeader(line)) {
        groups.push(current);
        current = [line];
        continue;
      }
      current.push(line);
    }
    if (current.length) groups.push(current);
    return groups.length ? groups : [source];
  }

  function formatSingleMarkdownTable(lines) {
    const rows = lines
      .filter((_line, index) => index !== 1)
      .filter((line) => !isMarkdownSeparatorLine(line))
      .map((line) => line.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));
    if (!rows.length) return "";
    const [head, ...body] = rows;
    return `<div class="markdown-table-wrap"><table class="markdown-table">
      <thead><tr>${head.map((cell) => `<th>${formatInlineMarkdown(cell)}</th>`).join("")}</tr></thead>
      <tbody>${body.map((row) => `<tr>${head.map((_cell, index) => `<td>${formatInlineMarkdown(row[index] || "")}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`;
  }

  function formatCompactMarkdownTable(block, options = {}) {
    const segments = String(block || "").split(/\s*\|\|\s*/).map((segment) => segment.trim()).filter(Boolean);
    if (!segments.length) return `<p>${formatInlineMarkdown(block)}</p>`;
    const head = parseTableCells(segments[0]);
    if (head.length < 2) return `<p>${formatInlineMarkdown(block)}</p>`;

    const rows = [];
    const extras = [];
    for (const segment of segments.slice(1)) {
      const cells = parseTableCells(segment);
      if (cells.length < head.length) {
        if (segment && !/^[-\s|]+$/.test(segment)) extras.push(segment);
        continue;
      }
      rows.push(cells.slice(0, head.length));
      const tail = cells.slice(head.length).join(" | ").trim();
      if (tail && tail !== "-") extras.push(tail);
    }

    const table = `<div class="markdown-table-wrap"><table class="markdown-table">
      <thead><tr>${head.map((cell) => `<th>${formatInlineMarkdown(cell)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${head.map((_cell, index) => `<td>${formatInlineMarkdown(row[index] || "")}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`;
    const notes = options.tableOnly ? "" : extras.map((extra) => `<p>${formatInlineMarkdown(extra)}</p>`).join("");
    return `${table}${notes}`;
  }

  function parseTableCells(line) {
    return String(line || "")
      .trim()
      .replace(/^[|｜]/, "")
      .replace(/[|｜]$/, "")
      .split(/[|｜]/)
      .map((cell) => cell.trim())
      .filter((cell, index, cells) => cell || index < cells.length);
  }

  global.WikiMarkdownTableFormatters = {
    collectMarkdownTableLines,
    shouldStartNewMarkdownTable,
    isMarkdownSeparatorLine,
    isLikelyMarkdownTableHeader,
    findNextNonBlankLineIndex,
    splitLoosePipeTableLine,
    collectLoosePipeTableSource,
    inferLooseTableColumnCount,
    normalizeMarkdownTableLines,
    extractMarkdownTableBlocks,
    isMarkdownTableBlock,
    isMarkdownTableLine,
    isCompactMarkdownTableBlock,
    extractCompactMarkdownTable,
    formatMarkdownTable,
    splitEmbeddedMarkdownTables,
    formatSingleMarkdownTable,
    formatCompactMarkdownTable,
    parseTableCells,
    tableCell
  };
})(window);
