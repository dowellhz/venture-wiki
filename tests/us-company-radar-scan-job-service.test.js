const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyRadarScanJobService } = require("../us-company/admin-radar-scan-job-service.js");

test("manual US radar scan starts a background job and deduplicates while running", async () => {
  const tasks = [];
  const actions = [];
  const ids = ["scan_job_1", "scan_job_2"];
  const service = createUsCompanyRadarScanJobService({
    runAction: async (payload) => {
      actions.push(payload.action);
      return { ok: true, found: 2 };
    },
    startBackgroundJob: (jobId, task, metadata) => {
      tasks.push({ jobId, task, metadata });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    createJobId: () => ids.shift()
  });

  const first = await service.dispatch({ action: "scan", actor: "tester" });
  const duplicate = await service.dispatch({ action: "scan", actor: "tester" });

  assert.equal(first.jobId, "scan_job_1");
  assert.equal(first.accepted, true);
  assert.match(first.message, /后台发现新公司/);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.jobId, "scan_job_1");
  assert.equal(tasks.length, 1);
  assert.deepEqual(actions, []);
  assert.deepEqual(tasks[0].metadata, {
    type: "us-company-radar-scan",
    payload: { action: "scan", actor: "tester" }
  });

  assert.deepEqual(await tasks[0].task(), { ok: true, found: 2 });
  assert.deepEqual(actions, ["scan"]);

  const next = await service.dispatch({ action: "scan", actor: "tester" });
  assert.equal(next.jobId, "scan_job_2");
  assert.equal(tasks.length, 2);
});

test("US radar candidate enrichment runs in the background and prevents concurrent state writers", async () => {
  const tasks = [];
  const service = createUsCompanyRadarScanJobService({
    runAction: async (payload) => ({ ok: true, action: payload.action }),
    startBackgroundJob: (jobId, task, metadata) => {
      tasks.push({ jobId, task, metadata });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    createJobId: (action) => `job_${action}`
  });

  const first = await service.dispatch({
    action: "enrich-candidate",
    actor: "tester",
    candidateId: "candidate_1"
  });
  const duplicate = await service.dispatch({
    action: "enrich-candidate",
    actor: "tester",
    candidateId: "candidate_1"
  });
  const busy = await service.dispatch({
    action: "enrich-candidate",
    actor: "tester",
    candidateId: "candidate_2"
  });

  assert.equal(first.accepted, true);
  assert.equal(first.jobId, "job_enrich-candidate");
  assert.match(first.message, /后台补证和核验/);
  assert.equal(duplicate.duplicate, true);
  assert.equal(busy.accepted, false);
  assert.equal(busy.busy, true);
  assert.match(busy.message, /避免候选状态互相覆盖/);
  assert.equal(tasks.length, 1);
  assert.deepEqual(tasks[0].metadata, {
    type: "us-company-radar-action",
    payload: {
      action: "enrich-candidate",
      actor: "tester",
      candidateId: "candidate_1"
    }
  });

  assert.deepEqual(await tasks[0].task(), { ok: true, action: "enrich-candidate" });
  const next = await service.dispatch({
    action: "enrich-candidate",
    actor: "tester",
    candidateId: "candidate_2"
  });
  assert.equal(next.accepted, true);
  assert.equal(tasks.length, 2);
});

test("short US radar actions remain synchronous", async () => {
  const service = createUsCompanyRadarScanJobService({
    runAction: async (payload) => ({ ok: true, action: payload.action }),
    startBackgroundJob: () => {
      throw new Error("should not start a background job");
    }
  });

  assert.deepEqual(await service.dispatch({ action: "start" }), { ok: true, action: "start" });
});
