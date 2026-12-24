"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildFinancingDataRows,
  hasFinancingDataStructure
} = require("../report/entry-pdf-financing-renderer.js");

test("entry PDF financing renderer matches webpage structured financing columns", () => {
  const structure = {
    kind: "financingData",
    section: "本轮融资",
    rounds: [{
      date: "2026年7月",
      round: "D轮",
      amount: "$105 million",
      investors: "KKR",
      valuation: "",
      useOfFunds: "扩展 AI 运营助手"
    }]
  };

  assert.equal(hasFinancingDataStructure(structure), true);
  assert.deepEqual(buildFinancingDataRows(structure, "本轮融资"), [
    ["时间", "轮次", "金额", "投资方", "估值", "资金用途"],
    ["2026年7月", "D轮", "$105 million", "KKR", "-", "扩展 AI 运营助手"]
  ]);
});

test("entry PDF financing history omits current-round-only use-of-funds column", () => {
  assert.deepEqual(buildFinancingDataRows({
    kind: "financingData",
    section: "融资历史",
    rounds: [{ date: "2025年1月", round: "C轮", amount: "$20M", investors: "Fund A" }]
  }, "融资历史"), [
    ["时间", "轮次", "投资方", "融资金额", "估值"],
    ["2025年1月", "C轮", "Fund A", "$20M", "-"]
  ]);
  assert.equal(hasFinancingDataStructure({ kind: "financingData", rounds: [] }), false);
});
