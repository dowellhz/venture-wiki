"use strict";

const FINANCING_FIELD_DUMP_LABELS = ["公司名称", "融资日期", "融资轮次", "融资金额", "投资方"];

function isFinancingFieldDump(value = "") {
  const text = clean(value);
  if (!text) return false;
  const head = text.slice(0, 260);
  const matched = FINANCING_FIELD_DUMP_LABELS.filter((label) => new RegExp(`${label}\\s*[:：]`).test(head));
  if (matched.length >= 3) return true;
  return /公司名称\s*[:：].{0,80}融资(?:日期|轮次|金额)\s*[:：]/.test(head)
    && /投资方\s*[:：]/.test(head);
}

function clean(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  isFinancingFieldDump
};
