const assert = require("node:assert/strict");
const test = require("node:test");
const { create, isNetworkFetchError } = require("../frontend/background-job-controller.js");

test("background job controller builds resumed progress display event", () => {
  const controller = create({
    now: () => "2026-06-24T00:00:00.000Z"
  });

  assert.deepEqual(controller.buildDisplayEvents({
    resumed: true,
    shutdownAt: "2026-06-24T00:00:00.000Z",
    progress: { stageIndex: 3 }
  }, [{ stage: "work", message: "继续" }], { stageIndex: 2 }), [{
    stage: "resume",
    stageIndex: 3,
    message: "服务重启后已恢复任务，正在继续处理。",
    detail: "上次中断时间：2026-06-24T00:00:00.000Z",
    status: "running",
    updatedAt: "2026-06-24T00:00:00.000Z"
  }, { stage: "work", message: "继续" }]);
});

test("background job controller retries transient post failures once", async () => {
  let calls = 0;
  const controller = create({
    apiClient: {
      async postJson(route, body) {
        calls += 1;
        assert.equal(route, "/api/test");
        assert.deepEqual(body, { ok: true });
        if (calls === 1) throw new TypeError("Failed to fetch");
        return { ok: true };
      }
    },
    schedule: (callback) => {
      callback();
      return 0;
    }
  });

  assert.deepEqual(await controller.postJsonWithNetworkRetry("/api/test", { ok: true }), { ok: true });
  assert.equal(calls, 2);
});

test("background job controller treats queued jobs as waiting instead of failed", async () => {
  let failedMessage = "";
  let stageMessage = "";
  let scheduled = false;
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      async requestJson(route) {
        assert.equal(route, "/api/jobs/status?jobId=job_queued");
        return {
          ok: true,
          jobId: "job_queued",
          status: "queued",
          progress: {
            stage: "queued",
            stageIndex: 0,
            message: "任务已进入后台队列，等待 worker 执行。"
          },
          progressEvents: []
        };
      }
    },
    getPending: () => ({ id: "job_queued", status: "running" }),
    patchPending: () => {},
    setBackendProgress: () => {},
    setPendingStage: (index, message) => {
      assert.equal(index, 0);
      stageMessage = message;
    },
    failPending: (message) => {
      failedMessage = message;
    },
    schedule: () => {
      scheduled = true;
      return 0;
    }
  });

  await controller.poll("job_queued", { stageIndex: 2 });

  assert.equal(failedMessage, "");
  assert.equal(stageMessage, "任务已进入后台队列，等待 worker 执行。");
  assert.equal(scheduled, true);
});

test("background job controller refreshes compact state after a lightweight completed result", async () => {
  const requests = [];
  const states = [];
  let pending = { id: "job_industry", status: "running" };
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      async requestJson(route) {
        requests.push(route);
        return {
          ok: true,
          jobId: "job_industry",
          status: "completed",
          result: {
            ok: true,
            entryId: "entry_industry",
            stateRefreshRequired: true
          },
          progressEvents: []
        };
      }
    },
    refreshState: async () => ({ entries: [{ id: "entry_industry" }] }),
    getPending: () => pending,
    setState: (state) => states.push(state),
    clearPending: () => {
      pending = null;
    },
    setBackendAvailable: () => {},
    clearLiveEntryUpdates: () => {},
    selectDraftAfterCompletion: () => {},
    switchView: () => {},
    render: () => {},
    failPending: (message) => {
      throw new Error(message);
    }
  });

  await controller.poll("job_industry");

  assert.deepEqual(requests, [
    "/api/jobs/status?jobId=job_industry"
  ]);
  assert.deepEqual(states, [{ entries: [{ id: "entry_industry" }] }]);
  assert.equal(pending, null);
});

test("background job controller detects fetch style network errors", () => {
  assert.equal(isNetworkFetchError(new TypeError("Load failed")), true);
  assert.equal(isNetworkFetchError(new Error("ordinary failure")), false);
});
