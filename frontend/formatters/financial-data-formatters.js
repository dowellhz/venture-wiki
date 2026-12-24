(function initWikiFinancialDataFormatters(global) {
  const htmlText = global.WikiHtmlTextFormatters || {};
  const markdown = global.WikiMarkdownFormatters || {};
  const parser = global.WikiFinancialTableParser || {};
  const period = global.WikiPeriodRowFormatters || {};
  const { normalizeDisplayText, restoreMarkdownBreaks } = htmlText;
  const {
    extractCompactMarkdownTable, formatCompactMarkdownTable, extractMarkdownTableBlocks, formatInlineMarkdown,
    formatMarkdownTable, isMarkdownTableBlock, isCompactMarkdownTableBlock, formatRichText,
    tableCell, normalizeMarkdownTableLines
  } = markdown;
  const {
    parseFinancialPipeTableStream, repairWrappedFinancialTableRows, splitFinancialMixedTableBlock,
    markdownLinesToStructuredTable, normalizeStructuredTableRow
  } = parser;
  const { sortRowsByPeriod } = period;

  function formatFinancialDataText(text) {
    const structure = parseFinancialDataStructure(text);
    if (structure.tables.length) return formatFinancialDataStructure(structure);
    const normalized = repairWrappedFinancialTableRows(normalizeDisplayText(restoreMarkdownBreaks(text)));
    const compact = extractCompactMarkdownTable(normalized);
    if (compact) {
      return formatCompactMarkdownTable(compact.text, { tableOnly: true });
    }
    const tableBlocks = extractMarkdownTableBlocks(normalized);
    if (tableBlocks.length) {
      return tableBlocks.flatMap(splitFinancialMixedTableBlock).map((block) => {
        const title = block.title ? `<h4 class="markdown-table-title">${formatInlineMarkdown(block.title)}</h4>` : "";
        return `${title}${formatMarkdownTable(block.lines)}`;
      }).join("");
    }
    if (isMarkdownTableBlock(normalized) || isCompactMarkdownTableBlock(normalized)) {
      return formatRichText(normalized);
    }
    const rows = sortRowsByPeriod(extractFinancialRows(normalized), "year");
    if (!rows.length) return formatRichText(normalized);
    const table = formatMarkdownTable([
      "| 年份 | 营收 | 净利润 | 增幅 |",
      "| --- | --- | --- | --- |",
      ...rows.map((row) => `| ${tableCell(row.year)} | ${tableCell(row.revenue)} | ${tableCell(row.netProfit)} | ${tableCell(row.growth)} |`)
    ]);
    const remaining = removeFinancialRowsText(normalized, rows);
    return `${table}${remaining ? formatRichText(remaining) : ""}`;
  }


  function parseFinancialDataStructure(text) {
    const source = normalizeDisplayText(restoreMarkdownBreaks(text));
    const streamedTables = parseFinancialPipeTableStream(source);
    if (streamedTables.length) return { kind: "financialData", tables: streamedTables };
    const normalized = repairWrappedFinancialTableRows(source);
    const compact = extractCompactMarkdownTable(normalized);
    if (compact) {
      const lines = compact.text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
      const table = markdownLinesToStructuredTable({ title: "", lines });
      return { kind: "financialData", tables: table ? [table] : [] };
    }
    const tableBlocks = extractMarkdownTableBlocks(normalized)
      .flatMap(splitFinancialMixedTableBlock)
      .map(markdownLinesToStructuredTable)
      .filter(Boolean);
    if (tableBlocks.length) return { kind: "financialData", tables: tableBlocks };
    const rows = sortRowsByPeriod(extractFinancialRows(normalized), "year");
    if (!rows.length) return { kind: "financialData", tables: [] };
    return {
      kind: "financialData",
      tables: [{
        title: "",
        headers: ["年份", "营收", "净利润", "增幅"],
        rows: rows.map((row) => [row.year, row.revenue, row.netProfit, row.growth].map(tableCell))
      }]
    };
  }


  function formatFinancialDataStructure(structure) {
    const tables = Array.isArray(structure?.tables) ? structure.tables : [];
    return tables.map((table) => {
      const headers = Array.isArray(table.headers) ? table.headers : [];
      const rows = Array.isArray(table.rows) ? table.rows : [];
      if (headers.length < 2 || !rows.length) return "";
      const lines = normalizeMarkdownTableLines([
        `| ${headers.map(tableCell).join(" | ")} |`,
        ...rows.map((row) => `| ${normalizeStructuredTableRow(row, headers.length).map(tableCell).join(" | ")} |`)
      ]);
      const title = table.title ? `<h4 class="markdown-table-title">${formatInlineMarkdown(table.title)}</h4>` : "";
      return `${title}${formatMarkdownTable(lines)}`;
    }).filter(Boolean).join("");
  }


  function extractFinancialRows(text) {
    const fragments = String(text || "")
      .split(/[；;\n。]/)
      .map((fragment) => fragment.trim())
      .filter((fragment) => /(?:19|20)\d{2}/.test(fragment) && /(营收|收入|净利润|同比|增长)/.test(fragment))
      .filter(isAggregateFinancialFragment);
    const seen = new Set();
    return fragments.map((fragment) => {
      const year = fragment.match(/((?:19|20)\d{2}年?(?:前三季度|上半年|下半年|一季度|二季度|三季度|四季度|全年)?)/)?.[1] || "";
      const revenue = extractMetricAmount(fragment, /(?:营收|收入)/);
      const netProfit = fragment.match(/净利润[^-\d]{0,12}(-?[\d,.]+\s*(?:亿|万)?元?)/)?.[1] || "";
      const growth = fragment.match(/(?:同比增长|同比增速|增长率|增长)[^-\d]{0,8}(-?[\d,.]+%)/)?.[1] || "";
      return { year, revenue, netProfit, growth };
    }).filter((row) => row.year && (row.revenue || row.netProfit || row.growth))
      .filter((row) => {
        const key = [row.year, row.revenue, row.netProfit, row.growth].join("|");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }


  function extractMetricAmount(fragment, metricPattern) {
    const text = String(fragment || "");
    const metric = text.match(metricPattern);
    if (!metric) return "";
    const tail = text.slice(metric.index + metric[0].length);
    const amountPattern = /(-?[\d,.]+(?:\s*(?:-|至)\s*[\d,.]+)?\s*(?:亿|万)?元?)(?!%)/;
    const preferred = tail.match(/(?:至|为|达|达到)\s*约?\s*(-?[\d,.]+(?:\s*(?:-|至)\s*[\d,.]+)?\s*(?:亿|万)?元)/);
    if (preferred) return preferred[1];
    return tail.match(new RegExp(`^[^-\\d]{0,12}${amountPattern.source}`))?.[1] || "";
  }


  function isAggregateFinancialFragment(fragment) {
    const text = String(fragment || "");
    if (/净利润|总收入|营业收入|总营收|实现营收|实现收入|收入同比|营收同比/.test(text)) return true;
    if (/(本地化|云端|部署|业务|产品|平台|API|智能体|MaaS|板块|分部|收入结构|占比)[^。；;]{0,24}收入/.test(text)) return false;
    if (/收入[^。；;]{0,24}(占比|占总收入|占营收)/.test(text)) return false;
    return /(营收|收入|同比|增长)/.test(text);
  }


  function removeFinancialRowsText(text, rows) {
    if (!rows.length) return text;
    return String(text || "")
      .split(/(?<=[。；;])\s*/)
      .filter((fragment) => {
        if (!/(营收|收入|净利润|同比|增长)/.test(fragment)) return true;
        return !rows.some((row) => financialRowCoversFragment(row, fragment));
      })
      .join(" ")
      .trim();
  }


  function financialRowCoversFragment(row, fragment) {
    const text = String(fragment || "");
    const year = String(row.year || "").replace(/年.*/, "");
    if (year && !text.includes(year)) return false;
    return [row.revenue, row.netProfit, row.growth]
      .filter(Boolean)
      .some((value) => text.includes(String(value).replace(/\s+/g, "")) || text.replace(/\s+/g, "").includes(String(value).replace(/\s+/g, "")));
  }


  global.WikiFinancialDataFormatters = {
    formatFinancialDataText, parseFinancialDataStructure, formatFinancialDataStructure,
    extractFinancialRows, removeFinancialRowsText
  };
})(window);
