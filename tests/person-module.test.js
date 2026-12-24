"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { composeApplicationModules } = require("../core/application-composition.js");
const { PERSON_MODULE_CAPABILITIES, createPersonModule } = require("../person/module.js");

test("person module owns duplicate review query and resolution", async () => {
  const resolutions = [];
  const catalog = await composeApplicationModules({
    capabilities: {
      [PERSON_MODULE_CAPABILITIES.DUPLICATE_REVIEW]: {
        readPendingReviewState: async () => ({
          reviewQueue: [{ id: "person_a::person_b" }],
          summary: { queuedForReview: 1 }
        }),
        resolveReview: async (message) => {
          resolutions.push(message);
          return { ok: true, action: message.action };
        }
      }
    },
    modules: [createPersonModule()]
  });

  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "person.duplicate-review.pending",
    version: 1,
    message: {}
  }), {
    reviewQueue: [{ id: "person_a::person_b" }],
    summary: { queuedForReview: 1 }
  });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "person.duplicate-review.resolve",
    version: 1,
    message: { reviewId: "person_a::person_b", action: "keep_separate", actor: "admin" }
  }), { ok: true, action: "keep_separate" });
  assert.equal(resolutions.length, 1);
});

test("person module fails closed without its duplicate review owner", async () => {
  await assert.rejects(composeApplicationModules({
    capabilities: {},
    modules: [createPersonModule()]
  }), /requires missing capability/);
});
