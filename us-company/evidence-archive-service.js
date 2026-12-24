"use strict";

const { Result, resultToError } = require("../shared/result.js");
const { CANDIDATE_COMMAND } = require("./candidate-aggregate.js");
const { evidenceArchiveDueAt } = require("./candidate-workflow-service.js");
const { normalizeConfig } = require("./radar-config-service.js");

const BATCH_LIMIT = 25;
const SKIPPED_CODES = new Set([
  "US_CANDIDATE_EVIDENCE_ARCHIVE_NOT_DUE",
  "US_CANDIDATE_REVISION_CONFLICT",
  "US_CANDIDATE_NOT_FOUND"
]);

function createUsCompanyEvidenceArchiveService({ readInput, executeCommand, audit, now = Date.now } = {}) {
  async function archiveExpiredEvidence({ signal } = {}) {
    if (!readInput) return Result.ok({ archived: 0, skipped: 0 });
    signal?.throwIfAborted();
    const input = await readInput();
    const config = normalizeConfig(input.config);
    if (config.enabled !== "1" || config.autoArchiveInsufficientEvidenceEnabled !== "1") {
      return Result.ok({ archived: 0, skipped: 0 });
    }
    const at = now();
    const targets = input.candidates.map(candidate => ({ id: candidate.id, dueAt: evidenceArchiveDueAt(candidate, config) }))
      .filter(item => item.dueAt <= at)
      .sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id))
      .slice(0, BATCH_LIMIT);
    const summary = { archived: 0, skipped: 0 };
    for (const target of targets) {
      signal?.throwIfAborted();
      const result = await executeCommand(target.id, {
        type: CANDIDATE_COMMAND.ARCHIVE_EXPIRED_EVIDENCE,
        actor: "US radar worker",
        config
      });
      if (result.ok) summary.archived += 1;
      else if (SKIPPED_CODES.has(result.code)) summary.skipped += 1;
      else throw resultToError(result);
    }
    if (targets.length) await audit.record("us_company.radar.evidence_expired", summary);
    return Result.ok(summary);
  }

  return { archiveExpiredEvidence };
}

module.exports = { createUsCompanyEvidenceArchiveService };
