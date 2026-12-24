(function initWikiFinancingHistoryFormatters(global) {
  const htmlText = global.WikiHtmlTextFormatters || {};
  const markdown = global.WikiMarkdownFormatters || {};
  const period = global.WikiPeriodRowFormatters || {};
  const { normalizeDisplayText, restoreMarkdownBreaks } = htmlText;
  const {
    isMarkdownTableBlock, isCompactMarkdownTableBlock, formatRichText, formatMarkdownTable,
    normalizeMarkdownTableLines, parseTableCells, tableCell, cleanFinancingCell
  } = markdown;
  const { sortRowsByPeriod } = period;

  function formatFinancingDataStructure(structure) {
    const rounds = Array.isArray(structure?.rounds) ? structure.rounds : [];
    if (!rounds.length) return "";
    const includeUseOfFunds = structure?.section === "本轮融资" || rounds.some((round) => String(round?.useOfFunds || "").trim());
    const columns = includeUseOfFunds
      ? [
          ["时间", "date"],
          ["轮次", "round"],
          ["金额", "amount"],
          ["投资方", "investors"],
          ["估值", "valuation"],
          ["资金用途", "useOfFunds"]
        ]
      : [
          ["时间", "date"],
          ["轮次", "round"],
          ["投资方", "investors"],
          ["融资金额", "amount"],
          ["估值", "valuation"]
        ];
    const lines = normalizeMarkdownTableLines([
      `| ${columns.map(([label]) => tableCell(label)).join(" | ")} |`,
      ...rounds.map((round) => `| ${columns.map(([, key]) => tableCell(round?.[key] || "-")).join(" | ")} |`)
    ]);
    return formatMarkdownTable(lines);
  }


  function formatFinancingHistoryText(text) {
    const normalized = normalizeDisplayText(restoreMarkdownBreaks(text));
    if (isMarkdownTableBlock(normalized) || isCompactMarkdownTableBlock(normalized)) {
      return formatRichText(normalized);
    }
    const rounds = sortRowsByPeriod(extractFinancingRows(normalized), "date");
    if (!rounds.length) return formatRichText(normalized, { preserveLineBreaks: true });
    const table = formatMarkdownTable([
      "| 年份 | 轮次 | 投资方 | 融资金额 | 估值 |",
      "| --- | --- | --- | --- | --- |",
      ...rounds.map((round) => `| ${tableCell(round.date)} | ${tableCell(round.round)} | ${tableCell(round.investors)} | ${tableCell(round.amount)} | ${tableCell(round.valuation)} |`)
    ]);
    const remaining = removeFinancingRowsText(normalized, rounds);
    return `${table}${remaining ? formatRichText(remaining) : ""}`;
  }


  function extractFinancingRows(text) {
    const fragments = splitFinancingRowFragments(text);
    const seen = new Set();
    return fragments.map(parseFinancingRow).filter(Boolean).filter((row) => {
      const key = [row.date, row.round, row.investors, row.amount, row.valuation].join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }


  function parseFinancingRow(fragment) {
    if (/当前来源未找到|需补充材料|人工核验/.test(String(fragment || ""))) return null;
    const cells = parseTableCells(fragment.replace(/\s+\[[SR]\d+]/g, ""));
    const item = { date: "", round: "", investors: "", amount: "", valuation: "" };
    for (const cell of cells) {
      const value = cell.trim();
      if (!value || value === "-") continue;
      if (!item.date && /^(?:19|20)\d{2}年/.test(value)) item.date = value;
      else if (!item.round && /(轮|融资|IPO|上市)/i.test(value)) item.round = value;
      else if (/^(?:投资方|投资人|主要投资方)[:：]/.test(value)) item.investors = cleanFinancingCell(value.replace(/^(?:投资方|投资人|主要投资方)[:：]\s*/, ""));
      else if (/^(?:金额|融资金额)[:：]/.test(value)) item.amount = cleanFinancingCell(value.replace(/^(?:金额|融资金额)[:：]\s*/, ""));
      else if (/^(?:投后估值|投前估值|估值)[:：]?/.test(value)) item.valuation = cleanFinancingCell(value.replace(/^(?:投后估值|投前估值|估值)[:：]?\s*/, ""));
      else if (!item.amount && /(?:万|亿)(?:元|人民币|美元|美金)?/.test(value) && !/估值/.test(value)) item.amount = cleanFinancingCell(value);
      else if (!item.valuation && /估值/.test(value)) item.valuation = cleanFinancingCell(value.replace(/^(?:投后估值|投前估值|估值)[:：]?\s*/, ""));
      else if (!item.investors && !/当前来源未找到|需补充材料|人工核验/.test(value)) item.investors = cleanFinancingCell(value);
    }
    if (!item.date && !item.round) return null;
    return item;
  }


  function removeFinancingRowsText(text, rows) {
    if (!rows.length) return text;
    return splitFinancingRowFragments(text)
      .filter((fragment) => !rows.some((row) => financingRowCoversFragment(row, fragment)))
      .join(" ")
      .trim();
  }


  function splitFinancingRowFragments(text) {
    const value = String(text || "")
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+/g, " ")
      .trim();
    if (!value) return [];
    const roundStart = "(?:种子轮|天使\\+?轮|Pre[-\\s]?[A-F]\\+?轮?|pre[-\\s]?IPO轮?|上市前融资|IPO|[A-F](?:[-－]\\d+)?\\+?轮|战略融资|股权融资|债权融资)";
    const rowStart = `(?:(?:19|20)\\d{2}年(?:\\d{1,2}月)?\\s*[｜|]\\s*${roundStart}|${roundStart}\\s*[｜|])`;
    return value
      .split(new RegExp(`(?=(?:^|\\s+)${rowStart})`, "gi"))
      .map((fragment) => fragment.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  }


  function financingRowCoversFragment(row, fragment) {
    const parsed = parseFinancingRow(fragment);
    if (!parsed) return false;
    return ["date", "round", "amount", "valuation", "investors"].every((field) => {
      const expected = cleanFinancingCell(row[field]);
      if (!expected) return true;
      return cleanFinancingCell(parsed[field]) === expected;
    });
  }


  global.WikiFinancingHistoryFormatters = {
    formatFinancingDataStructure, formatFinancingHistoryText, extractFinancingRows,
    parseFinancingRow, removeFinancingRowsText
  };
})(window);
