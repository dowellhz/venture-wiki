"use strict";
const { escapeTableCell } = require("../shared/markdown-table-cell.js");

const { isEarlyStageRound } = require("./weekly-financing-digest-selection.js");
const { parseFinancingAmountCny } = require("./currency-parser.js");

function renderMarketThermometer(events = [], cnEvents = [], overseasEvents = [], growth = {}) {
  const disclosed = events.map((event) => ({ event, amount: parseFinancingAmountCny(event.financingAmount) }))
    .filter((item) => item.amount > 0)
    .sort((left, right) => right.amount - left.amount);
  const rawAmount = disclosed.reduce((sum, item) => sum + item.amount, 0);
  const largest = disclosed[0];
  const dominant = Boolean(largest && rawAmount && largest.amount / rawAmount >= 0.5);
  const adjustedAmount = dominant ? rawAmount - largest.amount : rawAmount;
  const latestBuckets = Array.isArray(growth?.buckets) ? growth.buckets.slice(-4) : [];
  const averageEvents = latestBuckets.length
    ? latestBuckets.reduce((sum, bucket) => sum + Number(bucket.eventCount || 0), 0) / latestBuckets.length
    : null;
  return [
    "| 指标 | 原始口径 | 调整口径 / 基线 |",
    "|---|---:|---|",
    `| 融资事件 | ${events.length} 起 | 中国 ${cnEvents.length} 起、海外 ${overseasEvents.length} 起 |`,
    `| 披露金额 | ${formatCnyAmount(rawAmount)} | ${dominant ? `剔除 ${escapeTable(companyName(largest.event))} 后${formatCnyAmount(adjustedAmount)}` : "没有单笔占比超过 50% 的事件"} |`,
    `| 金额披露 | ${disclosed.length}/${events.length} 起 | 披露率 ${events.length ? Math.round(disclosed.length / events.length * 100) : 0}% |`,
    `| 早期融资 | ${countEarly(events)} 起 | ${events.length ? Math.round(countEarly(events) / events.length * 100) : 0}% |`,
    `| 最近四周事件基线 | 本周 ${events.length} 起 | ${Number.isFinite(averageEvents) ? `四周均值 ${trimNumber(averageEvents)} 起` : "历史数据不可用"} |`,
    "",
    "**口径说明：** 调整口径只处理可确定的单笔金额扭曲；疑似重复主体在没有实体核验结论前不自动删除。"
  ];
}

function formatCnyAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return "未披露";
  if (amount >= 100_000_000) return `约 ${trimNumber(amount / 100_000_000)} 亿元`;
  if (amount >= 10_000) return `约 ${trimNumber(amount / 10_000)} 万元`;
  return `约 ${Math.round(amount)} 元`;
}

function countEarly(events) {
  return events.filter((event) => isEarlyStageRound(event.financingRound)).length;
}

function trimNumber(value) {
  return Number(value).toFixed(2).replace(/\.?0+$/u, "");
}

function companyName(event) {
  return cleanText(event?.companyName || event?.displayName || "未命名公司");
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function escapeTable(value) {
  return escapeTableCell(cleanText(value));
}

module.exports = {
  renderMarketThermometer
};
