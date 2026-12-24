const { assertTextFragment } = require("./helpers/text-assertions.js");
const { getRawFeishuConnections } = require("../shared/runtime-config.js");
const { testEnv } = require("./helpers/env.js");
const { restoreEnv } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  createFeishuConnector,
  normalizeFeishuEvent,

} = require("../connectors/feishu-connector.js");

test("normalizeFeishuEvent extracts text and links from post messages", () => {
  const event = normalizeFeishuEvent({
    header: { event_type: "im.message.receive_v1" },
    event: {
      sender: { sender_id: { open_id: "ou_x" } },
      message: {
        message_id: "om_1",
        message_type: "post",
        content: JSON.stringify({
          content: [[
            { tag: "text", text: "公司：星辰天合" },
            { tag: "a", text: "官网", href: "https://example.com" }
          ]]
        })
      }
    }
  });

  assert.equal(event.messageId, "om_1");
  assert.match(event.text, /公司：星辰天合/);
  assertTextFragment(event.text, "https://example.com");
});

test("Feishu webhook challenge and text ingest use background job", async () => {
  const previous = testEnv.FEISHU_VERIFICATION_TOKEN;
  testEnv.FEISHU_VERIFICATION_TOKEN = "token-a";
  const jobs = [];
  const audits = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections,
    ingestService: {
      ingestMaterials: async (payload) => ({ ok: true, payload })
    },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00"
  });

  const challenge = await connector.handleWebhook({ token: "token-a", challenge: "challenge-x" });
  assert.deepEqual(challenge, { challenge: "challenge-x" });

  const result = await connector.handleWebhook({
    header: { token: "token-a", event_type: "im.message.receive_v1" },
    event: {
      sender: { sender_id: { open_id: "ou_1" } },
      message: {
        message_id: "om_test",
        message_type: "text",
        content: JSON.stringify({ text: "公司：星辰天合\n请整理这段资料：https://example.com/news" })
      }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.accepted, true);
  assert.equal(result.companyName, "星辰天合");
  assert.equal(jobs.length, 1);
  assert.equal(audits[0].type, "connector.feishu.ingest");
  if (previous === undefined) delete testEnv.FEISHU_VERIFICATION_TOKEN;
  else testEnv.FEISHU_VERIFICATION_TOKEN = previous;
});

test("Feishu long connection event reuses ingest flow", async () => {
  const previousEnabled = testEnv.FEISHU_ENABLED;
  testEnv.FEISHU_ENABLED = "1";
  const jobs = [];
  const audits = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections,
    ingestService: {
      ingestMaterials: async (payload) => ({ ok: true, payload })
    },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00"
  });

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      message_id: "om_ws",
      message_type: "text",
      content: JSON.stringify({ text: "公司：星辰天合\n调通测试" })
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.accepted, true);
  assert.equal(result.companyName, "星辰天合");
  assert.equal(jobs.length, 1);
  assert.equal(audits[0].detail.transport, "long_connection");
  if (previousEnabled === undefined) delete testEnv.FEISHU_ENABLED;
  else testEnv.FEISHU_ENABLED = previousEnabled;
});

test("Feishu broadcast persists and reuses chat receive target after connector restart", async () => {
  const previous = {
    FEISHU_ENABLED: testEnv.FEISHU_ENABLED,
    FEISHU_APP_ID: testEnv.FEISHU_APP_ID,
    FEISHU_APP_SECRET: testEnv.FEISHU_APP_SECRET,
    WIKI_FEISHU_CONNECTIONS: testEnv.WIKI_FEISHU_CONNECTIONS
  };
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "feishu-target-"));
  testEnv.WIKI_FEISHU_CONNECTIONS = JSON.stringify([{
    id: "default",
    name: "示例用户的飞书",
    enabled: "1",
    appId: "app-id",
    appSecret: "app-secret",
    subscriptionMode: "long_connection"
  }]);
  const requests = [];
  const audits = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
    return { ok: true, json: async () => ({ code: 0 }) };
  };
  const common = {
    getRawFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: () => ({ ok: true, accepted: true, jobId: "job_1", status: "running" }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-06-26T08:00:00.000Z",
    cwd,
    fetchImpl
  };
  const firstConnector = createFeishuConnector(common);
  await firstConnector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1", user_id: "user_1" } },
    message: {
      chat_id: "oc_group_1",
      message_id: "om_remember_target",
      message_type: "text",
      content: JSON.stringify({ text: "飞书连接测试" })
    }
  }, { connectionIndex: 0 });

  const persisted = JSON.parse(fs.readFileSync(path.join(cwd, "data", "feishu-receive-targets.json"), "utf8"));
  assert.equal(persisted["0"].receiveId, "oc_group_1");
  assert.equal(persisted["0"].receiveIdType, "chat_id");
  assert.equal(persisted["0"].openId, "ou_1");

  const restartedConnector = createFeishuConnector(common);
  const sent = await restartedConnector.broadcastText({ text: "雷达更新：凌泰氪" });
  assert.equal(sent.ok, true);
  assert.match(requests.at(-1).url, /receive_id_type=chat_id/);
  assert.match(requests.at(-1).options.body, /雷达更新：凌泰氪/);
  assert.equal(audits.at(-1).type, "connector.feishu.broadcast");
  assert.deepEqual(audits.at(-1).detail.targets[0], {
    index: 0,
    name: "示例用户的飞书",
    receiveIdType: "chat_id",
    receiveId: "oc***_1",
    targetSource: "remembered",
    fileKey: ""
  });
  restoreEnv(previous);
});

test("Feishu broadcast honors configured chat_id receive type", async () => {
  const previous = {
    WIKI_FEISHU_CONNECTIONS: testEnv.WIKI_FEISHU_CONNECTIONS,
    FEISHU_TEST_RECEIVE_ID_TYPE: testEnv.FEISHU_TEST_RECEIVE_ID_TYPE
  };
  testEnv.WIKI_FEISHU_CONNECTIONS = JSON.stringify([{
    id: "default",
    name: "固定群",
    enabled: "1",
    appId: "app-id",
    appSecret: "app-secret",
    testReceiveId: "oc_configured",
    testReceiveIdType: "chat_id"
  }]);
  const requests = [];
  const audits = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: () => ({ ok: true, accepted: true, jobId: "job_1", status: "running" }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    cwd: fs.mkdtempSync(path.join(os.tmpdir(), "feishu-config-target-")),
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const sent = await connector.broadcastText({ text: "固定群测试" });
  assert.equal(sent.ok, true);
  assert.match(requests.at(-1).url, /receive_id_type=chat_id/);
  assert.equal(JSON.parse(requests.at(-1).options.body).receive_id, "oc_configured");
  assert.equal(audits.at(-1).detail.targets[0].targetSource, "configured");
  restoreEnv(previous);
});

test("Feishu long connection accepts plain connection test message", async () => {
  const previousEnabled = testEnv.FEISHU_ENABLED;
  testEnv.FEISHU_ENABLED = "1";
  const audits = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: () => ({ ok: true, jobId: "job_1" }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00"
  });

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      message_id: "om_test_ping",
      message_type: "text",
      content: JSON.stringify({ text: "调通测试" })
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.test, true);
  assert.equal(audits[0].type, "connector.feishu.test_received");
  assert.equal(audits[0].detail.transport, "long_connection");
  if (previousEnabled === undefined) delete testEnv.FEISHU_ENABLED;
  else testEnv.FEISHU_ENABLED = previousEnabled;
});

test("Feishu duplicate message ids are acknowledged once", async () => {
  const previousEnabled = testEnv.FEISHU_ENABLED;
  testEnv.FEISHU_ENABLED = "1";
  const audits = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: () => ({ ok: true, jobId: "job_1" }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00"
  });

  const payload = {
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      message_id: "om_duplicate",
      message_type: "text",
      content: JSON.stringify({ text: "调通测试" })
    }
  };
  const first = await connector.handleLongConnectionEvent(payload);
  const second = await connector.handleLongConnectionEvent(payload);
  assert.equal(first.test, true);
  assert.equal(second.duplicate, true);
  assert.equal(audits.length, 1);
  if (previousEnabled === undefined) delete testEnv.FEISHU_ENABLED;
  else testEnv.FEISHU_ENABLED = previousEnabled;
});
