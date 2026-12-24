(function initWikiFinancialTableParser(global) {
  const markdown = global.WikiMarkdownFormatters || {};
  const repair = global.WikiFinancialTableRepair || {};
  const {
    isMarkdownTableLine, parseTableCells, tableCell, normalizeMarkdownTableLines,
    isMarkdownSeparatorLine
  } = markdown;
  const {
    takeFinancialTableContinuation = () => ({ cells: [], rest: "" }),
    repairWrappedFinancialTableRows,
    splitFinancialMixedTableBlock,
    isMarkdownSeparatorCell = () => false
  } = repair;

  function parseFinancialPipeTableStream(text) {
    const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
    const tables = [];
    let table = null;
    let flatMode = false;
    let buffer = [];

    const flush = () => {
      if (flatMode && table) drainFlatBuffer();
      const normalized = normalizeFinancialStreamTable(table);
      if (normalized) tables.push(normalized);
      table = null;
      flatMode = false;
      buffer = [];
    };

    const drainFlatBuffer = () => {
      if (!table?.headers?.length) return;
      const width = table.headers.length;
      while (buffer.length >= width) {
        table.rows.push(buffer.slice(0, width));
        buffer = buffer.slice(width);
      }
    };

    for (let index = 0; index < lines.length; index += 1) {
      const trimmed = String(lines[index] || "").trim();
      if (!isMarkdownTableLine(trimmed)) {
        if (flatMode && table && buffer.length) {
          const continuation = takeFinancialTableContinuation(trimmed, table.headers.length - buffer.length);
          if (continuation.cells.length) {
            buffer.push(...continuation.cells);
            drainFlatBuffer();
          }
        }
        continue;
      }
      const cells = parseTableCells(trimmed).map(tableCell).filter(Boolean);
      if (!cells.length) continue;
      const markerIndex = cells.findIndex(isFinancialStreamTableTitleCell);
      if (markerIndex >= 0 && cells.length - markerIndex - 1 >= 2) {
        if (markerIndex > 0) {
          const prefix = cells.slice(0, markerIndex).filter((cell) => !isMarkdownSeparatorCell(cell));
          if (flatMode && table) {
            buffer.push(...prefix);
            drainFlatBuffer();
          } else if (table?.headers?.length && table.rows.length) {
            const last = table.rows[table.rows.length - 1];
            const room = table.headers.length - last.length;
            if (room > 0) last.push(...prefix.slice(0, room));
          }
        }
        flush();
        table = {
          title: stripFinancialStreamTableTitleCell(cells[markerIndex]),
          headers: cells.slice(markerIndex + 1).filter((cell) => !isMarkdownSeparatorCell(cell)),
          rows: []
        };
        flatMode = true;
        buffer = [];
        continue;
      }
      if (flatMode && table) {
        const nonSeparatorCells = cells.filter((cell) => cell && !isMarkdownSeparatorCell(cell));
        if (!table.rows.length && !buffer.length && nonSeparatorCells.length && nonSeparatorCells.every(looksLikeFinancialHeaderContinuation)) {
          table.headers.push(...nonSeparatorCells);
          continue;
        }
        if (!table.rows.length && !buffer.length && cells.some(isMarkdownSeparatorCell) && nonSeparatorCells.length && nonSeparatorCells.every(looksLikeFinancialHeaderContinuation)) {
          table.headers.push(...nonSeparatorCells);
          continue;
        }
        buffer.push(...nonSeparatorCells);
        drainFlatBuffer();
        continue;
      }
      if (isMarkdownSeparatorLine(trimmed)) continue;
      if (!table) {
        table = { title: "", headers: cells, rows: [] };
        continue;
      }
      if (looksLikeFinancialHeaderRow(cells, table) && table.rows.length) {
        flush();
        table = { title: "", headers: cells, rows: [] };
        continue;
      }
      let rowCells = cells;
      if (table.headers?.length && rowCells.length < table.headers.length && index + 1 < lines.length) {
        const continuation = takeFinancialTableContinuation(lines[index + 1], table.headers.length - rowCells.length);
        if (continuation.cells.length) {
          rowCells = [...rowCells, ...continuation.cells];
          lines[index + 1] = continuation.rest;
        }
      }
      table.rows.push(rowCells);
    }
    flush();
    return tables;
  }

  function normalizeFinancialStreamTable(table) {
    if (!table?.headers?.length || !Array.isArray(table.rows) || !table.rows.length) return null;
    const headers = table.headers.map(tableCell).filter(Boolean);
    if (headers.length < 2) return null;
    const titleHeader = splitFinancialTitleHeaderTable(table.title || "", headers, table.rows);
    if (titleHeader) return titleHeader;
    const continuedHeader = splitFinancialContinuedHeaderTable(table.title || "", headers, table.rows);
    if (continuedHeader) return continuedHeader;
    const rows = table.rows
      .map((row) => normalizeStructuredTableRow(row.map(tableCell), headers.length))
      .filter((row) => row.some((cell) => cell && cell !== "-"));
    if (!rows.length) return null;
    return { title: table.title || "", headers, rows };
  }

  function isFinancialStreamTableTitleCell(value) {
    const raw = String(value || "").trim();
    const text = parseFinancialStreamTableTitleCell(raw) || raw.replace(/[：:]\s*$/, "").trim();
    if (text.length < 2 || text.length > 40) return false;
    if (/^按[^：:]{1,30}划分[^：:]{0,24}$/.test(text)) return true;
    if (/^(?:主营业务收入按产品分类|经营指标|研发与销售费用|客户及合同指标|收入与利润|收入与成本|收入明细|财务指标|经营数据|经营活动现金流净额|毛利率（按产品类别）)$/.test(text)) return true;
    return /[：:]$/.test(raw) && /(收入|利润|毛利|研发|销售|费用|经营|现金流|资产负债|客户|合同|解决方案|产品|业务|财务|指标|明细)/.test(text);
  }

  function stripFinancialStreamTableTitleCell(value) {
    const raw = String(value || "").trim();
    return (parseFinancialStreamTableTitleCell(raw) || raw.replace(/[：:]\s*$/, "")).trim();
  }

  function parseFinancialStreamTableTitleCell(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const text = raw.replace(/[：:]\s*$/, "").trim();
    if (looksLikeStandaloneFinancialTitle(text)) return text;
    const noteMatch = text.match(/(?:^|[。；;]\s*)(按[^。；;：:]{1,30}划分[^。；;：:]{0,24}|主营业务收入按产品分类|经营指标|研发与销售费用|客户及合同指标|收入与利润|收入与成本|收入明细|财务指标|经营数据|经营活动现金流净额|毛利率（按产品类别）)$/);
    return noteMatch ? noteMatch[1].trim() : "";
  }

  function looksLikeStandaloneFinancialTitle(text) {
    if (String(text || "").length > 40) return false;
    return /^按[^：:]{1,30}划分[^：:]{0,24}$/.test(text)
      || /^(?:主营业务收入按产品分类|经营指标|研发与销售费用|客户及合同指标|收入与利润|收入与成本|收入明细|财务指标|经营数据|经营活动现金流净额|毛利率（按产品类别）)$/.test(text);
  }

  function splitFinancialTitleHeaderTable(title, headers, sourceRows) {
    const markerIndex = headers.findIndex(isFinancialStreamTableTitleCell);
    if (markerIndex < 0) return null;
    let nextTitle = stripFinancialStreamTableTitleCell(headers[markerIndex]);
    if (title && title !== nextTitle) nextTitle = title;
    const nextHeaders = headers.slice(markerIndex + 1).filter((cell) => !isMarkdownSeparatorCell(cell));
    if (nextHeaders.length < 2) return null;
    const rows = (sourceRows || []).map((row) => row.map(tableCell));
    while (rows.length) {
      const row = rows[0];
      const values = row.filter((cell) => cell && !isMarkdownSeparatorCell(cell));
      const hasSeparator = row.some(isMarkdownSeparatorCell);
      if (values.length && hasSeparator && values.every(looksLikeFinancialHeaderContinuation)) {
        nextHeaders.push(...values);
        rows.shift();
        continue;
      }
      break;
    }
    const bodyCells = rows.flatMap((row) => row.filter((cell) => cell && !isMarkdownSeparatorCell(cell)));
    const groupedRows = [];
    const width = nextHeaders.length;
    for (let index = 0; index + width <= bodyCells.length; index += width) {
      groupedRows.push(bodyCells.slice(index, index + width));
    }
    if (!groupedRows.length) return null;
    return {
      title: nextTitle,
      headers: nextHeaders,
      rows: groupedRows.filter((row) => row.some((cell) => cell && cell !== "-"))
    };
  }

  function splitFinancialContinuedHeaderTable(title, headers, sourceRows) {
    if (!title || !Array.isArray(sourceRows) || !sourceRows.length) return null;
    const rows = sourceRows.map((row) => row.map(tableCell));
    const first = rows[0];
    const firstValues = first.filter((cell) => cell && !isMarkdownSeparatorCell(cell));
    const hasSeparator = first.some(isMarkdownSeparatorCell);
    if (!firstValues.length || !hasSeparator || !firstValues.every(looksLikeFinancialHeaderContinuation)) return null;
    const nextHeaders = [...headers, ...firstValues];
    const bodyCells = rows.slice(1).flatMap((row) => row.filter((cell) => cell && !isMarkdownSeparatorCell(cell)));
    const groupedRows = [];
    const width = nextHeaders.length;
    for (let index = 0; index + width <= bodyCells.length; index += width) {
      groupedRows.push(bodyCells.slice(index, index + width));
    }
    if (!groupedRows.length) return null;
    return {
      title,
      headers: nextHeaders,
      rows: groupedRows.filter((row) => row.some((cell) => cell && cell !== "-"))
    };
  }

  function looksLikeFinancialHeaderContinuation(value) {
    return /(?:19|20)\d{2}|截至|前\d+月|前九个月|期间|年度|月|年/.test(String(value || ""));
  }

  function looksLikeFinancialHeaderRow(cells, table) {
    if (!Array.isArray(cells) || cells.length < 2 || !table) return false;
    return cells.some((cell) => /指标|项目|产品|年份|年度|收入|营收/.test(cell))
      && cells.some((cell) => /\d{4}年|截至|前\d+月|前九个月|期间/.test(cell));
  }

  function markdownLinesToStructuredTable(block) {
    const title = typeof block?.title === "string" ? block.title : "";
    const lines = Array.isArray(block?.lines) ? block.lines : Array.isArray(block) ? block : [];
    const cleanLines = normalizeMarkdownTableLines(lines.map((line) => String(line || "").trim()).filter(Boolean));
    if (cleanLines.length < 3) return null;
    const headers = parseTableCells(cleanLines[0]).map(tableCell);
    if (headers.length < 2) return null;
    const rows = cleanLines.slice(2)
      .map(parseTableCells)
      .map((cells) => cells.map(tableCell))
      .filter((cells) => cells.length && cells.some((cell) => cell && cell !== "-"));
    if (!rows.length) return null;
    return { title, headers, rows: rows.map((row) => normalizeStructuredTableRow(row, headers.length)) };
  }

  function normalizeStructuredTableRow(row, width) {
    const next = row.slice(0, width);
    while (next.length < width) next.push("-");
    return next;
  }

  global.WikiFinancialTableParser = {
    parseFinancialPipeTableStream,
    markdownLinesToStructuredTable,
    normalizeStructuredTableRow,
    repairWrappedFinancialTableRows,
    splitFinancialMixedTableBlock
  };
})(window);
