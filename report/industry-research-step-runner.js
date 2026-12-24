"use strict";

async function runPipelineSteps(steps, initialState, { appendAuditEvent, title, checkpointService = null } = {}) {
  let state = { ...initialState };
  for (const step of steps) {
    const restored = checkpointService?.restore(step.name);
    if (restored?.patch) {
      state = { ...state, ...restored.patch };
      await appendAuditEvent?.("industry.research.step_restored", {
        actor: "行业研究 Pipeline",
        title,
        step: step.name
      });
      continue;
    }
    const startedAt = Date.now();
    let result;
    try {
      result = await step.run(state);
    } catch (error) {
      await checkpointService?.saveFailure(error, { nextStep: step.name });
      await recordStepFailure({ appendAuditEvent, title, step: step.name, error });
      error.pipelineState = state;
      error.pipelineStep = step.name;
      throw error;
    }
    if (!result?.ok) {
      const error = new Error(result?.error || `行业研究步骤失败：${step.name}`);
      await checkpointService?.saveFailure(error, { nextStep: step.name });
      await recordStepFailure({ appendAuditEvent, title, step: step.name, error });
      error.pipelineState = state;
      error.pipelineStep = step.name;
      throw error;
    }
    state = { ...state, ...(result.patch || {}) };
    await checkpointService?.save(step.name, { patch: result.patch || {} });
    await appendAuditEvent?.("industry.research.step_completed", {
      actor: "行业研究 Pipeline",
      title,
      step: step.name,
      durationMs: Math.max(0, Date.now() - startedAt)
    });
  }
  return state;
}

async function recordStepFailure({ appendAuditEvent, title, step, error }) {
  await appendAuditEvent?.("industry.research.step_failed", {
    actor: "行业研究 Pipeline",
    title,
    step,
    reason: error?.message || String(error || "步骤失败"),
    code: error?.code || "",
    retryable: error?.retryable === true
  });
}

module.exports = { runPipelineSteps };
