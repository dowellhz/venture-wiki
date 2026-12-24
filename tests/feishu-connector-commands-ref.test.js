const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");

test("Feishu /ref command returns source detail for active company", async () => {
  const requests = [];
  const deletedSources = [];
  const state = {
    entries: [{
      id: "entry_1",
      title: "星辰天合",
      type: "公司",
      status: "已发布",
      summary: "摘要",
      companyIntro: "星辰天合是一家企业级 AI 存储公司。",
      sourceIds: ["src_file", "src_url"]
    }],
    sources: [{
      id: "src_file",
      title: "XSKY 融资备忘录.docx",
      type: "员工上传资料",
      path: "feishu-file:file_key_x",
      uploadedFile: {
        filename: "XSKY 融资备忘录.docx",
        summary: "星辰天合完成 B 轮融资，投资方包括红杉中国。"
      },
      summary: "星辰天合融资资料。"
    }, {
      id: "src_url",
      title: "星辰天合递表港交所",
      path: "https://example.com/xsky",
      publicPages: [{
        title: "星辰天合递表港交所",
        url: "https://example.com/xsky",
        searchSummary: "星辰天合向港交所递交上市申请。"
      }]
    }]
  };
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    entryWorkflowService: {
      removeEntrySourceRef: async (payload) => {
        deletedSources.push(payload);
        return { ok: true };
      }
    },
    startBackgroundJob: () => ({ ok: true, jobId: "job_1" }),
    appendAuditEvent: async () => {},
    readState: async () => state,
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) {
        return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      }
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_ref",
      message_id: "om_ref_context",
      message_type: "text",
      content: JSON.stringify({ text: "/com 星辰天合" })
    }
  });
  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_ref",
      message_id: "om_ref",
      message_type: "text",
      content: JSON.stringify({ text: "/ref S1" })
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.ref, true);
  const body = requests.at(-1).options.body;
  assert.match(body, /\/ref S1/);
  assert.match(body, /文件名：XSKY 融资备忘录\.docx/);
  assert.match(body, /投资方包括红杉中国/);

  const sourceList = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_ref",
      message_id: "om_source_list",
      message_type: "text",
      content: JSON.stringify({ text: "/source" })
    }
  });
  assert.equal(sourceList.sourceCommand, true);
  assert.equal(sourceList.slash, true);
  assert.equal(sourceList.action, "list");
  assert.match(requests.at(-1).options.body, /S1/);
  assert.match(requests.at(-1).options.body, /XSKY 融资备忘录\.docx/);

  const sourceDelete = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_ref",
      message_id: "om_source_delete",
      message_type: "text",
      content: JSON.stringify({ text: "/source delete S2" })
    }
  });
  assert.equal(sourceDelete.sourceCommand, true);
  assert.equal(sourceDelete.slash, true);
  assert.equal(sourceDelete.action, "delete");
  assert.equal(sourceDelete.deleted, true);
  assert.equal(deletedSources.at(-1).sourceId, "src_url");
});
