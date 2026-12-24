"use strict";

function publicationAlerts(counts, label) {
  if (!counts || !["last24h", "last48h", "previous7d"].every(key =>
    Number.isSafeInteger(counts[key]) && counts[key] >= 0)) return [];
  const { last24h, last48h, previous7d } = counts;
  if (last24h === 0) {
    const hours = last48h === 0 ? 48 : 24;
    return [{ code: "zero_company_publications", severity: hours === 48 ? "critical" : "warning",
      message: `${label}公司库近 ${hours} 小时没有新增已发布档案。`, counts }];
  }
  if (previous7d >= 14 && last24h * 7 <= previous7d * 0.3) {
    return [{ code: "low_company_publications", severity: "warning",
      message: `${label}公司库近 24 小时新增 ${last24h} 家，较此前 7 天日均 ${(previous7d / 7).toFixed(1)} 家下降至少 70%。`, counts }];
  }
  return [];
}
module.exports = { publicationAlerts };
