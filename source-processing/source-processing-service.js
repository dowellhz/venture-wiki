"use strict";

const { Result } = require("../shared/result.js");
const { createSourceProcessingAttempt } = require("./source-processing-state.js");

function createSourceProcessingService({
  repository = null,
  id = () => `source_attempt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  now = () => new Date().toISOString()
} = {}) {
  async function recordAttempts(owner = {}, attempts = []) {
    if (!repository?.recordSourceProcessingAttempts) return Result.ok({ recorded: 0, skipped: true });
    const records = (Array.isArray(attempts) ? attempts : [])
      .map((attempt) => createSourceProcessingAttempt({
        ...attempt,
        ownerType: owner.ownerType,
        ownerId: owner.ownerId
      }, { id, now }))
      .filter((attempt) => attempt.ownerId && attempt.url);
    if (!records.length) return Result.ok({ recorded: 0 });
    try {
      return await repository.recordSourceProcessingAttempts(records);
    } catch (error) {
      return Result.fail(error, { recorded: 0 });
    }
  }

  async function listAttempts(owner = {}, options = {}) {
    const ownerType = String(owner.ownerType || "").trim();
    const ownerId = String(owner.ownerId || "").trim();
    if (!ownerId) return Result.fail("source processing owner required", { attempts: [] });
    if (!repository?.listSourceProcessingAttempts) {
      return Result.ok({ ownerType, ownerId, attempts: [], unavailable: true });
    }
    try {
      const attempts = await repository.listSourceProcessingAttempts({
        ownerType,
        ownerId,
        limit: Math.min(100, Math.max(1, Number.parseInt(options.limit, 10) || 30))
      });
      return Result.ok({ ownerType, ownerId, attempts });
    } catch (error) {
      return Result.fail(error, { ownerType, ownerId, attempts: [] });
    }
  }

  return { recordAttempts, listAttempts };
}

module.exports = { createSourceProcessingService };
