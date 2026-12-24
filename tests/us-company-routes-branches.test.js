const assert = require("node:assert/strict");
const test = require("node:test");

const { createUsCompanyRoutes, _test } = require("../us-company/routes.js");

function createHarness({ store = null, body = {}, ...overrides } = {}) {
  const payloads = [];
  const logs = [];
  const routes = createUsCompanyRoutes({
    json: async (_res, payload) => payloads.push(payload),
    logApi: (...args) => logs.push(args),
    readBodyJson: async () => body,
    readState: async () => ({ usCompanyRadar: { config: {}, candidates: [], runs: [] }, entries: [], sources: [] }),
    writeState: async () => {},
    postgresWikiStore: store,
    ...overrides
  });
  return { routes, payloads, logs };
}

async function request(harness, method, pathname) {
  return harness.routes.handle({ method }, {}, new URL(`http://localhost${pathname}`));
}

test("US company route helpers distinguish every supported endpoint", () => {
  assert.equal(_test.isDetailPath("/api/us-company/detail"), true);
  assert.equal(_test.isPdfPath("/api/us-company/pdf"), true);
  assert.equal(_test.isSourceSupplementPath("/api/us-company/sources/supplement"), true);
  assert.equal(_test.isStatusPath("/api/us-company/radar/status"), true);
  assert.equal(_test.isNativeDirectoryPath("/api/us-company/directory"), true);
  assert.equal(_test.isDirectoryPath("/api/us-company/directory"), true);
  assert.equal(_test.isLegacyDirectoryPath("/api/us-company/radar/directory"), false);
  assert.equal(_test.isConfigPath("/api/us-company/config"), true);
  assert.equal(_test.isDeletePath("/api/us-company/delete"), true);
  assert.equal(_test.isActionPath("/api/us-company/radar/action"), true);
  assert.equal(_test.isSearchTestPath("/api/us-company/radar/search-test"), true);
  assert.equal(_test.isDetailPath("/other"), false);
});

test("US company source supplement route returns rebuilt detail", async () => {
  const committed = [];
  const store = {
    ...require("./helpers/durable-pipeline-store.js").createDurablePipelineStore(),
    readUsCompanyById: async () => ({ id: "us_1", title: "Acme AI", nameEn: "Acme AI" }),
    readUsCompanySources: async () => [],
    readUsCompanyVersions: async () => [],
    readUsCompanyReferenceCode: async () => "US001",
    commitUsCompanySourceSupplement: async (payload) => {
      committed.push(payload);
      return { ok: true, companyId: "us_1" };
    }
  };
  const harness = createHarness({
    store,
    body: { companyId: "us_1", urlText: "https://acme.test/about" },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: "About Acme AI",
        text: `Acme AI builds enterprise software. ${"Acme AI platform. ".repeat(10)}`
      })
    },
    modelAnalysisService: {
      normalizeUsCompanyRadarCandidate: async () => ({ relevantSourceUrls: ["https://acme.test/about"] })
    },
    usCompanyProfileService: {
      enhanceCandidateProfile: async (company) => company
    }
  });

  assert.equal(await request(harness, "POST", "/api/us-company/sources/supplement"), true);
  assert.equal(harness.payloads[0].ok, true);
  assert.equal(harness.payloads[0].accepted, 1);
  assert.equal(harness.payloads[0].detail.company.id, "us_1");
  assert.equal(committed.length, 1);
});

test("US company routes refresh search configuration only on matched writes", async () => {
  let before = 0;
  const harness = createHarness({ onBeforeHandle: async () => { before += 1; } });
  assert.equal(await request(harness, "PATCH", "/other"), false);
  assert.equal(await request(harness, "POST", "/api/jobs/status"), false);
  assert.equal(before, 0);
  await request(harness, "GET", "/api/us-company/radar/status?scope=activity");
  assert.equal(before, 0);
  await request(harness, "POST", "/api/us-company/radar/action");
  assert.equal(before, 1);
});

test("US company update reports missing store id and company", async () => {
  let harness = createHarness({ body: { companyId: "us_1" } });
  await request(harness, "POST", "/api/us-company/update");
  assert.equal(harness.payloads[0].ok, false);
  assert.match(harness.payloads[0].error, /store required/);

  harness = createHarness({ store: { readUsCompanyById: async () => null, upsertUsCompanyRecord: async () => ({ ok: true }) }, body: {} });
  await request(harness, "POST", "/api/us-company/update");
  assert.match(harness.payloads[0].error, /id required/);

  harness = createHarness({ store: { readUsCompanyById: async () => null, upsertUsCompanyRecord: async () => ({ ok: true }) }, body: { entryId: "missing" } });
  await request(harness, "POST", "/api/us-company/update");
  assert.match(harness.payloads[0].error, /not found/);
});

test("US company update filters unsafe patch fields and preserves failed writes", async () => {
  const writes = [];
  const store = {
    readUsCompanyById: async () => ({ id: "us_1", title: "Old", versions: "bad" }),
    upsertUsCompanyRecord: async (company) => {
      writes.push(company);
      return { ok: false, error: "write failed" };
    },
    readUsCompanySources: async () => [],
    readUsCompanyVersions: async () => []
  };
  const harness = createHarness({
    store,
    body: {
      companyId: "us_1",
      patch: {
        title: "New",
        unsafe: "drop",
        formattedSections: { 融资历史: { rounds: [{ investors: "错误展示副本" }] } },
        sections: { 公司简介: "新简介", 融资历史: "错误展示文本" }
      }
    }
  });
  await request(harness, "POST", "/api/us-company/update");
  assert.equal(harness.payloads[0].ok, false);
  assert.equal(writes[0].unsafe, undefined);
  assert.equal(writes[0].formattedSections?.融资历史, undefined);
  assert.equal(writes[0].sections.融资历史, "");
  assert.equal(writes[0].sections.公司简介, "新简介");
  assert.equal(writes[0].versions.length, 1);
  assert.equal(writes[0].companyName, "New");
});

test("US company version routes cover missing stores records and fallback pagination", async () => {
  let harness = createHarness({ store: {} });
  await request(harness, "GET", "/api/us-company/versions");
  assert.deepEqual(harness.payloads[0].versions, []);
  assert.equal(harness.payloads[0].ok, false);
  await request(harness, "GET", "/api/us-company/version?versionId=missing");
  assert.match(harness.payloads[1].error, /store required/);
  await request(harness, "GET", "/api/us-company/versions/compare?versionId=missing");
  assert.match(harness.payloads[2].error, /store required/);

  const store = {
    readUsCompanyVersions: async () => [{ id: "v1" }],
    getUsCompanyVersion: async () => null,
    readUsCompanyById: async () => null
  };
  harness = createHarness({ store });
  await request(harness, "GET", "/api/us-company/versions?entryId=us_1&limit=bad&offset=bad");
  assert.equal(harness.payloads[0].total, 1);
  assert.equal(harness.payloads[0].limit, 20);
  assert.equal(harness.payloads[0].offset, 0);
  await request(harness, "GET", "/api/us-company/version?versionId=missing");
  assert.match(harness.payloads[1].error, /Version not found/);
  await request(harness, "GET", "/api/us-company/versions/compare?versionId=missing");
  assert.match(harness.payloads[2].error, /Version not found/);
});

test("US company status directory config search and action endpoints dispatch payloads", async () => {
  const savedConfigs = [];
  const harness = createHarness({
    body: { enabled: "1" },
    onConfigSaved: (config) => savedConfigs.push(config),
    usCompanyDirectoryStateReader: async () => ({ entries: [] })
  });
  for (const [method, path] of [
    ["GET", "/api/us-company/radar/status?limit=2&runLimit=1"],
    ["GET", "/api/us-company/directory?page=1&limit=2&q=acme&filter=active&sort=name"],
    ["POST", "/api/us-company/config"],
    ["POST", "/api/us-company/radar/search-test"],
    ["POST", "/api/us-company/radar/action"]
  ]) {
    assert.equal(await request(harness, method, path), true);
  }
  assert.equal(harness.payloads.length, 5);
  assert.equal(savedConfigs.length, 1);
  assert.equal(harness.logs.length, 5);
});

test("US company PDF route returns structured failure for a missing company", async () => {
  let status = 0;
  let body = "";
  const harness = createHarness({
    store: { readUsCompanyById: async () => null },
    readState: async () => ({ entries: [], sources: [] })
  });
  const res = {
    writeHead: (code) => { status = code; },
    end: (chunk) => { body = String(chunk || ""); }
  };
  assert.equal(await harness.routes.handle({ method: "GET" }, res, new URL("http://localhost/api/us-company/pdf?id=missing")), true);
  assert.equal(status, 404);
  assert.equal(JSON.parse(body).ok, false);
});

test("US company detail and delete routes dispatch through domain services", async () => {
  const harness = createHarness({
    body: { companyId: "missing" },
    store: { readUsCompanyById: async () => null },
    readState: async () => ({ usCompanyRadar: { config: {}, candidates: [], runs: [] }, entries: [], sources: [] })
  });
  assert.equal(await request(harness, "GET", "/api/us-company/detail?companyId=missing"), true);
  assert.equal(harness.payloads[0].ok, false);
  assert.equal(await request(harness, "POST", "/api/us-company/delete"), true);
  assert.equal(harness.payloads.length, 2);
  assert.equal(harness.logs.length, 2);
});

test("US company funding update resets projections and persists funding bundle and version", async () => {
  const writes = [];
  const store = {
    readUsCompanyById: async () => ({
      id: "us_1",
      title: "Old",
      companyName: "Old",
      nameEn: "Old",
      status: "",
      versions: [],
      fundingClaims: [{ id: "old" }],
      canonicalFundingEvents: [{ id: "old" }],
      fundingProjection: { version: 2 },
      fundingFactsVersion: 2
    }),
    upsertUsCompanyRecord: async (company, metadata) => { writes.push(["company", company, metadata]); return { ok: true }; },
    replaceUsCompanyFundingBundle: async (...args) => writes.push(["funding", ...args]),
    recordUsCompanyVersion: async (...args) => writes.push(["version", ...args]),
    readUsCompanySources: async () => [],
    readUsCompanyVersions: async () => []
  };
  const harness = createHarness({
    store,
    body: {
      companyId: "us_1",
      actor: "editor",
      reason: "correct funding",
      patch: {
        title: "New",
        fundingEvents: [{ date: "2026-07-01", round: "Series A", amount: "$10M", investors: [{ name: "Alice", entityType: "person", role: "investor" }], sourceUrl: "https://example.test/funding" }]
      }
    }
  });
  await request(harness, "POST", "/api/us-company/update");
  assert.equal(harness.payloads[0].ok, true);
  assert.equal(writes.some(([type]) => type === "funding"), true);
  assert.equal(writes.some(([type]) => type === "version"), true);
  const company = writes.find(([type]) => type === "company")[1];
  assert.equal(company.title, "New");
  assert.equal(company.status, "已发布");
  assert.equal(company.versions[0].by, "editor");
});

test("activity scope skips discovery and full directory, including for legacy data", async () => {
  const harness = createHarness({
    readState: async () => ({ usCompanyRadar: { candidates: [
      { id: "a", companyName: "A", ingestStatus: "queued", evidence: "private" },
      { id: "b", ingestStatus: "done" }
    ] } })
  });
  await request(harness, "GET", "/api/us-company/radar/status?scope=activity");
  const [result] = harness.payloads;
  assert.equal(result.ok, true);
  assert.deepEqual(result.candidates.map(item => item.id), ["a"]);
  assert.equal(result.candidates[0].evidence, undefined);
  assert.equal(result.metrics, undefined);
});

test("runtime config queries never select candidate or run rows", async () => {
  const { readUsCompanyRadarConfig } = require("../us-company/radar-state-repository-adapter.js");
  const { createPostgresUsCompanyRadarStore } = require("../storage/postgres/postgres-us-company-radar-store.js");
  const store = createPostgresUsCompanyRadarStore({
    query: async sql => {
      assert.match(sql, /FROM wiki_us_company_config/);
      return { rows: [{ value: { config: { enabled: true } } }] };
    }
  });
  assert.deepEqual(await readUsCompanyRadarConfig(store), { enabled: true });
});
