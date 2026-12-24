const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createWeeklyFinancingRoutes } = require("../routes/weekly-financing-routes.js");
const { createMockResponse } = require("./helpers/http.js");

function json(res, payload) {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

test("weekly financing routes generate digest and report status", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "weekly-financing-routes-"));
  try {
    let body = {
      from: "2026-06-26",
      to: "2026-07-02",
      noPostgres: true,
      minCompanies: 2
    };
    const routes = createWeeklyFinancingRoutes({
      json,
      rootDir,
      readBodyJson: async () => body,
      pdfRenderer: async () => Buffer.from("%PDF weekly"),
      readState: async () => ({
        financingRadar: {
          candidates: [{
            id: "candidate_1",
            companyName: "本周融资公司",
            autoIngestStatus: "completed",
            financingDate: "2026-07-02",
            round: "A轮",
            sourceUrl: "https://example.com/week"
          }]
        },
        entries: [{
          id: "entry_1",
          type: "公司",
          title: "最近入库公司",
          status: "已发布",
          createdAt: "2026-07-01T00:00:00.000Z",
          financingHistory: [{ round: "B轮", amount: "1亿元" }],
          sourceIds: ["source_1"]
        }],
        sources: [{
          id: "source_1",
          title: "最近入库公司融资",
          url: "https://example.com/recent"
        }]
      })
    });

    const generateRes = createMockResponse();
    await routes.handle({ method: "POST" }, generateRes, new URL("http://localhost/api/weekly-financing/generate"));
    const generated = JSON.parse(generateRes.body);

    assert.equal(generated.ok, true);
    assert.equal(generated.events, 1);
    assert.equal(generated.digest.backfillEvents.length, 0);

    const statusRes = createMockResponse();
    await routes.handle({ method: "GET" }, statusRes, new URL("http://localhost/api/weekly-financing/status"));
    const status = JSON.parse(statusRes.body);

    assert.equal(status.ok, true);
    assert.equal(status.digests.length, 1);
    assert.equal(status.digests[0].eventCount, 1);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

test("weekly financing route send-test records skipped email when disabled", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "weekly-financing-send-"));
  try {
    let body = {
      from: "2026-06-26",
      to: "2026-07-02",
      noPostgres: true
    };
    const routes = createWeeklyFinancingRoutes({
      json,
      rootDir,
      readBodyJson: async () => body,
      pdfRenderer: async () => Buffer.from("%PDF weekly"),
      readState: async () => ({
        financingRadar: {
          candidates: [{
            id: "candidate_1",
            companyName: "本周融资公司",
            financingDate: "2026-07-02",
            round: "A轮",
            sourceUrl: "https://example.com/week"
          }]
        },
        entries: [],
        sources: []
      })
    });

    const generateRes = createMockResponse();
    await routes.handle({ method: "POST" }, generateRes, new URL("http://localhost/api/weekly-financing/generate"));
    const generated = JSON.parse(generateRes.body);

    body = { outputDir: generated.outputDir };
    const sendRes = createMockResponse();
    await routes.handle({ method: "POST" }, sendRes, new URL("http://localhost/api/weekly-financing/send-test"));
    const sent = JSON.parse(sendRes.body);

    assert.equal(sent.ok, true);
    assert.equal(sent.email.status, "skipped");
    assert.match(sent.email.error, /未开启/);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

test("weekly financing routes manage email subscriptions", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "weekly-financing-subscribe-"));
  try {
    let appState = {};
    let body = { email: "Reader <reader@example.com>" };
    const routes = createWeeklyFinancingRoutes({
      json,
      rootDir,
      readBodyJson: async () => body,
      pdfRenderer: async () => Buffer.from("%PDF weekly"),
      readState: async () => appState,
      writeState: async (next) => { appState = next; }
    });

    const subscribeRes = createMockResponse();
    await routes.handle({ method: "POST" }, subscribeRes, new URL("http://localhost/api/weekly-financing/subscribe"));
    const subscribed = JSON.parse(subscribeRes.body);
    assert.equal(subscribed.ok, true);
    assert.equal(subscribed.email, "reader@example.com");

    const listRes = createMockResponse();
    await routes.handle({ method: "GET" }, listRes, new URL("http://localhost/api/weekly-financing/subscriptions"));
    const listed = JSON.parse(listRes.body);
    assert.equal(listed.count, 1);
    assert.equal(listed.subscriptions[0].email, "reader@example.com");

    body = { email: "reader@example.com" };
    const unsubscribeRes = createMockResponse();
    await routes.handle({ method: "POST" }, unsubscribeRes, new URL("http://localhost/api/weekly-financing/unsubscribe"));
    const unsubscribed = JSON.parse(unsubscribeRes.body);
    assert.equal(unsubscribed.ok, true);
    assert.equal(unsubscribed.subscriptions, 0);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

test("weekly financing routes use the injected Reporting contract service", async () => {
  const calls = [];
  const service = {
    getStatus: async (message) => { calls.push(["status", message]); return { ok: true }; },
    generateDigest: async (message) => {
      calls.push(["generate", message]);
      return { ok: true, accepted: true, operationId: "job_weekly_1", status: "queued" };
    }
  };
  const routes = createWeeklyFinancingRoutes({
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    readBodyJson: async () => ({ variant: "overseas" }),
    weeklyFinancingService: service
  });
  const res = createMockResponse();

  await routes.handle(
    { method: "GET" },
    res,
    new URL("http://localhost/api/weekly-financing/status?limit=7")
  );

  assert.deepEqual(calls, [["status", { limit: "7" }]]);
  assert.equal(JSON.parse(res.body).ok, true);

  const generateRes = createMockResponse();
  await routes.handle(
    { method: "POST" },
    generateRes,
    new URL("http://localhost/api/weekly-financing/generate")
  );
  assert.equal(generateRes.statusCode, 202);
  assert.deepEqual(calls.at(-1), ["generate", { variant: "overseas" }]);
});
