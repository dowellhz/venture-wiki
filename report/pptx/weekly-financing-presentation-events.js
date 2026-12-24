"use strict";

function parseAppendixFinancingEvents(blocks = [], cleanText = defaultCleanText) {
  const events = [];
  let inAppendix = false;
  for (const block of blocks) {
    if (block.type === "heading" && block.level === 1) {
      inAppendix = ["事件与来源附录", "参考来源"].includes(cleanText(block.text));
      continue;
    }
    if (!inAppendix || block.type !== "table") continue;
    const rows = Array.isArray(block.rows) ? block.rows : [];
    const headers = (rows[0] || []).map(cleanText);
    const companyIndex = findHeaderIndex(headers, ["公司", "公司名称"]);
    const regionIndex = findHeaderIndex(headers, ["地区", "区域"]);
    const roundIndex = findHeaderIndex(headers, ["轮次", "融资轮次"]);
    const amountIndex = findHeaderIndex(headers, ["金额", "融资金额"]);
    const investorIndex = findHeaderIndex(headers, ["投资方", "投资机构"]);
    const sectorIndex = findHeaderIndex(headers, ["产品层", "赛道", "方向"]);
    if (companyIndex < 0 || regionIndex < 0) continue;
    for (const row of rows.slice(1)) {
      const company = cleanText(row?.[companyIndex]);
      if (!company) continue;
      const amountLabel = cleanText(row?.[amountIndex]);
      const investorsLabel = cleanText(row?.[investorIndex]);
      events.push({
        id: `appendix-event-${events.length + 1}`,
        company,
        region: normalizePresentationRegion(row?.[regionIndex], cleanText),
        date: "",
        round: cleanText(row?.[roundIndex]),
        amountLabel,
        investorsLabel,
        investors: splitInvestors(investorsLabel, cleanText),
        direction: "",
        sector: cleanText(row?.[sectorIndex]),
        disclosed: Boolean(amountLabel && !/未披露|不详|未知/u.test(amountLabel)),
        evidenceSnippets: [(row || []).map(cleanText).filter(Boolean).join(" | ")],
        factIds: []
      });
    }
  }
  return events;
}

function mergePresentationEvents(groups = [], cleanText = defaultCleanText) {
  const merged = [];
  const seen = new Set();
  for (const event of groups.flat()) {
    const key = [event.company, event.round, event.amountLabel].map((value) => comparable(value, cleanText)).join("|");
    if (!event.company || seen.has(key)) continue;
    seen.add(key);
    merged.push({ ...event, id: `event-${merged.length + 1}` });
  }
  return merged;
}

function findHeaderIndex(headers, candidates) {
  return headers.findIndex((header) => candidates.includes(header));
}

function normalizePresentationRegion(value = "", cleanText = defaultCleanText) {
  const text = cleanText(value).toLowerCase();
  if (/中国|国内|\bcn\b/u.test(text)) return "china";
  if (/海外|美国|欧洲|\boverseas\b|\bus\b/u.test(text)) return "overseas";
  return "";
}

function splitInvestors(value, cleanText) {
  return String(value || "").split(/[、，,；;]/u).map(cleanText).filter(Boolean).slice(0, 12);
}

function comparable(value, cleanText) {
  return cleanText(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function defaultCleanText(value = "") {
  return String(value || "").replace(/\s+/gu, " ").trim();
}

module.exports = {
  mergePresentationEvents,
  parseAppendixFinancingEvents
};
