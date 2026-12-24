const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");
test("Feishu URL material can resolve company through repository search without full state", async () => {
  let searchCalled = false;
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: () => ({ ok: true, accepted: true, jobId: "job_1", status: "running" }),
    appendAuditEvent: async () => {},
    readState: async () => {
      throw new Error("readState should not be called");
    },
    wikiRepositoryV2: {
      entries: {
        searchText: async () => {
          searchCalled = true;
          return [{
            id: "entry_xsky",
            title: "星辰天合",
            type: "公司",
            status: "已发布",
            companyAliases: "XSKY\n北京星辰天合科技股份有限公司"
          }];
        }
      }
    },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: "XSKY 融资新闻",
        text: "北京星辰天合科技股份有限公司 XSKY 是企业级 AI 存储公司，近期完成融资。",
        rawMarkdown: "北京星辰天合科技股份有限公司 XSKY 是企业级 AI 存储公司，近期完成融资。"
      })
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url) => {
      if (String(url).includes("/auth/v3/tenant_access_token")) {
        return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      }
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_url_repo_match",
      message_id: "om_url_repo_match",
      message_type: "text",
      content: JSON.stringify({ text: "https://example.com/xsky-news" })
    }
  });

  assert.equal(result.pendingCompany, true);
  assert.equal(searchCalled, true);
});

test("Feishu URL-only material rejects ingest when page body cannot be fetched", async () => {
  const jobs = [];
  const audits = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async (payload) => ({ ok: true, payload }) },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    readState: async () => ({
      entries: [{ id: "entry_xsky", title: "星辰天合", type: "公司", status: "已发布", companyAliases: "XSKY" }]
    }),
    crawlerService: {
      fetchPublicPage: async () => ({ url: "https://example.com/private", title: "private", text: "" })
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00"
  });

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_url_empty",
      message_id: "om_url_empty",
      message_type: "text",
      content: JSON.stringify({ text: "https://example.com/private" })
    }
  });

  assert.equal(result.ignored, true);
  assert.match(result.reason, /没有抓取到可用正文/);
  assert.equal(jobs.length, 0);
  assert.equal(audits[0].type, "connector.feishu.ignored");
});
