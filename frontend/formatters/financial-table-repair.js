(function initWikiFinancialTableRepair(global) {
  const markdown = global.WikiMarkdownFormatters || {};
  const {
    isMarkdownTableLine, parseTableCells, tableCell, normalizeMarkdownTableLines,
    isMarkdownSeparatorLine, isLikelyMarkdownTableHeader
  } = markdown;

  function repairWrappedFinancialTableRows(text) {
    const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
    const output = [];
    let expectedWidth = 0;
    let lockedSubtableWidth = false;
    for (let index = 0; index < lines.length; index += 1) {
      let line = lines[index] || "";
      const trimmed = line.trim();
      if (isMarkdownTableLine(trimmed)) {
        const cells = parseTableCells(trimmed);
        if (cells.length >= 2 && !isMarkdownSeparatorLine(trimmed)) {
          const markerIndex = cells.findIndex(isFinancialSubtableMarker);
          if (markerIndex >= 0) {
            expectedWidth = Math.max(0, cells.length - markerIndex - 1);
            lockedSubtableWidth = expectedWidth > 0;
          } else if (!lockedSubtableWidth && (!expectedWidth || isLikelyMarkdownTableHeader(trimmed) || cells.length > expectedWidth)) {
            expectedWidth = cells.length;
          }
          if (expectedWidth > 0 && cells.length < expectedWidth && index + 1 < lines.length) {
            const continuation = takeFinancialTableContinuation(lines[index + 1], expectedWidth - cells.length);
            if (continuation.cells.length) {
              const merged = [...cells, ...continuation.cells];
              line = `| ${merged.map(tableCell).join(" | ")} |`;
              lines[index + 1] = continuation.rest;
            }
          } else if (lockedSubtableWidth && expectedWidth > 0 && cells.length % expectedWidth !== 0 && index + 1 < lines.length) {
            const needed = expectedWidth - (cells.length % expectedWidth);
            const continuation = takeFinancialTableContinuation(lines[index + 1], needed);
            if (continuation.cells.length === needed) {
              const merged = [...cells, ...continuation.cells];
              line = `| ${merged.map(tableCell).join(" | ")} |`;
              lines[index + 1] = continuation.rest;
            }
          }
        }
        output.push(line);
        continue;
      }
      if (trimmed) {
        expectedWidth = 0;
        lockedSubtableWidth = false;
      }
      output.push(line);
    }
    return output.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function takeFinancialTableContinuation(line, maxCells) {
    const value = String(line || "").trim();
    if (!value || /[|｜]/.test(value) || maxCells <= 0) return { cells: [], rest: line };
    const cells = [];
    let rest = value;
    while (cells.length < maxCells) {
      const match = rest.match(/^\s*((?:\(?-?\d[\d,.]*\)?%?)|-|—|--|---)(?:\s+|$)([\s\S]*)$/);
      if (!match) break;
      cells.push(match[1].trim());
      rest = (match[2] || "").trim();
    }
    return { cells, rest };
  }

  function splitFinancialMixedTableBlock(lines) {
    const source = Array.isArray(lines) ? lines.map((line) => String(line || "").trim()).filter(Boolean) : [];
    if (source.length < 4) return [{ title: "", lines: source }];
    const rows = source.map((line) => parseTableCells(line)).filter((cells) => cells.length);
    const hasMarker = rows.some((cells) => cells.some(isFinancialSubtableMarker));
    if (!hasMarker) return [{ title: "", lines: source }];

    const blocks = [];
    let current = { title: "", cells: [], preferredWidth: 0 };
    const flush = () => {
      const block = buildFinancialTableBlock(current);
      if (block) blocks.push(block);
      current = { title: "", cells: [], preferredWidth: 0 };
    };

    for (const row of rows) {
      for (const cell of row) {
        if (isFinancialSubtableMarker(cell)) {
          flush();
          current.title = stripFinancialSubtableMarker(cell);
          current.preferredWidth = 0;
          continue;
        }
        current.cells.push(cell);
      }
      if (!current.preferredWidth && row.every(isMarkdownSeparatorCell)) {
        current.preferredWidth = row.length;
      }
    }
    flush();

    return blocks.length ? blocks : [{ title: "", lines: source }];
  }

  function isFinancialSubtableMarker(value) {
    const text = String(value || "").trim();
    if (/^[^：:]{2,40}[：:]$/.test(text)) {
      return /(收入|利润|毛利|研发|销售|费用|经营|现金流|资产负债|客户|合同|解决方案|产品|业务|财务|指标|明细)/.test(text) ||
        /^按[^：:]{1,30}划分[^：:]{0,24}[：:]$/.test(text);
    }
    return /^(?:按[^：:]{1,30}划分[^：:]{0,24}|[^：:]{2,30}(?:收入明细|经营指标|研发与销售费用|客户及合同指标|主营业务收入按产品分类))$/.test(text);
  }

  function stripFinancialSubtableMarker(value) {
    return String(value || "").trim().replace(/[：:]\s*$/, "").trim();
  }

  function buildFinancialTableBlock(segment) {
    const rawCells = (segment.cells || []).map((cell) => String(cell || "").trim()).filter((cell) => cell);
    if (!rawCells.length) return null;
    const separatorIndex = rawCells.findIndex(isMarkdownSeparatorCell);
    let headers = [];
    let bodyCells = [];
    if (separatorIndex > 0) {
      headers = rawCells.slice(0, separatorIndex).filter((cell) => !isMarkdownSeparatorCell(cell));
      bodyCells = rawCells.slice(separatorIndex).filter((cell) => !isMarkdownSeparatorCell(cell));
    } else {
      const width = inferFinancialSegmentWidth(rawCells, segment.preferredWidth);
      headers = rawCells.slice(0, width);
      bodyCells = rawCells.slice(width);
    }
    headers = trimFinancialTableCells(headers);
    if (headers.length < 2) return null;
    const rows = groupFinancialBodyCells(bodyCells, headers.length);
    if (!rows.length) return null;
    return {
      title: segment.title || "",
      lines: normalizeMarkdownTableLines([
        `| ${headers.map(tableCell).join(" | ")} |`,
        ...rows.map((row) => `| ${row.map(tableCell).join(" | ")} |`)
      ])
    };
  }

  function inferFinancialSegmentWidth(cells, preferredWidth) {
    if (preferredWidth >= 2) return preferredWidth;
    const knownHeaders = /^(?:指标|项目|产品|业务|年份|年度|时间|收入|营收|金额|成本|毛利|利润|客户|合同|数据)$/;
    for (const width of [6, 5, 4, 3, 2]) {
      if (cells.length < width * 2) continue;
      const headers = cells.slice(0, width);
      const headerScore = headers.filter((cell) => knownHeaders.test(cell) || /(?:19|20)\d{2}|截至|九个月|年度|指标|收入|营收|客户|产品/.test(cell)).length;
      if (headerScore >= Math.min(2, width)) return width;
    }
    return Math.min(Math.max(cells.length, 2), 6);
  }

  function trimFinancialTableCells(cells) {
    let output = Array.isArray(cells) ? cells.slice() : [];
    while (output.length && isMarkdownSeparatorCell(output[0])) output.shift();
    while (output.length && isMarkdownSeparatorCell(output[output.length - 1])) output.pop();
    return output;
  }

  function groupFinancialBodyCells(cells, width) {
    const clean = (cells || []).map((cell) => String(cell || "").trim()).filter((cell) => cell && !isMarkdownSeparatorCell(cell));
    const rows = [];
    for (let cursor = 0; cursor < clean.length; cursor += width) {
      const row = clean.slice(cursor, cursor + width);
      if (!row.length) continue;
      if (row.length < width) {
        if (!rows.length) break;
        while (row.length < width) row.push("-");
      }
      rows.push(row);
    }
    return rows.filter((row) => row.some((cell) => cell && cell !== "-"));
  }

  function isMarkdownSeparatorCell(value) {
    return /^:?-{3,}:?$/.test(String(value || "").trim());
  }

  global.WikiFinancialTableRepair = {
    repairWrappedFinancialTableRows,
    takeFinancialTableContinuation,
    splitFinancialMixedTableBlock,
    isFinancialSubtableMarker,
    stripFinancialSubtableMarker,
    buildFinancialTableBlock,
    isMarkdownSeparatorCell
  };
})(window);
