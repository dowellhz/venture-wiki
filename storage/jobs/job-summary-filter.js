function filterJobSummaries(jobs = [], options = {}) {
  const statuses = new Set(normalizeStrings(options.statuses));
  const types = new Set(normalizeStrings(options.types));
  const limit = normalizeLimit(options.limit, 200);
  const list = (Array.isArray(jobs) ? jobs : []).filter((job) => {
    if (statuses.size && !statuses.has(String(job?.status || ""))) return false;
    if (types.size && !types.has(String(job?.type || ""))) return false;
    return true;
  });
  list.sort((left, right) => {
    const leftTime = Date.parse(left?.updatedAt || left?.completedAt || left?.startedAt || "");
    const rightTime = Date.parse(right?.updatedAt || right?.completedAt || right?.startedAt || "");
    const leftValue = Number.isFinite(leftTime) ? leftTime : 0;
    const rightValue = Number.isFinite(rightTime) ? rightTime : 0;
    return options.order === "oldest"
      ? leftValue - rightValue
      : rightValue - leftValue;
  });
  return list.slice(0, limit);
}

function normalizeStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)));
}

function normalizeLimit(value, fallback) {
  const parsed = Number(value || fallback);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
}

module.exports = { filterJobSummaries };
