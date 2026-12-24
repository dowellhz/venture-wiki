"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMeetingPrepQualityRepairRunner
} = require("../meeting-prep/meeting-prep-quality-repair-runner.js");

function qualityFor(brief) {
  const passed = brief.stage === "passed";
  return {
    ok: passed,
    score: passed ? 100 : 30,
    findings: passed ? [] : [{
      code: "research_required_sections_missing",
      severity: "fatal"
    }]
  };
}

test("meeting prep quality repair continues after a changed attempt with the same score", async () => {
  let repairCalls = 0;
  const progress = [];
  const runner = createMeetingPrepQualityRepairRunner({
    qualityGate: { inspect: qualityFor },
    qualityRemediation: {
      canRepair: (quality) => !quality.ok,
      repair: async (brief) => {
        repairCalls += 1;
        return {
          ok: true,
          brief: {
            ...brief,
            stage: repairCalls === 2 ? "passed" : "changed",
            researchReportMarkdown: `revision-${repairCalls}`,
            researchTrace: {
              qualityRepair: {
                repairedCodes: ["research_required_sections_missing"]
              }
            }
          }
        };
      }
    },
    maxAttempts: 3
  });

  const result = await runner.run({
    stage: "blocked",
    researchReportMarkdown: "original"
  }, {}, {
    onAttempt: ({ attempt }) => progress.push(attempt)
  });

  assert.equal(result.ok, true);
  assert.equal(result.quality.ok, true);
  assert.equal(result.brief.stage, "passed");
  assert.equal(repairCalls, 2);
  assert.deepEqual(progress, [1, 2]);
  assert.deepEqual(
    result.brief.researchTrace.qualityRepair.attempts.map((attempt) => attempt.status),
    ["changed", "passed"]
  );
});

test("meeting prep quality repair continues after a transient repair failure", async () => {
  let repairCalls = 0;
  const runner = createMeetingPrepQualityRepairRunner({
    qualityGate: { inspect: qualityFor },
    qualityRemediation: {
      canRepair: (quality) => !quality.ok,
      repair: async (brief) => {
        repairCalls += 1;
        if (repairCalls === 1) {
          return { ok: false, error: "This operation was aborted" };
        }
        return {
          ok: true,
          brief: {
            ...brief,
            stage: "passed",
            researchReportMarkdown: "repaired"
          }
        };
      }
    },
    maxAttempts: 3
  });

  const result = await runner.run({
    stage: "blocked",
    researchReportMarkdown: "original"
  });

  assert.equal(result.ok, true);
  assert.equal(result.quality.ok, true);
  assert.equal(repairCalls, 2);
  assert.deepEqual(
    result.brief.researchTrace.qualityRepair.attempts.map((attempt) => attempt.status),
    ["failed", "passed"]
  );
});

test("meeting prep quality repair does not retry after the outer task is cancelled", async () => {
  let repairCalls = 0;
  const runner = createMeetingPrepQualityRepairRunner({
    qualityGate: { inspect: qualityFor },
    qualityRemediation: {
      canRepair: () => true,
      repair: async () => {
        repairCalls += 1;
        return { ok: false, error: "cancelled" };
      }
    }
  });

  const result = await runner.run({
    stage: "blocked",
    researchReportMarkdown: "original"
  }, {
    signal: { aborted: true }
  });

  assert.equal(result.ok, true);
  assert.equal(result.quality.ok, false);
  assert.equal(repairCalls, 1);
  assert.equal(result.brief.researchTrace.qualityRepair.attempts[0].status, "failed");
});

test("meeting prep quality repair stops when remediation returns an identical state", async () => {
  let repairCalls = 0;
  const original = {
    stage: "blocked",
    researchReportMarkdown: "unchanged",
    personClaimAudit: { claims: [] }
  };
  const runner = createMeetingPrepQualityRepairRunner({
    qualityGate: { inspect: qualityFor },
    qualityRemediation: {
      canRepair: () => true,
      repair: async (brief) => {
        repairCalls += 1;
        return { ok: true, brief };
      }
    }
  });

  const result = await runner.run(original);

  assert.equal(result.ok, true);
  assert.equal(result.quality.ok, false);
  assert.equal(repairCalls, 1);
  assert.equal(result.brief.researchTrace.qualityRepair.attempts[0].status, "unchanged");
  assert.equal(result.brief.researchTrace.qualityRepair.exhausted, false);
});

test("meeting prep quality repair retains the best attempt after the safety limit", async () => {
  let repairCalls = 0;
  const runner = createMeetingPrepQualityRepairRunner({
    qualityGate: {
      inspect: (brief) => ({
        ok: false,
        score: brief.score || 20,
        findings: Array.from({ length: brief.fatalCount || 2 }, (_, index) => ({
          code: `fatal_${index}`,
          severity: "fatal"
        }))
      })
    },
    qualityRemediation: {
      canRepair: () => true,
      repair: async (brief) => {
        repairCalls += 1;
        return {
          ok: true,
          brief: repairCalls === 1
            ? { ...brief, fatalCount: 1, score: 40, researchReportMarkdown: "best" }
            : { ...brief, fatalCount: 2, score: 10, researchReportMarkdown: "worse" }
        };
      }
    },
    maxAttempts: 2
  });

  const result = await runner.run({
    fatalCount: 2,
    score: 20,
    researchReportMarkdown: "original"
  });

  assert.equal(result.ok, true);
  assert.equal(repairCalls, 2);
  assert.equal(result.brief.researchReportMarkdown, "best");
  assert.equal(result.quality.score, 40);
  assert.equal(result.brief.researchTrace.qualityRepair.exhausted, true);
});
