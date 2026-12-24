"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntityWatchService } = require("../entity-watch/entity-watch-service.js");

test("entity watch service subscribes idempotently through the repository", async () => {
  let saved;
  const service = createEntityWatchService({
    repository: {
      upsertEntityWatch: async (watch) => {
        saved = watch;
        return { ok: true, watch };
      }
    },
    id: () => "watch_1",
    now: () => "2026-07-18T00:00:00.000Z"
  });

  const result = await service.subscribe({
    actor: "admin",
    refType: "us_company",
    refId: "us_1",
    label: "Distyl AI"
  });

  assert.equal(result.ok, true);
  assert.equal(saved.id, "watch_1");
  assert.deepEqual(saved.channels, ["in_app"]);
  assert.equal(saved.refType, "us_company");
});

test("entity watch feed reports unread version changes", async () => {
  const service = createEntityWatchService({
    repository: {
      listEntityWatchChanges: async () => [{
        refId: "entry_1",
        versionId: "version_2",
        unread: true
      }]
    }
  });

  const result = await service.readFeed("admin", { limit: 1000 });

  assert.equal(result.ok, true);
  assert.equal(result.unread, 1);
  assert.equal(result.items.length, 1);
});
