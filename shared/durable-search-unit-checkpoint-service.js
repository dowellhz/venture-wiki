"use strict";

const { createHash } = require("node:crypto");
const { stableSerialize } = require("./derived-artifact-model.js");

function createDurableSearchUnitCheckpointService({
  readUnits,
  persistUnits,
  serialize = action => action(),
  compact = value => value,
  maxUnits,
  maxAttempts,
  maxBytes,
  errorCode,
  invalidCode,
  limitCode = invalidCode,
  label = "搜索",
  now = () => new Date().toISOString()
} = {}) {
  if (typeof readUnits !== "function" || typeof persistUnits !== "function") {
    throw new TypeError(`${label} checkpoint storage is required`);
  }
  const activeUnits = new Map();

  function run(input, action, options = {}) {
    const inputRevision = hash(input);
    const key = `unit_${inputRevision}`;
    if (activeUnits.has(key)) return activeUnits.get(key);
    const operation = executeUnit(key, inputRevision, action, options)
      .finally(() => activeUnits.delete(key));
    activeUnits.set(key, operation);
    return operation;
  }

  async function executeUnit(key, inputRevision, action, options) {
    const restored = readUnits()[key];
    validateUnit(restored, inputRevision);
    if (restored?.status === "completed") return structuredClone(restored.data);
    const reservation = await serialize(async () => {
      const units = readUnits();
      const prior = units[key];
      validateUnit(prior, inputRevision);
      if (prior?.status === "completed") return { restored: true, data: structuredClone(prior.data) };
      const attempts = Number(prior?.attempts || 0);
      if (attempts >= maxAttempts) throw budgetError(`${label}单元累计尝试已耗尽`);
      if (!prior && Object.keys(units).length >= maxUnits) throw budgetError(`${label}单元数量达到上限`);
      const next = {
        ...units,
        [key]: {
          version: 1,
          inputRevision,
          status: "reserved",
          attempts: attempts + 1,
          reservedAt: now(),
          completedAt: "",
          data: null,
          lastError: ""
        }
      };
      await persist(next);
      return { restored: false };
    });
    if (reservation.restored) return reservation.data;
    let data;
    try {
      data = await action();
    } catch (error) {
      await recordFailure(key, inputRevision, error);
      throw error;
    }
    if (options.shouldPersist && !options.shouldPersist(data)) {
      await recordFailure(key, inputRevision, new Error(`${label}单元结果未达到持久化条件`));
      return data;
    }
    const compacted = compact(data);
    await serialize(async () => {
      const units = readUnits();
      const prior = units[key];
      validateUnit(prior, inputRevision);
      if (prior?.status === "completed") return;
      if (!prior || prior.status !== "reserved") throw invalidError(`${label}单元预留状态丢失`);
      await persist({
        ...units,
        [key]: {
          ...prior,
          status: "completed",
          data: compacted,
          completedAt: now(),
          lastError: ""
        }
      });
    });
    return structuredClone(compacted);
  }

  function recordFailure(key, inputRevision, error) {
    return serialize(async () => {
      const units = readUnits();
      const prior = units[key];
      validateUnit(prior, inputRevision);
      if (!prior || prior.status === "completed") return;
      await persist({
        ...units,
        [key]: {
          ...prior,
          status: "retryable",
          lastError: String(error?.message || error).slice(0, 500)
        }
      });
    });
  }

  async function persist(units) {
    assertSize(units);
    await persistUnits(units);
  }

  function validateUnit(value, inputRevision) {
    if (value === undefined) return;
    if (value?.version !== 1 || value.inputRevision !== inputRevision
      || !["reserved", "retryable", "completed"].includes(value.status)
      || !Number.isSafeInteger(value.attempts) || value.attempts < 1 || value.attempts > maxAttempts
      || value.status === "completed" && value.data === undefined) {
      throw invalidError(`${label}单元 checkpoint 无效，需要显式核对`);
    }
  }

  function assertSize(units) {
    if (Buffer.byteLength(JSON.stringify(units), "utf8") > maxBytes) {
      throw Object.assign(new Error(`${label} checkpoint 超出容量上限`), {
        code: limitCode,
        retryable: false
      });
    }
  }

  function budgetError(message) {
    return Object.assign(new Error(message), { code: errorCode, retryable: false });
  }

  function invalidError(message) {
    return Object.assign(new Error(message), { code: invalidCode, retryable: false });
  }

  return { run, validateUnit, assertSize };
}

function hash(value) {
  return createHash("sha256").update(stableSerialize(value)).digest("hex");
}

module.exports = { createDurableSearchUnitCheckpointService };
