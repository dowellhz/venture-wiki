"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createLocalFinancingRadarAdminStateReader
} = require("../storage/local/financing-radar-admin-state-reader.js");
const {
  createLocalUsCompanyDirectoryStateReader
} = require("../storage/local/us-company-directory-state-reader.js");

test("local financing radar admin reader exposes only radar status fields", async () => {
  const events = [];
  const reader = createLocalFinancingRadarAdminStateReader({
    readState: async () => ({
      financingRadar: { candidates: [{ id: "candidate_1" }], runs: [] },
      entries: [{ id: "entry_1" }],
      drafts: [{ id: "draft_private" }],
      sources: [{ id: "source_private" }],
      users: [{ id: "user_private" }]
    }),
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });

  const projection = await reader.readStatusState({ candidateLimit: 5, runLimit: 3 });

  assert.deepEqual(Object.keys(projection).sort(), ["entries", "financingRadar"]);
  assert.equal(projection.financingRadar.candidates[0].id, "candidate_1");
  assert.equal(projection.entries[0].id, "entry_1");
  assert.equal(events[0].type, "financing.radar.local_status_projection_read");
});

test("local US directory reader exposes only generated overseas records", async () => {
  const events = [];
  const reader = createLocalUsCompanyDirectoryStateReader({
    readState: async () => ({
      usCompanyEntries: [{ id: "us_1" }],
      usCompanyRadar: { candidates: [{ id: "candidate_private" }] },
      entries: [{ id: "entry_private" }]
    }),
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });

  assert.deepEqual(await reader.readGeneratedUsCompanyEntries(), [{ id: "us_1" }]);
  assert.equal(events[0].type, "us_company.directory.local_projection_read");
});
