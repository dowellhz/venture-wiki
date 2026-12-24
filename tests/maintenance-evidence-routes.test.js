"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMaintenanceEvidenceRoutes } = require("../routes/maintenance-evidence-routes.js");

test("maintenance evidence route exposes an entry-scoped read projection", async () => {
  const writes = [];
  const route = createMaintenanceEvidenceRoutes({
    json: async (_res, payload, status) => writes.push([payload, status]),
    logApi: () => {},
    service: {
      listEvidence: async (options) => ({ ok: true, options, events: [] })
    }
  });
  const handled = await route.handle(
    { method: "GET" },
    {},
    new URL("http://local/api/maintenance/evidence?entryId=entry_1&limit=30")
  );
  assert.equal(handled, true);
  assert.deepEqual(writes[0][0].options, { entryId: "entry_1", limit: "30" });
  assert.equal(writes[0][1], 200);
});
