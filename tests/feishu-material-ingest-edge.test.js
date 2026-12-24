const test = require("node:test");
const assert = require("node:assert/strict");

const { createFeishuMaterialIngestService } = require("../connectors/feishu/material-ingest-service.js");

test("material ingest service returns clear error when URL fetch has no usable body", async () => {
  const service = createMaterialIngestService({
    crawlerService: { fetchPublicPage: async () => ({ text: "", rawMarkdown: "" }) }
  });

  const result = await service.buildIngestPayloadFromEvent({
    messageId: "m1",
    text: "https://example.com/empty",
    files: []
  }, {});

  assert.equal(result.ok, false);
  assert.equal(result.needsCompanySelection, false);
  assert.match(result.error, /没有抓取到可用正文/);
});

test("material ingest service uses cached files without downloading again", async () => {
  let fetchCalled = false;
  const service = createMaterialIngestService({
    fetchImpl: async () => {
      fetchCalled = true;
      return {};
    }
  });

  const result = await service.buildIngestPayloadFromEvent({
    messageId: "m1",
    text: "公司：Acme",
    files: [{ fileKey: "file1", filename: "ignored.pdf" }],
    cachedFiles: [{ fileKey: "file1", filename: "cached.pdf", dataBase64: "abc", mime: "application/pdf", size: 3 }]
  }, { canDownloadFiles: true });

  assert.equal(result.ok, true);
  assert.equal(result.files[0].filename, "cached.pdf");
  assert.equal(result.payload.materials[0].title, "cached.pdf");
  assert.equal(fetchCalled, false);
});

test("material ingest service can suggest company from repository search", async () => {
  const service = createMaterialIngestService({
    wikiRepositoryV2: {
      entries: {
        searchText: async () => [{ id: "e1", type: "公司", status: "已发布", title: "Acme" }]
      }
    }
  });

  const result = await service.buildIngestPayloadFromEvent({
    messageId: "m1",
    text: "Acme announced a new product update with enough detail to search locally.",
    files: [],
    senderName: "Alice"
  }, {});

  assert.equal(result.ok, false);
  assert.equal(result.needsCompanyConfirmation, true);
  assert.equal(result.suggestedCompanyName, "Acme");
});

test("material ingest service fails clearly when only attachment cannot be downloaded", async () => {
  const audits = [];
  const service = createMaterialIngestService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) }
  });

  const result = await service.buildIngestPayloadFromEvent({
    messageId: "m1",
    text: "公司：Acme",
    files: [{ fileKey: "file1", filename: "memo.pdf" }]
  }, { canDownloadFiles: false });

  assert.equal(result.ok, false);
  assert.match(result.error, /飞书文件未能下载/);
  assert.equal(audits[0].type, "connector.feishu.file_download.failed");
});

function createMaterialIngestService(overrides = {}) {
  return createFeishuMaterialIngestService({
    audit: { record: async () => {} },
    crawlerService: null,
    fetchImpl: async () => ({}),
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    notifyIngestCompletion: async () => ({ ok: true }),
    readConnectorState: async () => ({ entries: [], drafts: [] }),
    startBackgroundJob: () => ({ jobId: "job_1" }),
    getConfig: () => ({}),
    ...overrides
  });
}
