"use strict";

const { Result } = require("../shared/result.js");
const { applyUsCompanyCandidateCommand, CANDIDATE_COMMAND, candidateRevision } = require("./candidate-aggregate.js");

function createUsCompanyCandidateCommandService({ repository, audit, now = () => new Date().toISOString() } = {}) {
  async function execute(candidateId, command = {}) {
    const id = String(candidateId || "").trim();
    if (!id) return Result.fail("候选 id 不能为空");
    const current = await repository.findById(id);
    if (current?.ok === false) return current;
    if (!current) return Result.fail("未找到候选", { code: "US_CANDIDATE_NOT_FOUND" });
    const outcome = applyUsCompanyCandidateCommand(current, command, { now: now() });
    if (!outcome.ok) return outcome;
    const saved = await repository.save(outcome.candidate, {
      expectedRevision: candidateRevision(current),
      ...(outcome.command === CANDIDATE_COMMAND.ARCHIVE_EXPIRED_EVIDENCE ? { expectedCandidate: current } : {})
    });
    if (!saved?.ok) return saved || Result.fail("候选保存失败");
    await audit?.record?.("us_company.candidate.command", {
      actor: command.actor || "US radar",
      candidateId: id,
      command: outcome.command,
      previousRevision: outcome.previousRevision,
      revision: outcome.revision
    });
    return Result.ok({ ...outcome, candidate: saved.candidate || outcome.candidate });
  }

  return { execute };
}

module.exports = { createUsCompanyCandidateCommandService };
