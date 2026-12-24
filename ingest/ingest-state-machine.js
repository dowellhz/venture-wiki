const INGEST_STAGES = [
  { key: "intake", label: "接收入库请求" },
  { key: "prepare", label: "准备资料" },
  { key: "enrich", label: "补全公开资料" },
  { key: "analyze", label: "分析生成草稿" },
  { key: "archive", label: "归档和索引" },
  { key: "review", label: "审核/发布决策" },
  { key: "publish", label: "发布完成" },
  { key: "failed", label: "失败" }
];

const STAGE_ORDER = Object.fromEntries(INGEST_STAGES.map((stage, index) => [stage.key, index]));
const STAGE_ALIASES = {
  queued: "intake",
  "public-enrichment": "enrich",
  "company-research-plan": "enrich",
  "company-field-analysis": "analyze",
  "ai-analysis": "analyze",
  "draft-build": "analyze",
  "markdown-entry": "analyze",
  "markdown-extract": "prepare",
  "markdown-polish": "analyze",
  "markdown-summary": "analyze",
  "archive-vector": "archive",
  "write-review": "review"
};

function normalizeIngestStage(stage) {
  const key = String(stage || "").trim();
  if (Object.prototype.hasOwnProperty.call(STAGE_ORDER, key)) return key;
  return STAGE_ALIASES[key] || "intake";
}

function buildIngestProgressEvent(stage, patch = {}) {
  const normalized = normalizeIngestStage(stage);
  const stageIndex = STAGE_ORDER[normalized] ?? 0;
  return {
    stageLabel: INGEST_STAGES[stageIndex]?.label || "",
    status: patch.status || (normalized === "failed" ? "failed" : "running"),
    updatedAt: patch.updatedAt || new Date().toISOString(),
    ...patch,
    stage: normalized,
    stageIndex
  };
}

function canTransitionIngestStage(from, to) {
  const current = normalizeIngestStage(from);
  const next = normalizeIngestStage(to);
  if (current === next) return true;
  if (current === "failed" || current === "publish") return false;
  if (next === "failed") return true;
  return (STAGE_ORDER[next] ?? 0) >= (STAGE_ORDER[current] ?? 0);
}

module.exports = {
  INGEST_STAGES,
  buildIngestProgressEvent,
  canTransitionIngestStage,
  normalizeIngestStage
};
