const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyRoutes } = require("../us-company/routes.js");


test("US radar routes expose search test endpoint", async () => {
  let responsePayload = null;
  const routes = createUsCompanyRoutes({
    json: async (_res, payload) => { responsePayload = payload; },
    readBodyJson: async () => ({ query: "Omen AI Series A" }),
    readState: async () => ({ usCompanyRadar: { config: {}, candidates: [], runs: [] } }),
    writeState: async () => {},
    crawlerService: {
      fetchConfiguredSearchInfo: async () => ({
        providers: ["BingDirect"],
        urls: ["https://techcrunch.com/omen-ai"],
        pages: [{ url: "https://techcrunch.com/omen-ai", title: "Omen AI", rawText: "Omen AI funding" }]
      })
    }
  });

  const handled = await routes.handle(
    { method: "POST" },
    {},
    new URL("https://example.test/api/us-company/radar/search-test")
  );

  assert.equal(handled, true);
  assert.equal(responsePayload.ok, true);
  assert.equal(responsePayload.action, "search-test");
  assert.equal(responsePayload.searchTest.urlCount, 1);
});

test("US company delete route removes native company and resets radar candidate", async () => {
  let responsePayload = null;
  let radar = {
    config: {},
    candidates: [{
      id: "candidate_1",
      nameEn: "Lama AI",
      status: "published_new",
      ingestStatus: "completed",
      publishedUsCompanyId: "candidate_1",
      publishedEntryTitle: "Lama AI"
    }],
    runs: []
  };
  const deleted = [];
  const routes = createUsCompanyRoutes({
    json: async (_res, payload) => { responsePayload = payload; },
    readBodyJson: async () => ({ companyId: "candidate_1", actor: "tester" }),
    readState: async () => ({ usCompanyRadar: radar }),
    writeState: async (next) => { radar = next.usCompanyRadar; },
    postgresWikiStore: {
      readUsCompanyById: async () => ({ id: "candidate_1", title: "Lama AI" }),
      deleteUsCompanyRecord: async (companyId) => {
        deleted.push(companyId);
        return { ok: true, companyId };
      },
      readUsCompanyRadarState: async () => radar,
      writeUsCompanyRadarState: async (next) => { radar = next; },
      readUsCompanyRecords: async () => []
    }
  });

  const handled = await routes.handle(
    { method: "POST" },
    {},
    new URL("https://example.test/api/us-company/delete")
  );

  assert.equal(handled, true);
  assert.equal(responsePayload.ok, true);
  assert.equal(responsePayload.action, "delete-company");
  assert.deepEqual(deleted, ["candidate_1"]);
  assert.equal(radar.candidates.length, 0);
});
