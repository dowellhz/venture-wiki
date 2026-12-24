const { getRuntimeEnvValue } = require("./runtime-config.js");
function nowIso() {
  return new Date().toISOString();
}

function nowMs() {
  return Date.now();
}

async function timeOperation({
  appendAuditEvent = async () => {},
  eventType = "operation.timing",
  operation = "",
  label = "",
  context = {},
  meta = {},
  run
} = {}) {
  if (typeof run !== "function") throw new Error("timeOperation requires run");
  const startedAt = nowIso();
  const startedMs = nowMs();
  try {
    const result = await run();
    await recordTiming(appendAuditEvent, eventType, {
      operation,
      label,
      context,
      meta,
      startedAt,
      startedMs,
      status: "success"
    });
    return result;
  } catch (error) {
    await recordTiming(appendAuditEvent, eventType, {
      operation,
      label,
      context,
      meta,
      startedAt,
      startedMs,
      status: "failed",
      error
    });
    throw error;
  }
}

async function recordTiming(appendAuditEvent, eventType, {
  operation = "",
  label = "",
  context = {},
  meta = {},
  startedAt = "",
  startedMs = nowMs(),
  status = "success",
  error = null
} = {}) {
  const finishedAt = nowIso();
  const durationMs = Math.max(0, nowMs() - Number(startedMs || 0));
  const detail = {
    actor: meta.actor || "系统",
    operation,
    label,
    status,
    startedAt,
    finishedAt,
    durationMs,
    jobId: context.jobId || context.job?.id || meta.jobId || "",
    companyName: meta.companyName || meta.title || "",
    ...meta
  };
  if (error) detail.reason = error.message || String(error);
  if (shouldRecordTimingAudit(context)) {
    await appendAuditEvent(eventType, detail).catch(() => {});
  }
  const collector = context.timingCollector || context.collectTiming;
  if (typeof collector === "function") {
    collector({ eventType, ...detail });
  } else if (Array.isArray(context.timings)) {
    context.timings.push({ eventType, ...detail });
  }
}

function shouldRecordTimingAudit(context = {}) {
  if (context.recordTimingAudit === true) return true;
  if (context.recordTimingsToAudit === true) return true;
  return getRuntimeEnvValue("WIKI_TIMING_AUDIT_ENABLED") === "1";
}

function timingMetaFromMaterial(material = {}, extra = {}) {
  return {
    companyName: material.companyName || "",
    sourceTitle: material.title || "",
    sourcePath: material.path || material.originalPath || "",
    textLength: String(material.text || "").length,
    publicPageCount: Array.isArray(material.publicPages) ? material.publicPages.length : 0,
    ...extra
  };
}

module.exports = {
  timeOperation,
  recordTiming,
  shouldRecordTimingAudit,
  timingMetaFromMaterial
};
