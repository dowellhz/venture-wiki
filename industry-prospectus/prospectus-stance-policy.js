"use strict";

const FUNDAMENTAL_STANCES = Object.freeze(["明确看好", "条件性看好", "中性观察", "谨慎", "回避"]);

function formatProspectusStanceRequirement() {
  return `基本面判断必须单独写成“基本面判断：<判断>”，其中<判断>只能是：${FUNDAMENTAL_STANCES.join("、")}。不得把公司描述、理由或“谨慎观察”等非枚举措辞放在判断值之前。`;
}

function normalizeProspectusFundamentalStance(markdown = "") {
  const lines = String(markdown || "").split("\n");
  const index = lines.findIndex((line) => /基本面判断\s*[：:]/u.test(stripMarkup(line)));
  if (index < 0) return { report: String(markdown || ""), changed: false, stance: "" };
  const plain = stripMarkup(lines[index]);
  const exact = FUNDAMENTAL_STANCES.find((stance) => new RegExp(`基本面判断\\s*[：:]\\s*${stance}(?:[。；;，,]|$)`, "u").test(plain));
  if (exact) return { report: String(markdown || ""), changed: false, stance: exact };
  const stance = resolveExplicitStance(plain);
  if (!stance) return { report: String(markdown || ""), changed: false, stance: "" };
  const separator = plain.search(/[：:]/u);
  const explanation = separator >= 0 ? plain.slice(separator + 1).trim() : "";
  lines[index] = `**基本面判断**：${stance}。${explanation}`.replace(/。+$/u, "。");
  return { report: lines.join("\n"), changed: true, stance };
}

function resolveExplicitStance(value = "") {
  const text = String(value || "");
  if (/(?:评级|判断|结论)(?:为|是)?谨慎观察/u.test(text) || /偏谨慎/u.test(text)) return "谨慎";
  return FUNDAMENTAL_STANCES.find((stance) => text.includes(stance)) || "";
}

function stripMarkup(value = "") {
  return String(value || "").replace(/[\*_`『』「」“”"']/gu, "");
}

module.exports = {
  FUNDAMENTAL_STANCES,
  formatProspectusStanceRequirement,
  normalizeProspectusFundamentalStance
};
