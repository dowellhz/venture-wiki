const { escapeTableCell } = require("../shared/markdown-table-cell.js");
function createFinancingNormalizer({ splitSectionFragments }) {
  function formatFinancingHistoryText(text, fallbackCitations = []) {
    const rounds = dedupeFinancingRounds(extractFinancingRounds(text, fallbackCitations));
    if (!rounds.length) return "";
    const seen = new Set();
    const rows = rounds
      .filter((round) => {
        const key = [round.date, round.round, round.amount, round.investors, round.valuation].filter(Boolean).join("|");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    if (!rows.length) return "";
    return [
      "| 时间 | 轮次 | 金额 | 投资方 | 估值 |",
      "| --- | --- | --- | --- | --- |",
      ...rows.map((round) => formatFinancingRoundTableRow(round))
    ].join("\n");
  }

  function extractFinancingRounds(text, fallbackCitations = []) {
    const fragments = splitSectionFragments(text);
    const rounds = [];
    let lastDate = "";
    let lastCitations = Array.isArray(fallbackCitations) ? fallbackCitations : [];
    for (const fragment of fragments) {
      const citations = fragment.match(/\[S\d+]/g) || lastCitations;
      const matches = Array.from(fragment.matchAll(financingRoundRegex()));
      if (!matches.length) continue;
      for (let index = 0; index < matches.length; index += 1) {
        const match = matches[index];
        const next = matches[index + 1];
        const previous = matches[index - 1];
        const before = fragment.slice(0, match.index);
        const explicitDateMatch = extractLastFinancingDateMatch(before);
        const explicitDate = explicitDateMatch && (!previous || explicitDateMatch.index > previous.index) ? explicitDateMatch.value : "";
        if (explicitDate) lastDate = explicitDate;
        if (citations.length) lastCitations = citations;
        const start = explicitDate ? explicitDateMatch.index : match.index;
        const nextBefore = next ? fragment.slice(0, next.index) : "";
        const nextDateMatch = next ? extractLastFinancingDateMatch(nextBefore) : null;
        const end = nextDateMatch && nextDateMatch.index > match.index ? nextDateMatch.index : (next ? next.index : fragment.length);
        const body = fragment.slice(start, end).trim();
        const bodyDate = explicitDate || extractFirstFinancingDate(body);
        if (bodyDate) lastDate = bodyDate;
        const amount = extractFinancingAmount(body);
        const valuation = extractFinancingValuation(body);
        const investors = extractFinancingInvestors(body);
        const round = normalizeFinancingRound(match[1]);
        if (/融资总额|累计融资|累计金额|总融资额/.test(body) && rounds.some((item) => item.round === round)) continue;
        if (!round || (!lastDate && !amount && !valuation && !investors)) continue;
        rounds.push({
          date: lastDate,
          round,
          amount,
          valuation,
          investors,
          citations: Array.from(new Set(body.match(/\[S\d+]/g) || citations || []))
        });
      }
    }
    return rounds;
  }

  return {
    formatFinancingHistoryText,
    extractFinancingRounds,
    dedupeFinancingRounds,
    mergeFinancingRound,
    normalizeFinancingRound,
    formatFinancingRound
  };
}

function dedupeFinancingRounds(rounds) {
  const byRound = new Map();
  for (const round of rounds) {
    const key = `${round.date || ""}|${round.round || ""}`;
    const existing = byRound.get(key);
    byRound.set(key, existing ? mergeFinancingRound(existing, round) : round);
  }
  return Array.from(byRound.values());
}

function mergeFinancingRound(a, b) {
  const score = (round) => [
    round.date,
    round.round,
    round.amount,
    round.valuation,
    round.investors
  ].filter(Boolean).join("").length + ((round.citations || []).length * 4);
  const base = score(b) > score(a) ? b : a;
  const other = base === b ? a : b;
  return {
    date: base.date || other.date,
    round: base.round || other.round,
    amount: base.amount || other.amount,
    valuation: base.valuation || other.valuation,
    investors: base.investors || other.investors,
    citations: Array.from(new Set([...(base.citations || []), ...(other.citations || [])]))
  };
}

function financingRoundRegex() {
  return /(种子(?:\+{1,2})?轮|天使\+?轮|Pre[-\s]?(?:Series[-\s]?)?[A-J]\+?轮?|pre[-\s]?IPO轮?|上市前融资|IPO|[A-J](?:[-－]?\d+)?\+?轮|战略融资|股权融资|债权融资)/gi;
}

function extractLastFinancingDateMatch(text) {
  const matches = Array.from(String(text || "").matchAll(/(?:19|20)\d{2}年(?:\d{1,2}月(?:\d{1,2}日)?)?|(?:19|20)\d{2}/g));
  if (!matches.length) return null;
  const match = matches[matches.length - 1];
  return { value: match[0], index: match.index || 0 };
}

function extractFirstFinancingDate(text) {
  const match = String(text || "").match(/(?:19|20)\d{2}年(?:\d{1,2}月(?:\d{1,2}日)?)?|(?:19|20)\d{2}/);
  return match?.[0] || "";
}

function normalizeFinancingRound(round) {
  const value = String(round || "").replace(/\s+/g, "").replace(/－/g, "-").trim();
  if (!value) return "";
  if (/^pre-?ipo轮?$/i.test(value)) return "Pre-IPO轮";
  const preMatch = value.match(/^pre-?(?:series-?)?([A-J])(\+?)轮?$/i);
  if (preMatch) return `Pre-${preMatch[1].toUpperCase()}${preMatch[2] || ""}轮`;
  const letterMatch = value.match(/^([A-J])(?:-?(\d+))?(\+?)轮$/i);
  if (letterMatch) return `${letterMatch[1].toUpperCase()}${letterMatch[2] ? `-${letterMatch[2]}` : ""}${letterMatch[3] || ""}轮`;
  return value;
}

function extractFinancingAmount(text) {
  const withoutValuation = String(text || "").replace(/(?:投前|投后)?估值[^，。；;\n]{0,40}/g, " ");
  const match = withoutValuation.match(/(?:融资金额|金额|融资)?[:：]?\s*((?:近|超|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金)?|数\s*(?:亿|万)(?:元|人民币|美元|美金)?)/);
  return match?.[1]?.replace(/\s+/g, "") || "";
}

function extractFinancingValuation(text) {
  const match = String(text || "").match(/((?:投前|投后)?估值(?:达到|为|约|至|已达到)?\s*\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金)?)/);
  return match?.[1]?.replace(/\s+/g, "") || "";
}

function extractFinancingInvestors(text) {
  const value = String(text || "");
  const roleBased = value.match(/([^，。；;\n（）()]{2,80})(?:领投|跟投|参投|独家注资)/);
  if (roleBased?.[1]) return cleanFinancingInvestors(roleBased[1]);
  const explicit = value.match(/(?:投资方|主要投资方|投资机构|由|股东包括|股东包含|投资人包括)[:：]?\s*([^。；;\n]{2,100})/);
  if (explicit?.[1]) return cleanFinancingInvestors(explicit[1]);
  const parenthetical = value.match(/(?:\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金)?)\s*[（(]([^（）()]{2,80})[）)]/);
  if (parenthetical?.[1]) return cleanFinancingInvestors(parenthetical[1]);
  const roundParenthetical = value.match(/[（(]([^（）()]{2,80})[）)]/);
  if (roundParenthetical?.[1]) return cleanFinancingInvestors(roundParenthetical[1]);
  return "";
}

function cleanFinancingInvestors(text) {
  const value = String(text || "")
    .replace(/\s*\[S\d+]\s*/g, " ")
    .replace(/^(?:近|超|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金)?[，,、\s]*/g, "")
    .replace(/^数\s*(?:亿|万)(?:元|人民币|美元|美金)?[，,、\s]*/g, "")
    .replace(/^[:：，,、\s为由]+/g, "")
    .replace(/联合$/g, "")
    .replace(/(?:等机构?|等投资方|参与|领投|跟投|参投|独家注资).*$/g, "")
    .replace(/，?(?:融资金额|金额|估值|投前|投后|轮次).*$/g, "")
    .replace(/[（(]\s*$/g, "")
    .replace(/^\s*[）)]/g, "")
    .replace(/[。；;，,、\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!value || /^(?:19|20)\d{2}年(?:\d{1,2}月(?:\d{1,2}日)?)?$/.test(value) || /(估值|金额|融资|出让|股权|ESOP|deal|structure)/i.test(value)) return "";
  return value;
}

function formatFinancingRound(round) {
  const parts = [];
  if (round.date) parts.push(round.date);
  parts.push(round.round);
  if (round.amount) parts.push(`金额：${round.amount}`);
  if (round.valuation) parts.push(round.valuation);
  if (round.investors) parts.push(`投资方：${round.investors}`);
  const body = parts.filter(Boolean).join("｜");
  const citations = Array.from(new Set(round.citations || [])).slice(0, 3).join(" ");
  return `${body}${citations ? ` ${citations}` : ""}`.trim();
}

function formatFinancingRoundTableRow(round) {
  const citations = Array.from(new Set(round.citations || [])).slice(0, 3).join(" ");
  const valuation = [round.valuation || "", citations].filter(Boolean).join(" ");
  return `| ${escapeMarkdownTableCell(round.date || "-")} | ${escapeMarkdownTableCell(round.round || "-")} | ${escapeMarkdownTableCell(round.amount || "-")} | ${escapeMarkdownTableCell(round.investors || "-")} | ${escapeMarkdownTableCell(valuation || "-")} |`;
}

function escapeMarkdownTableCell(value) {
  return escapeTableCell(String(value || "-").replace(/｜/g, "|").trim() || "-");
}

module.exports = {
  createFinancingNormalizer,
  dedupeFinancingRounds,
  mergeFinancingRound,
  normalizeFinancingRound,
  formatFinancingRound,
  formatFinancingRoundTableRow
};
