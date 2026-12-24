async function runIngestPipeline(steps = [], context = {}) {
  const state = { ...context, result: null };
  for (const step of Array.isArray(steps) ? steps : []) {
    if (!step || typeof step.run !== "function") continue;
    const shouldSkip = typeof step.skip === "function" ? await step.skip(state) : step.skip;
    if (shouldSkip) continue;
    state.currentStep = step.name || "";
    const result = await step.run(state);
    if (result !== undefined) state.result = result;
  }
  return state.result;
}

function createIngestPipelineStep(name, run, options = {}) {
  return {
    name: String(name || "").trim(),
    run,
    skip: options.skip
  };
}

module.exports = { createIngestPipelineStep, runIngestPipeline };
