const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyRoutes } = require("../us-company/routes.js");

test("US company PDF route renders a PDF for native US company detail", async () => {
  const chunks = [];
  let statusCode = 0;
  let headers = {};
  const store = {
    readUsCompanyById: async () => ({
      id: "us_skild",
      title: "Skild AI",
      type: "US公司",
      summary: "Skild AI 是一家机器人基础模型公司。",
      sections: {
        公司简介: "Skild AI 构建机器人通用大脑。"
      },
      sourceIds: ["source_1"]
    }),
    readUsCompanySources: async () => [{
      id: "source_1",
      title: "Skild AI source",
      url: "https://example.com/skild",
      sourceType: "funding_news",
      text: "Skild AI builds a general-purpose robot brain."
    }],
    readUsCompanyVersions: async () => [],
    readUsCompanyRecords: async () => [{ id: "us_skild", title: "Skild AI" }]
  };
  const routes = createUsCompanyRoutes({
    json: async () => {},
    readBodyJson: async () => ({}),
    readState: async () => ({ entries: [], sources: [] }),
    writeState: async () => {},
    postgresWikiStore: store
  });
  const res = {
    writeHead: (code, nextHeaders) => {
      statusCode = code;
      headers = nextHeaders;
    },
    end: (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
  };

  const handled = await routes.handle(
    { method: "GET" },
    res,
    new URL("http://localhost/api/us-company/pdf?id=us_skild")
  );

  const body = Buffer.concat(chunks);
  assert.equal(handled, true);
  assert.equal(statusCode, 200);
  assert.equal(headers["Content-Type"], "application/pdf");
  assert.equal(body.subarray(0, 4).toString("utf8"), "%PDF");
});

test("US company routes update native company and expose versions", async () => {
  let company = {
    id: "us_omen",
    title: "Omen AI",
    type: "US公司",
    summary: "旧摘要",
    sections: { 公司简介: "旧简介" },
    updatedAt: "2026-06-30T00:00:00.000Z"
  };
  const versions = [{
    id: "us_omen:version_1",
    companyId: "us_omen",
    versionNo: 1,
    snapshot: { id: "us_omen", title: "Omen AI", summary: "旧摘要", sections: { 公司简介: "旧简介" } },
    reason: "初版",
    actor: "system",
    createdAt: "2026-06-30T00:00:00.000Z"
  }];
  const store = {
    readUsCompanyById: async (companyId) => companyId === company.id ? { ...company } : null,
    readUsCompanySources: async () => [],
    readUsCompanyVersions: async () => versions,
    readUsCompanyRecords: async () => [{ id: company.id, title: company.title }],
    upsertUsCompanyRecord: async (next) => {
      company = { ...next };
      return { ok: true, companyId: next.id };
    },
    recordUsCompanyVersion: async ({ company: snapshot, reason, actor }) => {
      versions.unshift({
        id: "us_omen:version_2",
        companyId: "us_omen",
        versionNo: 2,
        snapshot,
        reason,
        actor,
        createdAt: "2026-07-01T00:00:00.000Z"
      });
      return { ok: true, id: "us_omen:version_2", versionNo: 2 };
    },
    listUsCompanyVersions: async () => ({ versions, total: versions.length, limit: 20, offset: 0, hasMore: false }),
    getUsCompanyVersion: async (versionId) => versions.find((item) => item.id === versionId) || null
  };
  let jsonPayload = null;
  const relationQueue = [];
  const routes = createUsCompanyRoutes({
    json: async (_res, payload) => { jsonPayload = payload; },
    readBodyJson: async () => ({
      companyId: "us_omen",
      patch: { summary: "新摘要", sections: { 公司简介: "新简介" } },
      actor: "tester",
      reason: "单项编辑：摘要"
    }),
    readState: async () => ({ entries: [], sources: [] }),
    writeState: async () => {},
    postgresWikiStore: store,
    contentRelationService: {
      enqueueUsCompany: async (companyId, options) => {
        relationQueue.push({ companyId, options });
        return { ok: true, task: { id: "task_update" } };
      }
    }
  });

  assert.equal(await routes.handle({ method: "POST" }, {}, new URL("http://localhost/api/us-company/update")), true);
  assert.equal(jsonPayload.ok, true);
  assert.equal(company.summary, "新摘要");
  assert.equal(company.sections.公司简介, "新简介");
  assert.equal(versions[0].reason, "单项编辑：摘要");
  assert.equal(relationQueue[0].companyId, "us_omen");
  assert.equal(relationQueue[0].options.actor, "US 公司更新");
  assert.match(relationQueue[0].options.sourceRevision, /^company:/);

  assert.equal(await routes.handle({ method: "GET" }, {}, new URL("http://localhost/api/us-company/versions?companyId=us_omen")), true);
  assert.equal(jsonPayload.ok, true);
  assert.equal(jsonPayload.versions.length, 2);

  assert.equal(await routes.handle({ method: "GET" }, {}, new URL("http://localhost/api/us-company/version?versionId=us_omen%3Aversion_2")), true);
  assert.equal(jsonPayload.ok, true);
  assert.equal(jsonPayload.version.id, "us_omen:version_2");

  assert.equal(await routes.handle({ method: "GET" }, {}, new URL("http://localhost/api/us-company/versions/compare?versionId=us_omen%3Aversion_2")), true);
  assert.equal(jsonPayload.ok, true);
  assert.equal(jsonPayload.entryId, "us_omen");
});
