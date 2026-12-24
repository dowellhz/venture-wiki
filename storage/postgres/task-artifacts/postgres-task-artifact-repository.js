"use strict";
const { createHash } = require("node:crypto");
const { Result } = require("../../../shared/result.js");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { TASK_ARTIFACT_DEFAULTS: DEFAULT_LIMITS, TASK_ARTIFACT_MAXIMUMS, validateTaskArtifactLimits } = require("../../../shared/runtime-config.js");

function createPostgresTaskArtifactRepository({ withOwnedTask, limits = DEFAULT_LIMITS }) {
  if (typeof withOwnedTask !== "function") throw new TypeError("Owned task transaction is required");
  const policy = validateTaskArtifactLimits(limits);
  async function write(identity, value, { requestKey = "" } = {}) {
    const prepared = prepareArtifact(identity?.taskId, value, requestKey);
    if (!prepared.ok) return prepared;
    return withOwnedTask(identity, tx => writeWithClient(tx, prepared));
  }
  async function writeWithClient(tx, prepared) {
    const { taskId, requestKey, text, bytes, digest } = prepared;
    await tx.query(`INSERT INTO wiki_task_artifact_owners(task_id,max_artifact_bytes,max_task_bytes,max_artifacts)
      VALUES ($1,$2,$3,$4) ON CONFLICT(task_id) DO NOTHING`,
      [taskId, policy.maxArtifactBytes, policy.maxTaskBytes, policy.maxArtifacts]);
    const owner = (await tx.query("SELECT * FROM wiki_task_artifact_owners WHERE task_id=$1 FOR UPDATE", [taskId])).rows[0];
    if (!owner || owner.retired_at) return failure("Task artifact owner unavailable or retired");
    const binding = requestKey ? (await tx.query("SELECT digest,byte_size FROM wiki_task_artifact_bindings WHERE task_id=$1 AND request_key=$2", [taskId, requestKey])).rows[0] : null;
    if (binding && (binding.digest !== digest || Number(binding.byte_size) !== bytes)) return failure("Task request already has a different immutable artifact");
    if (requestKey && !binding && Number(owner.used_bindings) >= Number(owner.max_artifacts)) return failure("Original task artifact binding capacity exhausted");
    const existing = (await tx.query("SELECT byte_size,payload FROM wiki_task_artifacts WHERE task_id=$1 AND digest=$2", [taskId, digest])).rows[0];
    if (existing && (existing.payload !== text || Number(existing.byte_size) !== bytes)) return failure("Immutable task artifact content mismatch");
    if (binding && !existing) return failure("Previously bound task artifact is missing");
    if (!existing) {
      if (bytes > Number(owner.max_artifact_bytes) || bytes + Number(owner.used_bytes) > Number(owner.max_task_bytes)
        || Number(owner.used_count) >= Number(owner.max_artifacts)) return failure("Original task artifact capacity exhausted");
      await tx.query("INSERT INTO wiki_task_artifacts(task_id,digest,byte_size,payload) VALUES ($1,$2,$3,$4)", [taskId, digest, bytes, text]);
      await tx.query("UPDATE wiki_task_artifact_owners SET used_bytes=used_bytes+$2,used_count=used_count+1 WHERE task_id=$1", [taskId, bytes]);
    }
    if (requestKey && !binding) {
      await tx.query("INSERT INTO wiki_task_artifact_bindings(task_id,request_key,digest,byte_size) VALUES ($1,$2,$3,$4)", [taskId, requestKey, digest, bytes]);
      await tx.query("UPDATE wiki_task_artifact_owners SET used_bindings=used_bindings+1 WHERE task_id=$1", [taskId]);
    }
    return Result.ok({ reference: reference(taskId, digest, bytes), duplicate: Boolean(existing) });
  }
  function prepareArtifact(taskId, value, requestKey = "") {
    if (typeof taskId !== "string" || !taskId || taskId.length > 1024) return failure("Invalid task artifact owner");
    if (requestKey && !/^[a-f0-9]{64}$/.test(requestKey)) return failure("Invalid task artifact request key");
    let text;
    try { text = stableSerialize(value); } catch (error) { return failure(error); }
    if (typeof text !== "string") return failure("Task artifact must be JSON serializable");
    const bytes = Buffer.byteLength(text, "utf8"), digest = hash(text);
    if (bytes > TASK_ARTIFACT_MAXIMUMS.maxArtifactBytes) return failure("Task artifact exceeds absolute size limit");
    return { ok: true, taskId, requestKey, text, bytes, digest };
  }
  async function read(identity, ref) {
    if (ref?.kind !== "task-artifact-v1" || ref.taskId !== identity?.taskId || !/^[a-f0-9]{64}$/.test(ref.digest || "")
      || !Number.isSafeInteger(ref.bytes) || ref.bytes < 1) return failure("Invalid task artifact reference");
    return withOwnedTask(identity, async tx => {
      const row = (await tx.query(`SELECT a.payload,a.byte_size FROM wiki_task_artifacts a
        JOIN wiki_task_artifact_owners o ON o.task_id=a.task_id
        WHERE a.task_id=$1 AND a.digest=$2 AND o.retired_at IS NULL`, [identity.taskId, ref.digest])).rows[0];
      if (!row || Number(row.byte_size) !== ref.bytes || Buffer.byteLength(row.payload, "utf8") !== ref.bytes || hash(row.payload) !== ref.digest) {
        return failure("Task artifact missing or integrity check failed");
      }
      return Result.ok({ value: JSON.parse(row.payload) });
    });
  }
  async function find(identity, requestKey) {
    if (!/^[a-f0-9]{64}$/.test(requestKey || "")) return failure("Invalid task artifact request key");
    return withOwnedTask(identity, async tx => {
      const row = (await tx.query(`SELECT b.digest,b.byte_size,a.payload,o.retired_at
        FROM wiki_task_artifact_bindings b JOIN wiki_task_artifact_owners o ON o.task_id=b.task_id
        LEFT JOIN wiki_task_artifacts a ON a.task_id=b.task_id AND a.digest=b.digest
        WHERE b.task_id=$1 AND b.request_key=$2`, [identity.taskId, requestKey])).rows[0];
      if (!row) return Result.ok({ found: false });
      if (row.retired_at || typeof row.payload !== "string" || Buffer.byteLength(row.payload, "utf8") !== Number(row.byte_size) || hash(row.payload) !== row.digest) {
        return failure("Bound task artifact missing, retired or corrupt");
      }
      return Result.ok({ found: true, reference: reference(identity.taskId, row.digest, Number(row.byte_size)), value: JSON.parse(row.payload) });
    });
  }
  return { write, read, find, prepareArtifact, writeWithClient };
}
function hash(value) { return createHash("sha256").update(value).digest("hex"); }
function reference(taskId, digest, bytes) { return { kind: "task-artifact-v1", taskId, digest, bytes }; }
function failure(error) { return Result.fail(error, { code: "TASK_ARTIFACT_UNAVAILABLE", retryable: false }); }
module.exports = { createPostgresTaskArtifactRepository, DEFAULT_LIMITS };
