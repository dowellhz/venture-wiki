"use strict";

const { clipDocumentText } = require("../shared/document-analysis-utils.js");

const EVIDENCE_GROUPS = [
  { key: "overview", limit: 4, pattern: /概览|概覽|概要|summary|公司资料|公司資料|history|里程碑|董事及高级管理层|董事及高級管理層/i, priorityPattern: /公司資料|里程碑|董事及高級管理層|history/i },
  { key: "business", limit: 5, pattern: /业务|業務|產品|产品|服務|服务|business|products?|services?|收入模式|商业模式|商業模式/i, priorityPattern: /業務模式|收入明細|按業務線|產品組合|revenue breakdown/i },
  { key: "customers", limit: 6, pattern: /客户|客戶|供应商|供應商|customer|supplier|集中度|采购|採購|销售成本|銷售成本/i, priorityPattern: /五大客戶|五大供應商|客戶[A-E]|供應商[A-E]|佔.*收入|占.*收入|主要客戶/i },
  { key: "industry", limit: 4, pattern: /行业|行業|市场|市場|竞争|競爭|industry|market|competition|market share/i, priorityPattern: /市場份額|競爭格局|排名|market share/i },
  { key: "technology", limit: 5, pattern: /技术|技術|研发|研發|专利|專利|知识产权|知識產權|technology|research|patent|intellectual property/i, priorityPattern: /專利|軟件著作權|研發開支|核心技術|benchmark|測試/i },
  { key: "financials", limit: 8, pattern: /财务|財務|收入|毛利|亏损|虧損|利润|利潤|现金流|現金流|资产负债|資產負債|financial|revenue|gross profit|cash flow|indebtedness/i, priorityPattern: /綜合損益|現金流量表|貿易應收款|借款|流動負債淨額|經調整淨利潤/i },
  { key: "ownership", limit: 5, pattern: /股东|股東|股权|股權|融资|融資|估值|shareholder|capitalization|pre-ipo|投资者|投資者/i, priorityPattern: /股權架構|首次公開發售前投資|投後估值|回購權|資本化/i },
  { key: "ipo", limit: 4, pattern: /全球发售|全球發售|上市|募资用途|募資用途|future plans|use of proceeds|offering|listing/i, priorityPattern: /未來計劃|所得款項用途|全球發售|上市架構/i },
  { key: "risks", limit: 5, pattern: /风险|風險|关联交易|關聯交易|關連交易|诉讼|訴訟|合规|合規|risk factors|connected transaction|litigation|regulation/i, priorityPattern: /風險因素|關連交易|法律程序|監管|合規/i }
];

function selectProspectusEvidencePages(pages = [], {
  maxPages = 36,
  maxCharsPerPage = 3200,
  preferredPageNumbers = [],
  groupKeys = [],
  frontPageLimit = 2,
  appendixPageLimit = 1,
  coverageStartIndex = 0
} = {}) {
  const normalized = (Array.isArray(pages) ? pages : [])
    .filter((page) => page && String(page.text || "").trim())
    .map((page, index) => ({ ...page, page: Number(page.page || index + 1) }));
  const selected = [];
  const seen = new Set();
  const preferred = new Set((Array.isArray(preferredPageNumbers) ? preferredPageNumbers : [])
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0));
  const enabledGroups = groupKeys.length
    ? EVIDENCE_GROUPS.filter((group) => groupKeys.includes(group.key))
    : EVIDENCE_GROUPS;
  addPages(selected, seen, normalized.filter((page) => preferred.has(page.page)), maxPages, "grounded_claim", maxPages);
  addPages(selected, seen, normalized.slice(0, frontPageLimit), frontPageLimit, "front", maxPages);
  addRankedGroupsRoundRobin(selected, seen, normalized, enabledGroups, maxPages);
  addPages(selected, seen, normalized.slice(-appendixPageLimit), appendixPageLimit, "appendix", maxPages);
  const coveragePages = rotatePages(normalized, coverageStartIndex);
  addPages(selected, seen, coveragePages, maxPages, "coverage", maxPages);
  return selected
    .slice(0, maxPages)
    .sort((left, right) => left.page - right.page)
    .map((page) => ({ ...page, text: clipDocumentText(page.text, maxCharsPerPage) }));
}

function rotatePages(pages, startIndex) {
  if (!pages.length) return pages;
  const index = Math.max(0, Math.min(pages.length - 1, Number(startIndex || 0)));
  return [...pages.slice(index), ...pages.slice(0, index)];
}

function rankGroupPages(pages, group) {
  return pages.filter((page) => group.pattern.test(String(page.text || ""))).map((page) => ({
    page,
    score: evidencePageScore(page.text, group)
  })).sort((left, right) => right.score - left.score || left.page.page - right.page.page).map((item) => item.page);
}

function evidencePageScore(text, group = {}) {
  const value = String(text || "");
  const priorityMatches = group.priorityPattern ? countMatches(value, group.priorityPattern) : 0;
  const numericSignals = countMatches(value, /(?:\d[\d,.]*\s*%|人民幣|人民币|港元|百萬|百万|千元|億元|亿元)/i);
  const tableSignals = countMatches(value, /(?:截至|年度|佔比|占比|總計|总计|合計|合计)/i);
  return priorityMatches * 12 + Math.min(numericSignals, 30) + Math.min(tableSignals, 12) * 2;
}

function countMatches(value, pattern) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  return Array.from(String(value || "").matchAll(new RegExp(pattern.source, flags))).length;
}

function addRankedGroupsRoundRobin(selected, seen, pages, groups, maxPages) {
  const queues = groups.map((group) => ({
    group,
    pages: rankGroupPages(pages, group),
    cursor: 0,
    added: 0
  }));
  let progressed = true;
  while (selected.length < maxPages && progressed) {
    progressed = false;
    for (const queue of queues) {
      if (queue.added >= queue.group.limit || selected.length >= maxPages) continue;
      while (queue.cursor < queue.pages.length && seen.has(String(queue.pages[queue.cursor].page))) queue.cursor += 1;
      if (queue.cursor >= queue.pages.length) continue;
      const page = queue.pages[queue.cursor];
      queue.cursor += 1;
      seen.add(String(page.page));
      selected.push({ ...page, evidenceGroup: queue.group.key });
      queue.added += 1;
      progressed = true;
    }
  }
}

function addPages(selected, seen, pages, limit, evidenceGroup, maxPages = Infinity) {
  if (limit <= 0) return;
  let added = 0;
  for (const page of pages) {
    if (selected.length >= maxPages) break;
    const key = String(page.page);
    if (seen.has(key)) continue;
    seen.add(key);
    selected.push({ ...page, evidenceGroup });
    added += 1;
    if (added >= limit) break;
  }
}

module.exports = {
  EVIDENCE_GROUPS,
  addRankedGroupsRoundRobin,
  evidencePageScore,
  rankGroupPages,
  rotatePages,
  selectProspectusEvidencePages
};
