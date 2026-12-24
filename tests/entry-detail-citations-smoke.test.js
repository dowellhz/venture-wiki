"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("entry detail citations smoke parses candidate options", async () => {
  const { readOptions } = await import("../scripts/smoke-entry-detail-citations.mjs");

  const options = readOptions([
    "--url", "http://example.test/",
    "--entry", "entry_company",
    "--limit", "7"
  ], {
    WIKI_SMOKE_USERNAME: "admin",
    WIKI_SMOKE_PASSWORD: "secret"
  });

  assert.equal(options.baseUrl, "http://example.test");
  assert.equal(options.entryId, "entry_company");
  assert.equal(options.candidateLimit, 7);
  assert.equal(options.username, "admin");
  assert.equal(options.password, "secret");
});

test("entry detail citations smoke resolves explicit and directory candidates", async () => {
  const { resolveSmokePaths, pickCitationSmokeEntryIds } = await import("../scripts/smoke-entry-detail-citations.mjs");
  const requested = [];
  const context = {
    request: {
      get: async (route) => {
        requested.push(route);
        return {
          ok: () => true,
          json: async () => ({
            ok: true,
            page: {
              entries: [
                { id: "entry_one" },
                { id: "" },
                { id: "entry_two" }
              ]
            }
          })
        };
      }
    }
  };

  assert.deepEqual(await resolveSmokePaths(context, { entryId: "entry_explicit" }), [
    "/?view=wiki&entry=entry_explicit&type=%E5%85%AC%E5%8F%B8&smoke=entry-detail-citations"
  ]);
  assert.deepEqual(await pickCitationSmokeEntryIds(context, { candidateLimit: 2 }), ["entry_one", "entry_two"]);
  assert.deepEqual(await resolveSmokePaths(context, { candidateLimit: 2 }), [
    "/?view=wiki&entry=entry_one&type=%E5%85%AC%E5%8F%B8&smoke=entry-detail-citations",
    "/?view=wiki&entry=entry_two&type=%E5%85%AC%E5%8F%B8&smoke=entry-detail-citations"
  ]);
  assert.equal(requested[0], "/api/wiki-directory/entries?type=%E5%85%AC%E5%8F%B8&page=1&pageSize=2");
});
