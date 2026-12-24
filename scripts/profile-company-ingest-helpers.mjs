export function buildPayload({ companyName, sourceUrl, args }) {
  const sourceText = args.text || [
    `公司名称：${companyName}`,
    "融资日期：2026-07-01",
    "融资轮次：B轮",
    "融资金额：数亿元",
    "投资方：中科创星、成都科创投集团、成都高投、策源资本",
    "所属行业：新型显示、Micro-LED",
    "新闻摘要：辰显光电完成数亿元B轮融资，本轮融资将用于Micro-LED量产及市场拓展。",
    `来源链接：${sourceUrl}`
  ].join("\n");
  return {
    companyName,
    entryType: "公司",
    uploader: "本地耗时分析",
    channel: "融资雷达",
    sourceType: "融资雷达候选",
    autoApprove: false,
    bypassQualityGate: false,
    materials: [{
      title: `${companyName} 融资雷达候选`,
      companyName,
      text: sourceText,
      path: sourceUrl,
      sourceUrl,
      channel: "融资雷达",
      sourceType: "融资雷达候选"
    }]
  };
}

export function summarizeTimings(items = []) {
  const topEvents = items
    .slice()
    .sort((left, right) => Number(right.durationMs || 0) - Number(left.durationMs || 0));
  const byKey = new Map();
  for (const item of items) {
    const key = [item.eventType, item.operation || item.label || "unknown"].filter(Boolean).join(":");
    const current = byKey.get(key) || { key, count: 0, totalMs: 0, maxMs: 0 };
    const durationMs = Number(item.durationMs || 0);
    current.count += 1;
    current.totalMs += durationMs;
    current.maxMs = Math.max(current.maxMs, durationMs);
    byKey.set(key, current);
  }
  return {
    topEvents,
    byOperation: Array.from(byKey.values()).sort((left, right) => right.totalMs - left.totalMs)
  };
}

export function parseArgs(argv = []) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      result[key] = "1";
    } else {
      result[key] = next;
      index += 1;
    }
  }
  return result;
}

export function id(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatMs(value) {
  const ms = Math.max(0, Number(value || 0));
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}
