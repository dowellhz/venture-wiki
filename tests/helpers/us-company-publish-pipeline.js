"use strict";

// Domain-only fixtures inject this runner; durable/restart behavior has separate contract tests.
async function runPublishPipeline({ steps, meta = {} }) {
  const artifacts = {};
  for (const step of steps) {
    meta.signal?.throwIfAborted();
    artifacts[step.name] = await step.run({ artifacts, signal: meta.signal, taskId: meta.taskId || "fixture" });
  }
  return artifacts.publish;
}

module.exports = { runPublishPipeline };
