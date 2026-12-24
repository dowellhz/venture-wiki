"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  generateMeetingPrepWithRetry
} = require("../connectors/feishu/meeting-prep-generation-retry-service.js");

test("meeting prep generation retry service preserves the job checkpoint function", async () => {
  const checkpoint = async () => {};
  let options;
  const result = await generateMeetingPrepWithRetry({
    context: { checkpoint, checkpointData: {}, reportProgress: () => {} },
    meetingPrepService: {
      generate: async (_request, input) => {
        options = input;
        return { ok: true };
      }
    },
    meetingPrepState: {},
    request: { companyName: "Acme" }
  });

  assert.equal(result.ok, true);
  assert.equal(options.checkpoint, checkpoint);
});

test("meeting prep generation retry service propagates user cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => generateMeetingPrepWithRetry({
    context: { signal: controller.signal, checkpointData: {} },
    meetingPrepService: {
      generate: async () => ({
        ok: false,
        error: "This operation was aborted",
        aborted: true,
        retryable: true
      })
    },
    meetingPrepState: {},
    request: { companyName: "Acme" }
  }), { name: "AbortError" });
});
