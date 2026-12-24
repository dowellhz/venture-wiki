const {
  PROGRESS_SUBSECTIONS,
  PROGRESS_TITLE_TO_KEY
} = require("./company-intro-schema-definition.js");
const {
  cleanValue,
  escapeRegExp,
  normalizeComparableText,
  tableCell
} = require("./company-intro-text-utils.js");

function firstAliasValue(source, aliases = []) {
  for (const alias of aliases) {
    const value = source?.[alias];
    if (cleanValue(value)) return value;
  }
  return "";
}

function parseProgressSubsectionLine(line) {
  const match = String(line || "").trim().match(/^(?:([一二三四五六七八])[、.．]?\s*)?([^：:]+)(?:[:：]\s*(.*))?$/);
  if (!match) return null;
  const title = match[1] ? `${match[1]}、${match[2].trim()}` : match[2].trim();
  const key = PROGRESS_TITLE_TO_KEY[title] || PROGRESS_TITLE_TO_KEY[match[2].trim()];
  if (!key) return null;
  return { key, content: cleanValue(match[3] || "") };
}

function moveFinancialProgressText(progress) {
  if (!progress || typeof progress !== "object") return;
  const overall = cleanValue(progress.overall || "");
  if (!overall) return;
  const sentences = splitProgressSentences(overall);
  const financial = sentences.filter(isFinancialProgressText);
  if (!financial.length) return;
  const business = sentences.filter((sentence) => !isFinancialProgressText(sentence));
  progress.financialMetrics = [progress.financialMetrics, financial.join(" ")].filter(Boolean).join(" ");
  if (business.length) progress.overall = business.join(" ");
  else delete progress.overall;
}

function mergeProgressValues(...items) {
  const merged = {};
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    for (const [key, value] of Object.entries(item)) {
      if (Array.isArray(value)) {
        merged[key] = [...(Array.isArray(merged[key]) ? merged[key] : []), ...value];
      } else if (cleanValue(value)) {
        merged[key] = [merged[key], cleanValue(value)].filter(Boolean).join(" ");
      }
    }
  }
  return merged;
}

function isFinancialProgressText(text) {
  const value = cleanValue(text);
  if (!value) return false;
  const financialSignals = /(收入|营收|ARR|净利润|利润|毛利率|毛利|EBITDA|现金流|净流出|净流入|订单|客户数|GMV|经调整净利|年\/期内利润|融资金额|估值)/i;
  const numberSignals = /(?:\d[\d,.]*\s*(?:亿|万)?(?:元|美元|人民币)?|\d+(?:\.\d+)?%)/;
  return financialSignals.test(value) && numberSignals.test(value);
}

function splitProgressSentences(text) {
  return cleanValue(text)
    .split(/(?<=[。！？!?；;])\s*/)
    .map((sentence) => cleanValue(sentence))
    .filter(Boolean);
}

function dedupeProgressSentences(text) {
  const seen = new Set();
  return splitProgressSentences(text).filter((sentence) => {
    const key = normalizeComparableText(sentence);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(" ");
}

function parseProgressSubsectionsFromText(text) {
  const value = cleanValue(text);
  if (!value) return {};
  const titles = PROGRESS_SUBSECTIONS.flatMap((item) => [item.title, ...item.aliases])
    .map(escapeRegExp)
    .join("|");
  const pattern = new RegExp(`(?:^|[\\s。；;])(${titles})[:：]\\s*`, "g");
  const matches = Array.from(value.matchAll(pattern));
  if (!matches.length) return {};
  const result = {};
  matches.forEach((match, index) => {
    const start = match.index + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index : value.length;
    const key = PROGRESS_TITLE_TO_KEY[match[1]];
    const content = cleanValue(value.slice(start, end));
    if (key && content) result[key] = [result[key], content].filter(Boolean).join(" ");
  });
  return result;
}

function normalizeFinancialRow(row) {
  if (!row) return null;
  if (typeof row === "string") return extractFinancialRows(row)[0] || null;
  const sourceText = cleanValue(row.note || row.content || row.text || row.source || "");
  if (sourceText && !isAggregateFinancialFragment(sourceText)) return null;
  const item = {
    year: cleanValue(row.year || row.date || row.年份 || ""),
    revenue: cleanValue(row.revenue || row.营收 || row.income || ""),
    netProfit: cleanValue(row.netProfit || row.profit || row.净利润 || ""),
    growth: cleanValue(row.growth || row.增幅 || row.revenueGrowth || "")
  };
  return item.year && (item.revenue || item.netProfit || item.growth) ? item : null;
}

function extractFinancialRows(text) {
  const fragments = String(text || "")
    .split(/[；;\n。]/)
    .map((fragment) => fragment.trim())
    .filter((fragment) => /(?:19|20)\d{2}/.test(fragment) && /(营收|收入|净利润|同比|增长)/.test(fragment))
    .filter(isAggregateFinancialFragment);
  return fragments.map((fragment) => {
    const year = fragment.match(/((?:19|20)\d{2}年?(?:前三季度|上半年|下半年|一季度|二季度|三季度|四季度|全年)?)/)?.[1] || "";
    const revenue = fragment.match(/(?:营收|收入)[^-\d]{0,12}(-?[\d,.]+(?:\s*[-至]\s*[\d,.]+)?\s*(?:亿|万)?元?)/)?.[1] || "";
    const netProfit = fragment.match(/净利润[^-\d]{0,12}(-?[\d,.]+\s*(?:亿|万)?元?)/)?.[1] || "";
    const growth = fragment.match(/(?:同比增长|同比增速|增长率|增长)[^-\d]{0,8}(-?[\d,.]+%)/)?.[1] || "";
    return normalizeFinancialRow({ year, revenue, netProfit, growth });
  }).filter(Boolean);
}

function isAggregateFinancialFragment(fragment) {
  const text = String(fragment || "");
  if (/净利润|总收入|营业收入|总营收|实现营收|实现收入|收入同比|营收同比/.test(text)) return true;
  if (/(本地化|云端|部署|业务|产品|平台|API|智能体|MaaS|板块|分部|收入结构|占比)[^。；;]{0,24}收入/.test(text)) return false;
  if (/收入[^。；;]{0,24}(占比|占总收入|占营收)/.test(text)) return false;
  return /(营收|收入|同比|增长)/.test(text);
}

function renderFinancialTable(rows) {
  const items = Array.isArray(rows) ? rows.map(normalizeFinancialRow).filter(Boolean) : [];
  if (!items.length) return [];
  return [
    "| 年份 | 营收 | 净利润 | 增幅 |",
    "| --- | --- | --- | --- |",
    ...items.map((item) => `| ${tableCell(item.year)} | ${tableCell(item.revenue)} | ${tableCell(item.netProfit)} | ${tableCell(item.growth)} |`)
  ];
}

function renderProgressRowsAsText(rows) {
  const items = Array.isArray(rows) ? rows.map(normalizeFinancialRow).filter(Boolean) : [];
  return items.map((item) => {
    const parts = [
      item.revenue ? `营收${item.revenue}` : "",
      item.netProfit ? `净利润${item.netProfit}` : "",
      item.growth ? `增幅${item.growth}` : ""
    ].filter(Boolean);
    return item.year && parts.length ? `${item.year}：${parts.join("，")}。` : parts.join("，");
  }).filter(Boolean).join(" ");
}

function normalizeFinancialMetricsProgressText(value) {
  const text = cleanValue(value);
  if (!text) return "";
  const tableSummary = summarizeMarkdownFinancialTable(text);
  if (tableSummary) return tableSummary;
  return text.replace(/\s*\|\s*/g, "，").replace(/，{2,}/g, "，").replace(/^，|，$/g, "");
}

function summarizeMarkdownFinancialTable(value) {
  const lines = String(value || "").split(/\n+/).map((line) => line.trim()).filter((line) => /^\|.+\|$/.test(line));
  if (lines.length < 2) return "";
  const rows = lines
    .map((line) => line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cleanValue(cell)))
    .filter((cells) => cells.length >= 2);
  if (rows.length < 2) return "";
  const header = rows[0];
  const body = rows.slice(1).filter((cells) => !cells.every((cell) => /^:?-{2,}:?$/.test(cell)));
  if (!body.length) return "";
  const firstHeader = header[0] || "指标";
  if (!/(指标|项目|科目)/.test(firstHeader)) return "";
  return body.map((cells) => {
    const metric = cells[0];
    const values = header.slice(1).map((period, index) => {
      const value = cells[index + 1];
      return period && value && value !== "-" ? `${period}${value}` : "";
    }).filter(Boolean).join("，");
    return metric && values ? `${metric}：${values}` : "";
  }).filter(Boolean).join("；");
}

function dedupeFinancialRows(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    const item = normalizeFinancialRow(row);
    if (!item) return false;
    const key = [item.year, item.revenue, item.netProfit, item.growth].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function removeFinancialTableCoveredText(content, rows) {
  if (!content || !Array.isArray(rows) || !rows.length) return content;
  const fragments = String(content).split(/(?<=[。；;])\s*/).filter(Boolean);
  const remaining = fragments.filter((fragment) => {
    if (!/(营收|收入|净利润|同比|增长)/.test(fragment)) return true;
    return !rows.some((row) => financialRowCoversFragment(row, fragment));
  });
  return cleanValue(remaining.join(" "));
}

function financialRowCoversFragment(row, fragment) {
  const text = String(fragment || "");
  const year = String(row?.year || "").replace(/年.*/, "");
  if (year && !text.includes(year)) return false;
  return [row?.revenue, row?.netProfit, row?.growth]
    .filter(Boolean)
    .some((value) => text.replace(/\s+/g, "").includes(String(value).replace(/\s+/g, "")));
}

module.exports = {
  firstAliasValue,
  parseProgressSubsectionLine,
  moveFinancialProgressText,
  mergeProgressValues,
  isFinancialProgressText,
  splitProgressSentences,
  dedupeProgressSentences,
  parseProgressSubsectionsFromText,
  normalizeFinancialRow,
  extractFinancialRows,
  renderFinancialTable,
  renderProgressRowsAsText,
  normalizeFinancialMetricsProgressText,
  dedupeFinancialRows,
  removeFinancialTableCoveredText
};
