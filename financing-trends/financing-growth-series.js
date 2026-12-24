"use strict";

const { parseFinancingAmountCny } = require("../weekly-financing/currency-parser.js");

const DEFAULT_BUCKET_COUNT = 12;
const MAX_BUCKET_COUNT = 12;
const MIN_AMOUNT_GROWTH_DISCLOSURE_RATE = 0.4;
const DAY_MS = 24 * 60 * 60 * 1000;

function buildFinancingGrowthSeries(events = [], options = {}) {
  const period = options.period === "weekly" ? "weekly" : "monthly";
  const bucketCount = clampBucketCount(options.bucketCount);
  const buckets = period === "weekly"
    ? buildWeeklyBuckets(options, bucketCount)
    : buildMonthlyBuckets(options, bucketCount);
  const normalizedEvents = (Array.isArray(events) ? events : [])
    .map(normalizeGrowthEvent)
    .filter(Boolean);
  assignEventsToBuckets(normalizedEvents, buckets);
  const completedBuckets = buckets.map((bucket, index) => finalizeBucket(bucket, buckets[index - 1]));
  return {
    schemaVersion: 1,
    period,
    bucketCount: completedBuckets.length,
    from: completedBuckets[0]?.from || "",
    to: completedBuckets.at(-1)?.to || "",
    disclosurePolicy: {
      undisclosedAmountTreatment: "missing",
      minimumAmountGrowthDisclosureRate: MIN_AMOUNT_GROWTH_DISCLOSURE_RATE
    },
    buckets: completedBuckets,
    charts: buildGrowthCharts(completedBuckets, { period }),
    warnings: buildGrowthWarnings(completedBuckets)
  };
}

function resolveFinancingGrowthWindow(options = {}) {
  const period = options.period === "weekly" ? "weekly" : "monthly";
  const bucketCount = clampBucketCount(options.bucketCount);
  const buckets = period === "weekly"
    ? buildWeeklyBuckets(options, bucketCount)
    : buildMonthlyBuckets(options, bucketCount);
  return {
    from: buckets[0]?.from || "",
    to: buckets.at(-1)?.to || ""
  };
}

function buildWeeklyBuckets(options, bucketCount) {
  const reportTo = parseDateKey(options.to || options.toDate) || todayDateKey();
  const reportFrom = parseDateKey(options.from || options.fromDate);
  const latestToOrdinal = dateOrdinal(reportTo);
  const explicitFromOrdinal = reportFrom ? dateOrdinal(reportFrom) : null;
  const latestFromOrdinal = explicitFromOrdinal !== null
    && explicitFromOrdinal <= latestToOrdinal
    && latestToOrdinal - explicitFromOrdinal <= 7 * DAY_MS
    ? explicitFromOrdinal
    : latestToOrdinal - 6 * DAY_MS;
  return Array.from({ length: bucketCount }, (_unused, index) => {
    const reverseIndex = bucketCount - index - 1;
    const fromOrdinal = latestFromOrdinal - reverseIndex * 7 * DAY_MS;
    const toOrdinal = latestToOrdinal - reverseIndex * 7 * DAY_MS;
    const from = ordinalDateKey(fromOrdinal);
    const to = ordinalDateKey(toOrdinal);
    return createBucket({
      key: from,
      label: shortWeekLabel(from, to),
      from,
      to
    });
  });
}

function buildMonthlyBuckets(options, bucketCount) {
  const reportTo = parseDateKey(options.to || options.toDate) || todayDateKey();
  const parsedTo = dateParts(reportTo);
  const currentMonthComplete = parsedTo.day === daysInMonth(parsedTo.year, parsedTo.month);
  const lastMonthOrdinal = monthOrdinal(parsedTo.year, parsedTo.month) - (currentMonthComplete ? 0 : 1);
  return Array.from({ length: bucketCount }, (_unused, index) => {
    const ordinal = lastMonthOrdinal - (bucketCount - index - 1);
    const { year, month } = monthParts(ordinal);
    const from = formatDateKey(year, month, 1);
    const to = formatDateKey(year, month, daysInMonth(year, month));
    return createBucket({
      key: `${year}-${String(month).padStart(2, "0")}`,
      label: `${String(year).slice(-2)}-${String(month).padStart(2, "0")}`,
      from,
      to
    });
  });
}

function createBucket({ key, label, from, to }) {
  return {
    key,
    label,
    from,
    to,
    eventCount: 0,
    disclosedCount: 0,
    totalDisclosedAmountCny: 0
  };
}

function normalizeGrowthEvent(event = {}) {
  const date = parseDateKey(event.financingDate || event.date || event.createdAt || event.updatedAt);
  if (!date) return null;
  const amount = Math.max(0, Math.round(parseFinancingAmountCny(event.financingAmount || event.amountLabel || event.amount)) || 0);
  return { date, amount };
}

function assignEventsToBuckets(events, buckets) {
  for (const event of events) {
    const bucket = buckets.find((candidate) => event.date >= candidate.from && event.date <= candidate.to);
    if (!bucket) continue;
    bucket.eventCount += 1;
    if (event.amount > 0) {
      bucket.disclosedCount += 1;
      bucket.totalDisclosedAmountCny += event.amount;
    }
  }
}

function finalizeBucket(bucket, previous) {
  const disclosureRate = bucket.eventCount ? bucket.disclosedCount / bucket.eventCount : 0;
  const previousDisclosureRate = previous?.eventCount ? previous.disclosedCount / previous.eventCount : 0;
  const amountGrowthComparable = Boolean(
    previous
    && bucket.disclosedCount
    && previous.disclosedCount
    && disclosureRate >= MIN_AMOUNT_GROWTH_DISCLOSURE_RATE
    && previousDisclosureRate >= MIN_AMOUNT_GROWTH_DISCLOSURE_RATE
  );
  return {
    ...bucket,
    disclosureRate,
    eventGrowthPercent: previous ? percentageChange(bucket.eventCount, previous.eventCount) : null,
    amountGrowthPercent: amountGrowthComparable
      ? percentageChange(bucket.totalDisclosedAmountCny, previous.totalDisclosedAmountCny)
      : null
  };
}

function buildGrowthCharts(buckets, { period }) {
  if (buckets.length < 2) return [];
  const cadence = period === "weekly" ? "周" : "月";
  const latest = buckets.at(-1);
  const eventChart = {
    id: `${period}-event-count-growth`,
    kind: "line",
    title: `最近 ${buckets.length} 个${cadence}融资事件数走势`,
    takeaway: growthTakeaway(latest.eventGrowthPercent, "融资事件数"),
    categories: buckets.map((bucket) => bucket.label),
    unit: "起",
    series: [{
      name: "融资事件数",
      values: buckets.map((bucket) => bucket.eventCount),
      rawValues: buckets.map((bucket) => `${bucket.eventCount} 起`)
    }],
    bucketKeys: buckets.map((bucket) => bucket.key)
  };
  const amountDisplay = amountDisplayUnit(buckets);
  const amountValues = buckets.map((bucket) => (
    bucket.disclosedCount ? bucket.totalDisclosedAmountCny / amountDisplay.divisor : null
  ));
  const charts = [eventChart];
  if (amountValues.filter(Number.isFinite).length >= 2) {
    charts.push({
      id: `${period}-disclosed-amount-growth`,
      kind: "bar",
      title: `最近 ${buckets.length} 个${cadence}披露或可估算融资金额`,
      takeaway: growthTakeaway(latest.amountGrowthPercent, "披露金额", "披露率不足时不计算增长"),
      categories: buckets.map((bucket) => bucket.label),
      unit: amountDisplay.label,
      series: [{
        name: "披露或可估算金额",
        values: amountValues,
        rawValues: buckets.map((bucket) => bucket.disclosedCount
          ? formatCnyAmount(bucket.totalDisclosedAmountCny)
          : "无可用金额")
      }],
      bucketKeys: buckets.map((bucket) => bucket.key)
    });
  }
  return charts;
}

function buildGrowthWarnings(buckets) {
  const latest = buckets.at(-1);
  const warnings = [];
  if (!latest) return warnings;
  if (latest.eventCount && latest.disclosureRate < MIN_AMOUNT_GROWTH_DISCLOSURE_RATE) {
    warnings.push("最新一期金额披露率低于 40%，不计算金额增长率。");
  }
  if (latest.eventGrowthPercent === null) warnings.push("最新一期缺少可比事件数基线。");
  return warnings;
}

function percentageChange(current, previous) {
  const currentValue = Number(current);
  const previousValue = Number(previous);
  if (!Number.isFinite(currentValue) || !Number.isFinite(previousValue) || previousValue <= 0) return null;
  return Math.round(((currentValue - previousValue) / previousValue) * 1000) / 10;
}

function growthTakeaway(value, label, fallback = "缺少可比基线") {
  if (!Number.isFinite(value)) return `${label}${fallback}`;
  if (value === 0) return `${label}与上一期持平`;
  return `${label}较上一期${value > 0 ? "增长" : "下降"} ${Math.abs(value)}%`;
}

function amountDisplayUnit(buckets) {
  const maximum = Math.max(0, ...buckets.map((bucket) => bucket.totalDisclosedAmountCny));
  if (maximum >= 100_000_000) return { divisor: 100_000_000, label: "亿元人民币" };
  if (maximum >= 10_000) return { divisor: 10_000, label: "万元人民币" };
  return { divisor: 1, label: "元人民币" };
}

function formatCnyAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return "无可用金额";
  if (amount >= 100_000_000) return `${trimNumber(amount / 100_000_000)} 亿元人民币`;
  if (amount >= 10_000) return `${trimNumber(amount / 10_000)} 万元人民币`;
  return `${Math.round(amount)} 元人民币`;
}

function shortWeekLabel(from, to) {
  void to;
  return from.slice(5).replace("-", "/");
}

function parseDateKey(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "";
  const key = `${match[1]}-${match[2]}-${match[3]}`;
  const ordinal = Date.parse(`${key}T00:00:00Z`);
  return Number.isFinite(ordinal) ? key : "";
}

function dateParts(key) {
  const [year, month, day] = key.split("-").map(Number);
  return { year, month, day };
}

function dateOrdinal(key) {
  return Date.parse(`${key}T00:00:00Z`);
}

function ordinalDateKey(ordinal) {
  return new Date(ordinal).toISOString().slice(0, 10);
}

function todayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

function monthOrdinal(year, month) {
  return year * 12 + month - 1;
}

function monthParts(ordinal) {
  return { year: Math.floor(ordinal / 12), month: (ordinal % 12) + 1 };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatDateKey(year, month, day) {
  return [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
}

function clampBucketCount(value) {
  const parsed = Number(value || DEFAULT_BUCKET_COUNT);
  if (!Number.isFinite(parsed)) return DEFAULT_BUCKET_COUNT;
  return Math.max(2, Math.min(MAX_BUCKET_COUNT, Math.floor(parsed)));
}

function trimNumber(value) {
  return Number(value).toFixed(2).replace(/\.?0+$/u, "");
}

module.exports = {
  DEFAULT_BUCKET_COUNT,
  MAX_BUCKET_COUNT,
  MIN_AMOUNT_GROWTH_DISCLOSURE_RATE,
  buildFinancingGrowthSeries,
  percentageChange,
  resolveFinancingGrowthWindow
};
