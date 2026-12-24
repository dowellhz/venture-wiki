const test = require("node:test");
const assert = require("node:assert/strict");

const stateSyncApi = require("../frontend/app-state-sync-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const state = { entries: [{ id: "entry_1" }] };
  const controller = stateSyncApi.create({
    stateClient: {
      saveState: (currentState) => calls.push(["saveState", currentState]),
      hydrateAuditEvents: async (limit) => {
        calls.push(["hydrateAuditEvents", limit]);
        return [{ id: "audit_1" }];
      }
    },
    appViewModel: {
      setAuditEvents: (events) => calls.push(["setAuditEvents", events])
    },
    getState: () => state,
    ...overrides
  });
  return { controller, calls };
}

test("app state sync keeps state local instead of scheduling a full server overwrite", () => {
  const { controller, calls } = createController();

  controller.saveState();
  const [, currentState] = calls[0];

  assert.equal(calls[0][0], "saveState");
  assert.equal(currentState.entries[0].id, "entry_1");
  assert.equal(calls[0].length, 2);
});

test("app state sync hydrates audit events", async () => {
  const { controller, calls } = createController();

  await controller.hydrateAuditEvents(5);

  assert.deepEqual(calls, [
    ["hydrateAuditEvents", 5],
    ["setAuditEvents", [{ id: "audit_1" }]]
  ]);
});
