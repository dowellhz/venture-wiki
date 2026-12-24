"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createResearchAgentService } = require("../company/public.js");

function createService(fetchImpl, apiKey = "secret") {
  return createResearchAgentService({
    crawlerService: { fetchCompanyInfoByQueries: async () => ({ pages: [] }) },
    getModelConfig: () => ({
      requiresApiKey: true,
      apiKey,
      baseUrl: "https://model.test",
      model: "planner"
    }),
    appendAuditEvent: async () => {},
    templates: { 公司: ["CEO"] },
    noEvidenceText: "无证据",
    normalizeWikiText: (value) => String(value || ""),
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    isAbortError: () => false,
    getRuntimeValue: () => "",
    fetchImpl
  });
}

test("research planning restores each confirmed model input without another paid request", async () => {
  let fetches = 0;
  const persisted = {};
  const fetchImpl = async () => {
    fetches += 1;
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({
          coverage: [{ field: "CEO", status: "missing", reason: "missing", sourceCount: 0 }],
          queries: [{ section: "CEO", intendedFields: ["CEO"], query: "Acme CEO" }]
        }) } }]
      })
    };
  };
  const createContext = () => ({
    radarBusinessTaskId: "ingest-business-1",
    checkpointData: structuredClone(persisted),
    checkpoint: async (patch) => {
      Object.assign(persisted, structuredClone(patch));
      return { ok: true };
    }
  });

  const first = await createService(fetchImpl).planResearchQueries(
    { companyName: "Acme", text: "same evidence" },
    createContext()
  );
  const restored = await createService(fetchImpl, "rotated-secret").planResearchQueries(
    { companyName: "Acme", text: "same evidence" },
    createContext()
  );

  assert.match(first.queries[0].query, /^Acme CEO/);
  assert.deepEqual(restored, first);
  assert.equal(fetches, 1);
  assert.equal(Object.keys(persisted).filter((key) => key.startsWith("companyModelResult_")).length, 1);

  await createService(fetchImpl).planResearchQueries(
    { companyName: "Acme", text: "changed evidence" },
    createContext()
  );
  assert.equal(fetches, 2);
  assert.equal(Object.keys(persisted).filter((key) => key.startsWith("companyModelResult_")).length, 2);
});
