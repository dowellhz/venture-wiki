const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");

test("entry pdf service fails explicitly when bundle reader is unavailable", async () => {
  const { createEntryPdfService } = require("../report/entry-pdf-service.js");
  const service = createEntryPdfService();

  const result = await service.renderEntryPdf("missing");

  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
  assert.match(result.error, /bundle reader unavailable/);
});

test("api router entry pdf endpoint uses targeted bundle reader", async () => {
  let bundleReadCalled = false;
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      throw new Error("readState should not be called");
    },
    readEntryPdfBundle: async (entryId) => {
      bundleReadCalled = true;
      assert.equal(entryId, "missing");
      return { entry: null, state: { entries: [], sources: [] } };
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/entries/pdf?entryId=missing"));

  assert.equal(res.statusCode, 404);
  assert.equal(bundleReadCalled, true);
  assert.match(JSON.parse(res.body).error, /条目不存在/);
});

test("api router entry pdf endpoint uses postgres bundle reader by default", async () => {
  let entryReadCalled = false;
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      throw new Error("readState should not be called");
    },
    postgresWikiStore: {
      readEntryById: async (entryId) => {
        entryReadCalled = true;
        assert.equal(entryId, "missing");
        return null;
      },
      readSourcesByIds: async () => {
        throw new Error("sources should not be read for missing entry");
      }
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/entries/pdf?entryId=missing"));

  assert.equal(res.statusCode, 404);
  assert.equal(entryReadCalled, true);
  assert.match(JSON.parse(res.body).error, /条目不存在/);
});

test("api router entry pptx endpoint returns an already generated PowerPoint file", async () => {
  let responseBuffer = null;
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    entryPresentationJobService: {
      readPresentationDownload: async () => ({
        ok: true,
        buffer: Buffer.from("PK generated pptx"),
        artifact: { planningMode: "structured-ai", renderer: "pptxgenjs", contentRevision: "hash_1" }
      })
    },
    readEntryPdfBundle: async (entryId) => ({
      entry: {
        id: entryId,
        title: "演示报告",
        type: "速递",
        renderMode: "markdown",
        summary: "用于测试 PPTX 下载接口。",
        sections: { 核心业务: "提供企业知识管理服务。" },
        sourceIds: []
      },
      state: { entries: [], sources: [] }
    })
  });
  const res = {
    statusCode: 0,
    headers: {},
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end(body) { responseBuffer = body; }
  };

  await router.handle(
    { method: "GET", headers: {} },
    res,
    new URL("http://localhost/api/entries/pptx?entryId=entry_1")
  );

  assert.equal(res.statusCode, 200);
  assert.match(res.headers["Content-Type"], /presentationml\.presentation/);
  assert.match(res.headers["Content-Disposition"], /\.pptx/);
  assert.equal(responseBuffer.subarray(0, 2).toString("latin1"), "PK");
});

test("api router entry pptx job endpoint only creates background work", async () => {
  const calls = [];
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    entryPresentationJobService: {
      ensurePresentation: async (entryId, options) => {
        calls.push({ entryId, options });
        return { ok: true, accepted: true, jobId: "ppt_job_1" };
      }
    }
  });
  const res = createMockResponse();

  await router.handle(
    { method: "POST", headers: {} },
    res,
    new URL("http://localhost/api/entries/pptx/jobs?entryId=entry_1")
  );

  assert.equal(res.statusCode, 202);
  assert.equal(calls[0].entryId, "entry_1");
  assert.equal(calls[0].options.actor, "tester");
});

test("api router restricts original source archives to privileged roles", async () => {
  let served = false;
  const createRouter = (user) => createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => user },
    serveSourceArchiveFile: async (res) => {
      served = true;
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("archive");
      return true;
    }
  });

  const readerResponse = createMockResponse();
  await createRouter({ username: "reader", role: "user" }).handle(
    { method: "GET", headers: {} },
    readerResponse,
    new URL("http://localhost/api/source-archive?sourceId=src_1&file=raw.txt")
  );
  assert.equal(readerResponse.statusCode, 403);
  assert.equal(served, false);

  const adminResponse = createMockResponse();
  await createRouter({ username: "admin", role: "admin" }).handle(
    { method: "GET", headers: {} },
    adminResponse,
    new URL("http://localhost/api/source-archive?sourceId=src_1&file=raw.txt")
  );
  assert.equal(adminResponse.statusCode, 200);
  assert.equal(served, true);
});

test("api router entry markdown endpoint downloads industry report body", async () => {
  const markdown = "# 摘要\n\n行业研究报告正文。";
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readEntryPdfBundle: async (entryId) => ({
      entry: {
        id: entryId,
        title: "行业报告",
        type: "行业",
        renderMode: "markdown",
        companyIntro: markdown
      },
      state: { entries: [], sources: [] }
    })
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/entries/markdown?entryId=entry_1"));

  assert.equal(res.statusCode, 200);
  assert.match(res.headers["Content-Type"], /text\/markdown/);
  assert.match(res.headers["Content-Disposition"], /filename\*=UTF-8''/);
  assert.equal(res.body, markdown);
});

test("api router entry markdown endpoint downloads brief markdown body", async () => {
  const markdown = "# 摘要\n\n投融资速递正文。";
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readEntryPdfBundle: async (entryId) => ({
      entry: {
        id: entryId,
        title: "本周投融资速递",
        type: "速递",
        renderMode: "markdown",
        companyIntro: markdown
      },
      state: { entries: [], sources: [] }
    })
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/entries/markdown?entryId=brief_1"));

  assert.equal(res.statusCode, 200);
  assert.match(res.headers["Content-Type"], /text\/markdown/);
  assert.equal(res.body, markdown);
});

test("entry pdf service can render from targeted bundle without full state read", async () => {
  const { createEntryPdfService } = require("../report/entry-pdf-service.js");
  let fullReadCalled = false;
  let bundleReadCalled = false;
  const service = createEntryPdfService({
    readState: async () => {
      fullReadCalled = true;
      return { entries: [], sources: [] };
    },
    readEntryPdfBundle: async () => {
      bundleReadCalled = true;
      return { entry: null, state: { entries: [], sources: [] } };
    }
  });

  const result = await service.renderEntryPdf("missing");

  assert.equal(result.ok, false);
  assert.equal(result.status, 404);
  assert.equal(bundleReadCalled, true);
  assert.equal(fullReadCalled, false);
});
