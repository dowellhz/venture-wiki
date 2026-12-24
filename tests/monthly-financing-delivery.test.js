"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMonthlyFinancingPublicationEmailAdapter
} = require("../financing-trends/monthly-financing-publication-email-adapter.js");
const {
  MONTHLY_FINANCING_DELIVERY_JOB_TYPE,
  prepareMonthlyFinancingDeliveryJob,
  runMonthlyFinancingDeliveryJob
} = require("../financing-trends/monthly-financing-delivery-job.js");

test("monthly financing delivery job identity is stable per published revision", () => {
  const first = prepareMonthlyFinancingDeliveryJob({ entryId: "monthly_1", entryRevision: 3, eventId: "event_1" });
  const second = prepareMonthlyFinancingDeliveryJob({ entryId: "monthly_1", entryRevision: 3, eventId: "event_1" });

  assert.equal(first.type, MONTHLY_FINANCING_DELIVERY_JOB_TYPE);
  assert.equal(first.jobId, second.jobId);
  assert.match(first.jobId, /monthly_1_revision_3/);
});

test("monthly financing delivery sends the exact frozen entry revision", async () => {
  const calls = [];
  const deliver = createMonthlyFinancingPublicationEmailAdapter({
    readEntryVersion: async (entryId, revision) => ({
      id: entryId,
      type: "速递",
      title: "AI 投融资月报",
      companyIntro: "# 摘要\n本月融资保持活跃。",
      financingTrend: { outputDir: "data/financing-trends/ai" },
      frozenRevision: revision
    }),
    listRecipients: async () => [
      { email: "VC@example.com", status: "active" },
      { email: "ignored@example.com", status: "unsubscribed" }
    ],
    sendEmail: async (message) => { calls.push(message); return { ok: true, messageId: "mail_1" }; }
  });

  const result = await deliver({ entryId: "monthly_1", entryRevision: 3 });

  assert.equal(result.ok, true);
  assert.deepEqual(calls[0].recipients, ["vc@example.com"]);
  assert.equal(calls[0].idempotencyKey, "monthly-financing:monthly_1:revision-3");
  assert.match(calls[0].html, /本月融资保持活跃/);
});

test("monthly financing delivery retries when its frozen version is unavailable", async () => {
  const deliver = createMonthlyFinancingPublicationEmailAdapter({
    readEntryVersion: async () => null,
    listRecipients: async () => [],
    sendEmail: async () => ({ ok: true })
  });
  let calls = 0;
  const result = await runMonthlyFinancingDeliveryJob({
    job: {
      type: MONTHLY_FINANCING_DELIVERY_JOB_TYPE,
      payload: { entryId: "monthly_1", entryRevision: 2, eventId: "event_1" }
    },
    deliver: async (message) => { calls += 1; return deliver(message); },
    retryPolicy: { maxAttempts: 2, baseDelayMs: 0, maxDelayMs: 0 }
  }).catch((error) => ({ ok: false, error: error.message }));

  assert.equal(result.ok, false);
  assert.match(result.error, /frozen monthly financing entry version unavailable/);
  assert.equal(calls, 2);
});
