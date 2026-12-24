const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingNormalizer } = require("../normalizers/financing-normalizer.js");

const normalizer = createFinancingNormalizer({
  splitSectionFragments: (text) => String(text || "").split(/\n+|。|；/).map((item) => item.trim()).filter(Boolean)
});

test("financing normalizer formats rounds as markdown table", () => {
  const text = "2018年3月 pre-A轮 金额：1400万人民币 投资方：朗玛峰、磐霖 投后估值7000万人民币 [S1]\n2019年10月 A轮 金额：4900万人民币 投资方：磐霖、易津等 投后估值1.89亿人民币 [S1]";
  const formatted = normalizer.formatFinancingHistoryText(text);

  assert.match(formatted, /^\| 时间 \| 轮次 \| 金额 \| 投资方 \| 估值 \|/);
  assert.match(formatted, /\| --- \| --- \| --- \| --- \| --- \|/);
  assert.match(formatted, /\| 2018年3月 \| Pre-A轮 \| 1400万人民币 \| 朗玛峰、磐霖 \| 投后估值7000万人民币 \[S1] \|/);
  assert.match(formatted, /\| 2019年10月 \| A轮 \| 4900万人民币 \| 磐霖、易津等 \| 投后估值1\.89亿人民币 \[S1] \|/);
  assert.equal(formatted.split("\n").length, 4);
});

test("financing normalizer dedupes same date and round", () => {
  const formatted = normalizer.formatFinancingHistoryText("2025年5月 A轮 金额：数亿元 投资方：美团战投 [S1]\n2025年5月 A轮 投资方：美团战投 [S2]");

  assert.equal(formatted.split("\n").length, 3);
  assert.match(formatted, /\[S1] \[S2]/);
});

test("financing normalizer preserves seed extension rounds", () => {
  const rounds = normalizer.extractFinancingRounds(
    "2025年1月 种子轮 金额：1000万元\n2026年7月 种子++轮 金额：3000万元"
  );

  assert.deepEqual(rounds.map((round) => round.round), ["种子轮", "种子++轮"]);
});

test("financing normalizer recognizes English pre-Series rounds", () => {
  const rounds = normalizer.extractFinancingRounds(
    "2019年3月 pre-Series A 金额：150 million yen\n2024年7月 Pre-Series B 金额：1.58 billion yen"
  );

  assert.deepEqual(rounds.map((round) => round.round), ["Pre-A轮", "Pre-B轮"]);
});
