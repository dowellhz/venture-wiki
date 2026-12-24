const assert = require("node:assert/strict");
const test = require("node:test");
const { createStateUpdateService } = require("../storage/state/state-update-service.js");

test("state update service retries stale writes through shared retry policy", async () => {
  let readCount = 0;
  let writeCount = 0;
  const audits = [];
  const service = createStateUpdateService({
    readState: async () => {
      readCount += 1;
      return { version: readCount };
    },
    writeState: async (state) => {
      writeCount += 1;
      if (writeCount === 1) throw new Error("State changed during long-running task; refusing stale content overwrite");
      return state;
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    maxRetries: 1
  });

  const result = await service.updateState("test.update", async (state) => ({
    state: { ...state, updated: true }
  }), { actor: "tester" });

  assert.equal(result.ok, true);
  assert.deepEqual(result.state, { version: 2, updated: true });
  assert.equal(readCount, 2);
  assert.equal(writeCount, 2);
  assert.deepEqual(audits, [{
    type: "state.update.stale_retry",
    detail: {
      actor: "tester",
      reason: "test.update",
      attempt: 1
    }
  }]);
});

test("state update service does not retry non-stale write failures", async () => {
  let writeCount = 0;
  const service = createStateUpdateService({
    readState: async () => ({ ok: true }),
    writeState: async () => {
      writeCount += 1;
      throw new Error("permission denied");
    }
  });

  await assert.rejects(
    service.updateState("test.update", async (state) => ({ state })),
    /permission denied/
  );
  assert.equal(writeCount, 1);
});
