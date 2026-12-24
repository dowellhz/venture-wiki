"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("core write smoke waits until an updated entry is visible", async () => {
  const { waitForPersistedEntry } = await import("../scripts/smoke-core-write-journey.mjs");
  let reads = 0;
  const client = {
    async get() {
      reads += 1;
      return response({
        ok: true,
        entry: {
          id: "entry_smoke",
          summary: reads < 3 ? "old summary" : "new summary"
        }
      });
    }
  };

  const entry = await waitForPersistedEntry(client, "entry_smoke", "new summary", {
    maxAttempts: 3,
    baseDelayMs: 0
  });

  assert.equal(reads, 3);
  assert.equal(entry.summary, "new summary");
});

test("core write smoke reports the final persisted value after bounded retries", async () => {
  const { waitForPersistedEntry } = await import("../scripts/smoke-core-write-journey.mjs");
  const client = {
    async get() {
      return response({ ok: true, entry: { id: "entry_smoke", summary: "old summary" } });
    }
  };

  await assert.rejects(
    () => waitForPersistedEntry(client, "entry_smoke", "new summary", {
      maxAttempts: 2,
      baseDelayMs: 0
    }),
    /got id=entry_smoke summary="old summary"/
  );
});

function response(payload) {
  return {
    ok: () => true,
    status: () => 200,
    text: async () => JSON.stringify(payload)
  };
}
