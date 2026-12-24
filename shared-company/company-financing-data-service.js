const {
  createFinancingNormalizer,
  normalizeFinancingRound
} = require("../normalizers/financing-normalizer.js");
const { normalizeCompactMarkdownTables } = require("../text/markdown-table-normalizer.js");
const {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  FINANCING_SECTIONS,
  FIELD_ALIASES,
  FIELD_FOR_HEADER
} = require("./company-financing-constants.js");
const { buildFinancingExtractionInstruction } = require("./company-financing-extraction-instruction.js");
const { cleanCell, stripEmptyFields, tableCell } = require("./company-financing-cell-utils.js");
const {
  hasFinancingRoundLabel,
  normalizeFinancingEvent,
  normalizeFinancingEvents,
  normalizeFinancingRowFields
} = require("./company-financing-event-model.js");
const {
  fundingRoundProgressionRank
} = require("./funding/funding-round-normalizer.js");

function buildFinancingSectionData(text, existing, options = {}) {
  const current = normalizeFinancingDataStructure(existing, options);
  if (current) return current;
  const parsed = parseFinancingText(text, options);
  return normalizeFinancingDataStructure(parsed, options);
}

function getFinancingSectionData(source = {}, section = FINANCING_HISTORY_SECTION) {
  return normalizeFinancingDataStructure(source?.formattedSections?.[section], { section })
    || normalizeFinancingDataStructure(source?.[section], { section })
    || buildFinancingSectionData(source?.sections?.[section] || source?.[section] || "", null, { section });
}

function normalizeFinancingDataStructure(value, options = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const section = normalizeSectionName(options.section || value.section);
  const events = normalizeFinancingEvents(value, { section });
  const rows = eventsToRows(events, section);
  if (!rows.length) return null;
  return {
    kind: "financingData",
    section,
    rounds: normalizeRowsForSection(dedupeRows(rows), section)
  };
}

function eventsToRows(events = [], section = FINANCING_HISTORY_SECTION) {
  return events
    .filter((event) => isRenderableFinancingEvent(event))
    .map((event) => normalizeFinancingRow(event, section))
    .filter(Boolean);
}

function isRenderableFinancingEvent(event = {}) {
  return ["financing_round", "ipo", "listing"].includes(event.type);
}

function normalizeRowsForSection(rows, section) {
  if (section !== CURRENT_FINANCING_SECTION) return rows;
  const ranked = (rows || [])
    .filter((row) => row && (
      row.round
      || row.amount
      || row.equityInvestors
      || row.debtProviders
      || row.valuation
      || row.useOfFunds
    ))
    .sort(compareCurrentFinancingRows);
  return ranked.slice(0, 1);
}

function compareCurrentFinancingRows(a, b) {
  const leftDate = financingDateScore(a.date);
  const rightDate = financingDateScore(b.date);
  if (leftDate && rightDate) return rightDate - leftDate;
  const roundDelta = financingRoundRank(b.round) - financingRoundRank(a.round);
  if (roundDelta) return roundDelta;
  const dateDelta = rightDate - leftDate;
  if (dateDelta) return dateDelta;
  const richnessDelta = financingRowRichness(b) - financingRowRichness(a);
  if (richnessDelta) return richnessDelta;
  return 0;
}

function financingDateScore(value) {
  const text = cleanCell(value);
  const match = text.match(/(20\d{2}|19\d{2})(?:[年\-\/.](\d{1,2}))?(?:[月\-\/.](\d{1,2}))?/);
  if (!match) return 0;
  const year = Number(match[1]);
  const month = Number(match[2] || 12);
  const day = Number(match[3] || 28);
  return year * 10000 + month * 100 + day;
}

function financingRoundRank(value) {
  return fundingRoundProgressionRank(value);
}

function financingRowRichness(row = {}) {
  return [
    "date",
    "round",
    "amount",
    "transactionQualifier",
    "equityInvestors",
    "debtProviders",
    "otherParticipants",
    "valuation",
    "useOfFunds"
  ]
    .reduce((sum, key) => sum + (cleanCell(row[key]) ? cleanCell(row[key]).length : 0), 0);
}

function financingDataToMarkdownText(value, options = {}) {
  const normalized = normalizeFinancingDataStructure(value, options);
  if (!normalized) return "";
  const includeUseOfFunds = normalized.section === CURRENT_FINANCING_SECTION
    || normalized.rounds.some((round) => round.useOfFunds);
  const headers = ["时间", "轮次", "金额"];
  if (normalized.rounds.some((round) => round.transactionQualifier)) headers.push("交易阶段");
  headers.push("股权投资方");
  if (normalized.rounds.some((round) => round.debtProviders)) headers.push("债务资金方");
  if (normalized.rounds.some((round) => round.otherParticipants)) headers.push("其他参与方");
  headers.push("估值");
  if (includeUseOfFunds) headers.push("资金用途");
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...normalized.rounds.map((round) => `| ${headers.map((header) => tableCell(round[FIELD_FOR_HEADER[header]])).join(" | ")} |`)
  ].join("\n");
}

function hasValidFinancingData(value, options = {}) {
  return scoreFinancingData(value, options).valid;
}

function scoreFinancingData(value, options = {}) {
  const normalized = normalizeFinancingDataStructure(value, options);
  if (!normalized) return { valid: false, score: 0, rows: 0 };
  const rows = normalized.rounds.filter((round) => (
    round.round
    || round.amount
    || round.equityInvestors
    || round.debtProviders
    || round.valuation
  ));
  const validRoundRows = rows.filter((round) => hasFinancingRoundLabel(round.round, normalized.section));
  const score = rows.reduce((sum, round) => {
    return sum
      + (round.date ? 1 : 0)
      + (round.round ? 2 : 0)
      + (round.amount ? 1 : 0)
      + (round.equityInvestors ? 2 : 0)
      + (round.debtProviders ? 2 : 0)
      + (round.otherParticipants ? 1 : 0)
      + (round.valuation ? 1 : 0)
      + (round.useOfFunds ? 1 : 0);
  }, 0);
  const valid = normalized.section === FINANCING_HISTORY_SECTION
    ? validRoundRows.length > 0
    : rows.length > 0;
  return { valid, score, rows: rows.length, validRoundRows: validRoundRows.length };
}

function parseFinancingText(text, options = {}) {
  const section = normalizeSectionName(options.section);
  const source = normalizeCompactMarkdownTables(String(text || "").trim());
  if (!source) return null;
  const rounds = [
    ...parseMarkdownTables(source, section),
    ...parseNormalizerRounds(source)
  ];
  return rounds.length ? { kind: "financingData", section, rounds } : null;
}

function parseMarkdownTables(text, section) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const rounds = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!isTableLine(line)) continue;
    const next = lines[index + 1]?.trim() || "";
    if (!isSeparatorLine(next)) continue;
    const headers = parseTableCells(line);
    const map = buildHeaderMap(headers);
    if (!map.round && !map.amount && !map.equityInvestors && !map.debtProviders) continue;
    index += 2;
    while (index < lines.length && isTableLine(lines[index].trim())) {
      const cells = parseTableCells(lines[index]);
      const round = rowFromCells(cells, map, section);
      if (round) rounds.push(round);
      index += 1;
    }
    index -= 1;
  }
  return rounds;
}

function parseNormalizerRounds(text) {
  const normalizer = createFinancingNormalizer({ splitSectionFragments });
  return normalizer.extractFinancingRounds(text).map((round) => ({
    date: round.date || "",
    round: round.round || "",
    amount: round.amount || "",
    equityInvestors: round.investors || "",
    valuation: round.valuation || "",
    citations: round.citations || []
  }));
}

function splitSectionFragments(text) {
  return String(text || "")
    .split(/\n{2,}|(?<=。|；|;)/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function rowFromCells(cells, map, section) {
  const round = {
    date: pickCell(cells, map.date),
    round: normalizeFinancingRound(pickCell(cells, map.round)),
    amount: pickCell(cells, map.amount),
    equityInvestors: pickCell(cells, map.equityInvestors),
    debtProviders: pickCell(cells, map.debtProviders),
    otherParticipants: pickCell(cells, map.otherParticipants),
    transactionQualifier: pickCell(cells, map.transactionQualifier),
    valuation: pickCell(cells, map.valuation),
    useOfFunds: section === CURRENT_FINANCING_SECTION ? pickCell(cells, map.useOfFunds) : ""
  };
  return normalizeFinancingRow(round, section);
}

function normalizeFinancingRow(row, section) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const originalRound = cleanCell(row.round || row.stage || row["轮次"] || row["阶段"]);
  const event = normalizeFinancingEvent(row, { section });
  if (!event || !isRenderableFinancingEvent(event)) return null;
  const next = normalizeFinancingRowFields(row, section, originalRound);
  if (
    !next.date
    && !next.round
    && !next.amount
    && !next.equityInvestors
    && !next.debtProviders
    && !next.otherParticipants
    && !next.valuation
    && !next.useOfFunds
  ) return null;
  return stripEmptyFields({
    ...next,
    sourceRefs: event.sourceRefs,
    fieldEvidence: event.fieldEvidence,
    participantReviewStatus: event.participantReviewStatus,
    reviewStatus: event.reviewStatus
  });
}

function dedupeRows(rows) {
  const byKey = new Map();
  for (const row of rows) {
    const key = [row.date, row.round, row.amount, row.transactionQualifier].filter(Boolean).join("|")
      || [row.round, row.equityInvestors, row.debtProviders].filter(Boolean).join("|");
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeRow(existing, row) : stripEmptyFields(row));
  }
  return Array.from(byKey.values());
}

function mergeRow(a, b) {
  return stripEmptyFields({
    date: longer(a.date, b.date),
    round: longer(a.round, b.round),
    amount: longer(a.amount, b.amount),
    equityInvestors: longer(a.equityInvestors, b.equityInvestors),
    debtProviders: longer(a.debtProviders, b.debtProviders),
    otherParticipants: longer(a.otherParticipants, b.otherParticipants),
    transactionQualifier: longer(a.transactionQualifier, b.transactionQualifier),
    valuation: longer(a.valuation, b.valuation),
    useOfFunds: longer(a.useOfFunds, b.useOfFunds)
  });
}

function longer(a, b) {
  const left = cleanCell(a);
  const right = cleanCell(b);
  return right.length > left.length ? right : left;
}

function buildHeaderMap(headers) {
  const map = {};
  headers.forEach((header, index) => {
    const key = Object.entries(FIELD_ALIASES).find(([, pattern]) => pattern.test(cleanCell(header)))?.[0];
    if (key && map[key] == null) map[key] = index;
  });
  return map;
}

function pickCell(cells, index) {
  return index == null ? "" : cleanCell(cells[index]);
}

function parseTableCells(line) {
  return String(line || "")
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map(cleanCell);
}

function isTableLine(line) {
  return /^\|.+\|$/.test(String(line || "").trim());
}

function isSeparatorLine(line) {
  const cells = String(line || "")
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => String(cell || "").trim());
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function normalizeSectionName(section) {
  return section === CURRENT_FINANCING_SECTION ? CURRENT_FINANCING_SECTION : FINANCING_HISTORY_SECTION;
}

module.exports = {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  FINANCING_SECTIONS,
  buildFinancingSectionData,
  getFinancingSectionData,
  normalizeFinancingDataStructure,
  normalizeFinancingEvents,
  normalizeFinancingEvent,
  financingDataToMarkdownText,
  hasValidFinancingData,
  scoreFinancingData,
  hasFinancingRoundLabel,
  buildFinancingExtractionInstruction,
  financingDateScore,
  financingRoundRank
};
