"use strict";

const { renderTable } = require("./entry-pdf-layout.js");

function hasFinancingDataStructure(structure = null) {
  return structure?.kind === "financingData"
    && Array.isArray(structure.rounds)
    && structure.rounds.length > 0;
}

function buildFinancingDataRows(structure = {}, title = "") {
  const rounds = Array.isArray(structure.rounds) ? structure.rounds : [];
  if (!rounds.length) return [];
  const section = String(title || structure.section || "").trim();
  const includeUseOfFunds = section === "本轮融资"
    || rounds.some((round) => cellValue(round?.useOfFunds));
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
  return [
    columns.map(([label]) => label),
    ...rounds.map((round) => columns.map(([, key]) => cellValue(round?.[key]) || "-"))
  ];
}

function renderFinancingDataStructure(doc, structure = {}, title = "") {
  const rows = buildFinancingDataRows(structure, title);
  if (!rows.length) return;
  renderTable(doc, rows);
}

function estimateFinancingDataStartHeight(structure = {}, title = "") {
  const rows = buildFinancingDataRows(structure, title);
  if (!rows.length) return 0;
  return rows.length > 2 ? 86 : 64;
}

function cellValue(value = "") {
  return String(value ?? "").trim();
}

module.exports = {
  buildFinancingDataRows,
  estimateFinancingDataStartHeight,
  hasFinancingDataStructure,
  renderFinancingDataStructure
};
