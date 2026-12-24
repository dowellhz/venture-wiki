"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("./derived-artifact-model.js");
const external = value => value?.artifactStorage === "task-artifact-v1";
function validateTaskArtifactReference(reference, taskId) {
  if (reference?.kind !== "task-artifact-v1" || reference.taskId !== taskId
    || !/^[a-f0-9]{64}$/.test(reference.digest || "") || !Number.isSafeInteger(reference.bytes) || reference.bytes < 1) throw new Error("Invalid model artifact reference");
}
function createTaskArtifactCheckpoint({ taskId, requestKey, checkpoint, store, validate, signal, repairManifest = run => run() }) {
  const validateReference = reference => validateTaskArtifactReference(reference, taskId);
  if (!checkpoint && (!taskId || !store?.find || !store?.write)) return null;
  function verifyContent(value, reference) {
    validateReference(reference);
    const text = stableSerialize(value);
    if (Buffer.byteLength(text, "utf8") !== reference.bytes || createHash("sha256").update(text).digest("hex") !== reference.digest) {
      throw new Error("Model artifact content integrity mismatch");
    }
  }
  return {
    async restore() {
      signal?.throwIfAborted?.();
      const saved = checkpoint?.restore();
      if (!saved && store?.find) {
        const found = await store.find(requestKey);
        if (found?.ok !== true) throw new Error(found?.error || "Model artifact lookup unconfirmed");
        signal?.throwIfAborted?.();
        if (!found.found) return null;
        verifyContent(found.value, found.reference);
        validate(found.value);
        if (checkpoint) await repairManifest( () => checkpoint.save({
          artifactStorage: "task-artifact-v1", reference: found.reference
        }));
        signal?.throwIfAborted?.();
        return structuredClone(found.value);
      }
      if (!external(saved)) {
        if (saved) validate(saved);
        return saved;
      }
      if (!store?.read) throw new Error("Model artifact reader unavailable");
      const loaded = await store.read(saved.reference);
      if (loaded?.ok !== true) throw new Error(loaded?.error || "Model artifact read unconfirmed");
      signal?.throwIfAborted?.();
      verifyContent(loaded.value, saved.reference);
      validate(loaded.value);
      return structuredClone(loaded.value);
    },
    async save(value) {
      signal?.throwIfAborted?.();
      validate(value);
      if (checkpoint && Buffer.byteLength(JSON.stringify(value), "utf8") <= 262144) return checkpoint.save(value);
      if (!store?.write) throw new Error("Large model artifact writer unavailable");
      const saved = await store.write(value, { requestKey });
      if (saved?.ok !== true) throw new Error(saved?.error || "Model artifact write unconfirmed");
      verifyContent(value, saved.reference);
      signal?.throwIfAborted?.();
      await checkpoint?.save({ artifactStorage: "task-artifact-v1", reference: saved.reference });
    }
  };
}
module.exports = { createTaskArtifactCheckpoint, validateTaskArtifactReference };
