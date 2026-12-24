const ORDERED_FINANCING_ROUNDS = ["天使轮", "Pre-A轮", "A轮", "B轮", "C轮", "D轮", "E轮", "F轮", "G轮", "H轮", "I轮", "J轮"];

function buildFinancingRoundSupplementQueries(companyName, text, options = {}) {
  const name = chooseSearchCompanyName(companyName, text, options);
  if (!name) return [];
  const value = String(text || "");
  const rounds = inferFinancingRoundsToSearch(value, options);
  const queries = rounds.map((round) => ({
    section: "融资历史",
    key: `${round}补搜`,
    query: buildRoundQuery(name, round)
  }));
  if (options.includeGeneralQueries) {
    queries.push(...buildGeneralFinancingQueries(name, options));
  }
  return dedupeQueries(queries);
}

function buildRoundQuery(companyName, round) {
  if (looksLikeEnglishName(companyName)) {
    return `${companyName} ${toEnglishRound(round)} funding financing raised investment investors amount valuation news`.trim();
  }
  return `${companyName} ${round} 融资 融资历史 获投 投资方 金额 估值 新闻 公告`.trim();
}

function toEnglishRound(round) {
  const map = {
    天使轮: "Angel round",
    "Pre-A轮": "Pre-Series A",
    A轮: "Series A",
    B轮: "Series B",
    C轮: "Series C",
    D轮: "Series D",
    E轮: "Series E",
    F轮: "Series F",
    G轮: "Series G",
    H轮: "Series H",
    I轮: "Series I",
    J轮: "Series J"
  };
  return map[round] || round;
}

function buildGeneralFinancingQueries(companyName, options = {}) {
  const name = String(companyName || "").trim();
  if (!name) return [];
  const maxQueries = Number.isFinite(Number(options.maxGeneralQueries)) ? Math.max(1, Number(options.maxGeneralQueries)) : 3;
  const queries = looksLikeEnglishName(name)
    ? [
        `${name} funding financing raised investment investors amount valuation`,
        `${name} financing history funding rounds venture capital shareholders`,
        `${name} raised funding round news press release`
      ]
    : [
        `${name} 融资 融资历史 获投 投资方 金额 估值`,
        `${name} 历史融资 股东 投资机构 轮次 新闻`,
        `${name} 获投 融资 轮次 新闻 公告`
      ];
  return queries.slice(0, maxQueries).map((query, index) => ({
    section: "融资历史",
    key: `融资概览${index + 1}补搜`,
    query: query.trim()
  }));
}

function dedupeQueries(queries = []) {
  const seen = new Set();
  return queries.filter((item) => {
    const query = String(item?.query || "").trim();
    if (!query || seen.has(query)) return false;
    seen.add(query);
    return true;
  });
}

function chooseSearchCompanyName(companyName, text, options = {}) {
  const configured = String(options.searchCompanyName || "").trim();
  if (configured) return configured;
  const base = String(companyName || "").trim();
  if (!base) return "";
  if (!looksLikeEnglishName(base)) return base;
  return findLongEnglishCompanyName(base, text) || base;
}

function findLongEnglishCompanyName(companyName, text) {
  const base = String(companyName || "").trim();
  const value = String(text || "");
  if (!base || !value) return "";
  const escaped = escapeRegExp(base);
  const candidates = [];
  const pattern = new RegExp(`\\b${escaped}(?:\\s+[A-Z][A-Za-z0-9&.,'-]{1,40}){1,4}\\b`, "g");
  let match;
  while ((match = pattern.exec(value))) {
    const candidate = cleanupEnglishNameCandidate(match[0]);
    if (candidate && candidate !== base) candidates.push(candidate);
  }
  const preferred = candidates
    .filter((item) => /\b(Semiconductor|Bio|Biotech|Robotics|AI|Systems|Technologies|Labs|Inc|Corporation|Corp|Limited|Ltd)\b/i.test(item))
    .sort((a, b) => b.length - a.length)[0];
  return preferred || candidates.sort((a, b) => b.length - a.length)[0] || "";
}

function cleanupEnglishNameCandidate(value) {
  const cleaned = String(value || "")
    .replace(/[，。；;:：、）)】\]]+$/g, "")
    .replace(/\s+(begins|completed|expands|fuels|raises|raised|secures|secured|showcases|appoints|announces|announced|funding|financing|with|for|by|from|to|and)\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const suffixMatch = cleaned.match(/^(.+?\b(?:Semiconductor|Bio|Biotech|Robotics|AI|Systems|Technologies|Labs|Inc|Corporation|Corp|Limited|Ltd)\b(?:,?\s+Inc\.?)?)/i);
  return (suffixMatch ? suffixMatch[1] : cleaned).replace(/[,.]+$/g, "").trim();
}

function looksLikeEnglishName(value) {
  const text = String(value || "").trim();
  return /^[A-Za-z0-9][A-Za-z0-9\s&.,'’()-]*$/.test(text) && /[A-Za-z]/.test(text);
}

function inferFinancingRoundsToSearch(text, options = {}) {
  const value = String(text || "");
  const existingRounds = detectExistingRounds(value);
  const highestIndex = highestDetectedRoundIndex(existingRounds);
  const hasExplicitLaterRound = highestIndex >= 2;
  const hasIncompleteHistorySignal = hasFinancingHistorySignal(value) && hasIncompleteRoundSignal(value);
  if (!hasExplicitLaterRound && !hasIncompleteHistorySignal) return [];

  if (hasExplicitLaterRound) {
    const rounds = ORDERED_FINANCING_ROUNDS
      .slice(0, Math.min(highestIndex + 1, ORDERED_FINANCING_ROUNDS.length));
    return options.excludeKnownRounds === true
      ? rounds.filter((round) => !existingRounds.has(round))
      : rounds;
  }
  const maxQueries = Number.isFinite(Number(options.maxQueries)) ? Math.max(1, Number(options.maxQueries)) : 3;
  return ["A轮", "B轮", "C轮"].slice(0, maxQueries);
}

function detectExistingRounds(text) {
  const value = String(text || "");
  const rounds = new Set();
  for (const round of ORDERED_FINANCING_ROUNDS) {
    if (new RegExp(escapeRegExp(round), "i").test(value)) rounds.add(round);
  }
  if (/\b(?:angel|seed)\b/i.test(value)) rounds.add("天使轮");
  if (/\bpre[-\s]?series[-\s]?a\b|\bpre[-\s]?a\b/i.test(value)) rounds.add("Pre-A轮");
  const seriesMatches = value.match(/\bseries\s+([A-J])\+?\b/gi) || [];
  for (const match of seriesMatches) {
    const letter = match.match(/([A-J])\+?\b/i)?.[1]?.toUpperCase();
    const round = letter ? `${letter}轮` : "";
    if (ORDERED_FINANCING_ROUNDS.includes(round)) rounds.add(round);
  }
  const alphaMatches = value.match(/[A-J](?:\+{1,2})?轮/g) || [];
  for (const match of alphaMatches) {
    const base = `${match[0].charAt(0).toUpperCase()}轮`;
    if (ORDERED_FINANCING_ROUNDS.includes(base)) rounds.add(base);
  }
  if (/Pre[-\s]?A轮?/i.test(value)) rounds.add("Pre-A轮");
  if (/(?:pre[-\s]?IPO|IPO|港股IPO|港交所|上市|递表|招股书|上市申请|公开发售|科创板|创业板|纳斯达克|NYSE|NASDAQ)/i.test(value)) {
    rounds.add("E轮");
  }
  return rounds;
}

function highestDetectedRoundIndex(existingRounds) {
  let max = -1;
  for (const round of existingRounds || []) {
    const index = ORDERED_FINANCING_ROUNDS.indexOf(round);
    if (index > max) max = index;
  }
  return max;
}

function hasFinancingHistorySignal(text) {
  return /融资|投资方|投资机构|领投|跟投|注资|风投|创投/i.test(String(text || ""));
}

function hasIncompleteRoundSignal(text) {
  const value = String(text || "");
  return /连续[^。；;\n]{0,30}融资|每年[^。；;\n]{0,20}融资|一年(?:间)?再获投资|多轮融资|历史融资|过往融资|早期(?:融资|投资)|多家[^。；;\n]{0,30}(?:风投|投资|机构)|投资押注|自20\d{2}年以来[^。；;\n]{0,40}融资|连续第[一二三四五六七八九十\d]+年[^。；;\n]{0,20}投资/i.test(value);
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  ORDERED_FINANCING_ROUNDS,
  buildFinancingRoundSupplementQueries,
  buildGeneralFinancingQueries,
  inferFinancingRoundsToSearch,
  detectExistingRounds,
  chooseSearchCompanyName,
  buildRoundQuery
};
