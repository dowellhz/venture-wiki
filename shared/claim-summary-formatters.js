function formatClaimSummary(summary = null) {
  const normalized = normalizeSummary(summary);
  if (!normalized.total) {
    return {
      label: "无事实声明",
      status: "empty",
      severity: "neutral",
      detail: "暂无可审核事实"
    };
  }
  if (normalized.conflicted > 0) {
    return buildFormattedSummary(normalized, "存在冲突", "conflicted", "danger");
  }
  if (normalized.pending > 0 || normalized.withoutSources > 0) {
    return buildFormattedSummary(normalized, "待审核", "review_required", "warning");
  }
  return buildFormattedSummary(normalized, "证据完整", "verified", "success");
}

function normalizeSummary(summary = null) {
  const value = summary && typeof summary === "object" ? summary : {};
  return {
    total: toCount(value.total),
    accepted: toCount(value.accepted),
    pending: toCount(value.pending),
    conflicted: toCount(value.conflicted),
    rejected: toCount(value.rejected),
    withSources: toCount(value.withSources),
    withoutSources: toCount(value.withoutSources),
    coverageRatio: toRatio(value.coverageRatio),
    reviewRequired: Boolean(value.reviewRequired)
  };
}

function buildFormattedSummary(summary, label, status, severity) {
  const percent = Math.round(summary.coverageRatio * 100);
  return {
    label,
    status,
    severity,
    detail: `${summary.accepted}/${summary.total} 已确认，来源覆盖 ${percent}%`,
    metrics: summary
  };
}

function toCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.floor(number);
}

function toRatio(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  if (number > 1) return 1;
  return number;
}

module.exports = {
  formatClaimSummary,
  normalizeSummary
};
