"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createWeeklyFinancingPublicationEmailAdapter
} = require("../weekly-financing/entry-publication-email-adapter.js");

test("weekly publication delivery reads the committed entry and sends its frozen output", async () => {
  const calls = [];
  const adapter = createWeeklyFinancingPublicationEmailAdapter({
    readEntry: async () => ({
      id: "weekly-1",
      type: "速递",
      weeklyFinancing: { outputDir: "data/weekly-financing/weekly-1" }
    }),
    sendExistingDigestEmail: async (input) => {
      calls.push(input);
      return { ok: true, email: { status: "sent", messageId: "mail-1" } };
    }
  });

  const result = await adapter({ entryId: "weekly-1", entryRevision: 3 });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{
    outputDir: "data/weekly-financing/weekly-1",
    entryId: "weekly-1",
    test: false
  }]);
});

test("weekly publication delivery ignores unrelated published entries", async () => {
  let sent = false;
  const adapter = createWeeklyFinancingPublicationEmailAdapter({
    readEntry: async () => ({ id: "company-1", type: "公司" }),
    sendExistingDigestEmail: async () => { sent = true; }
  });

  const result = await adapter({ entryId: "company-1" });

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(sent, false);
});

test("weekly publication delivery returns a retained failure for outbox retry", async () => {
  const adapter = createWeeklyFinancingPublicationEmailAdapter({
    readEntry: async () => ({ type: "速递", weeklyFinancing: { outputDir: "digest" } }),
    sendExistingDigestEmail: async () => ({ ok: false, error: "provider timeout" })
  });

  const result = await adapter({ entryId: "weekly-1" });

  assert.equal(result.ok, false);
  assert.equal(result.retained, true);
  assert.match(result.error, /provider timeout/);
});
