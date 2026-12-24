"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  QualityGateStep: MeetingPrepQualityGateStep
} = require("../meeting-prep/meeting-prep-output-pipeline-steps.js");
const {
  QualityGateStep: MeetingSumQualityGateStep
} = require("../meeting-sum/meeting-sum-output-pipeline-steps.js");

test("meeting prep retains the generated brief when quality repair throws", async () => {
  const saved = [];
  const step = new MeetingPrepQualityGateStep({
    qualityRepairRunner: { run: async () => { throw new Error("repair unavailable"); } },
    repository: {
      save: async (brief) => {
        saved.push(brief);
        return Result.ok({ version: 2 });
      }
    }
  });
  const result = await step.process({
    brief: { id: "brief-1", status: "draft", researchReportMarkdown: "non-empty report" },
    bestDraftVersion: 1
  });

  assert.equal(result.result.ok, false);
  assert.equal(result.result.contentRetained, true);
  assert.equal(result.result.brief.researchReportMarkdown, "non-empty report");
  assert.equal(saved.length, 1);
});

test("meeting sum retains a retriable report when quality repair throws", async () => {
  const saved = [];
  const step = new MeetingSumQualityGateStep({
    qualityRepairRunner: { run: async () => { throw new Error("repair unavailable"); } },
    repository: {
      save: async (report) => {
        saved.push(report);
        return Result.ok({ version: 2 });
      }
    }
  });
  const result = await step.process({
    report: { id: "report-1", status: "processing", sections: { snapshot: [{ text: "visible" }] } },
    bestDraftVersion: 1
  });

  assert.equal(result.result.ok, false);
  assert.equal(result.result.contentRetained, true);
  assert.equal(result.report.status, "failed_retriable");
  assert.equal(saved.at(-1).sections.snapshot[0].text, "visible");
});
