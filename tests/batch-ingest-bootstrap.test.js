const assert = require("node:assert/strict");
const test = require("node:test");

const { buildBatchIngestQueueForServer } = require("../server/batch-ingest-bootstrap.js");

test("server batch ingest bootstrap wires runtime retry limits", async () => {
  const queries = [];
  let claimed = false;
  const postgresWikiStore = {
    isEnabled: () => true,
    query: async (sql, params) => {
      queries.push({ sql, params });
      return { rows: [] };
    },
    withClient: async (callback) => callback({
      query: async (sql) => {
        if (/RETURNING \*/.test(sql) && !claimed) {
          claimed = true;
          return {
            rows: [{
              id: "item1",
              batch_id: "batch1",
              company_name: "重试配置公司",
              status: "running",
              uploader: "tester",
              channel: "网页上传",
              payload: { companyName: "重试配置公司" },
              result: {},
              progress: {},
              progress_events: [],
              error: "",
              attempts: 1
            }]
          };
        }
        return { rows: [] };
      }
    }),
    readEntryById: async () => null,
    recordEntryVersion: async () => null
  };
  const queue = buildBatchIngestQueueForServer({
    postgresWikiStore,
    wikiRepositoryV2: null,
    vectorStore: null,
    ingestService: {
      ingestMaterials: async () => {
        throw new Error("502 Bad Gateway");
      }
    },
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-07-07T00:00:00.000Z",
    getRuntimeEnvValue: (key) => {
      if (key === "BATCH_INGEST_MAX_ATTEMPTS") return "1";
      if (key === "BATCH_INGEST_ITEM_TIMEOUT_MS") return "1000";
      return "";
    }
  });

  await queue.start();
  for (let index = 0; index < 20; index += 1) {
    if (queries.some((item) => /status = 'discarded'/.test(item.sql))) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await queue.stop();

  assert.ok(queries.some((item) => /status = 'discarded'/.test(item.sql)));
  assert.equal(queries.some((item) => /status = 'pending'/.test(item.sql) && /远端服务临时异常/.test(String(item.params?.[1] || ""))), false);
});
