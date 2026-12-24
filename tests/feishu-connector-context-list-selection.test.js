const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");

test("Feishu resolves numeric reply from latest financing list", async () => {
  const requests = [];
  const jobs = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [{
        id: "entry_mifeng",
        title: "觅蜂科技",
        type: "公司",
        status: "已发布",
        summary: "觅蜂科技是一家 AI 公司。",
        companyIntro: "觅蜂科技是一家 AI 公司，近期完成融资。"
      }]
    }),
    qaService: {
      answerQuestion: async () => ({
        ok: true,
        engine: "financing-radar",
        answer: "1. 觅蜂科技｜A轮｜数千万元\n简介：AI 公司 [C1]",
        citations: [{ id: "C1", title: "觅蜂科技" }],
        contexts: [{
          entryTitle: "觅蜂科技",
          sourceTitle: "融资雷达候选",
          sourceType: "radar",
          text: "觅蜂科技\nA轮\n数千万元\nAI 公司"
        }]
      })
    },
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

  const listResult = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_radar",
      message_id: "om_radar_1",
      message_type: "text",
      content: JSON.stringify({ text: "最近融资的公司有哪些？" })
    }
  });
  assert.equal(listResult.ok, true);
  await Promise.all(jobs);

  const detailResult = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_radar",
      message_id: "om_radar_pick_1",
      message_type: "text",
      content: JSON.stringify({ text: "1" })
    }
  });

  assert.equal(detailResult.ok, true);
  assert.equal(detailResult.query, true);
  assert.equal(detailResult.companyName, "觅蜂科技");
  assert.match(requests.at(-1).options.body, /觅蜂科技是一家 AI 公司/);
});

test("Feishu resolves numeric reply from radar list even when active company exists", async () => {
  const requests = [];
  const jobs = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [{
        id: "entry_shihang",
        title: "世航智能",
        type: "公司",
        status: "已发布",
        summary: "世航智能是一家海洋机器人公司。",
        companyIntro: "世航智能是一家海洋机器人公司。"
      }]
    }),
    qaService: {
      answerQuestion: async () => ({
        ok: true,
        engine: "financing-radar",
        answer: [
          "1. 穹彻智能｜战略融资｜数亿元",
          "2. 演语科技｜B+轮｜3亿美元",
          "3. 太一量生｜Pre-A轮｜3亿元",
          "4. 觅蜂科技｜天使+轮｜数亿元",
          "5. 觅蜂科技｜天使+轮｜数亿元",
          "6. DeepSeek｜首轮外部融资｜500亿元"
        ].join("\n"),
        citations: [{ id: "C6", title: "DeepSeek" }],
        contexts: [
          "穹彻智能",
          "演语科技",
          "太一量生",
          "觅蜂科技",
          "觅蜂科技",
          "DeepSeek"
        ].map((name) => ({
          entryTitle: name,
          sourceTitle: "融资雷达候选",
          sourceType: "radar",
          text: `${name}\n融资雷达候选`
        }))
      })
    },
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
      chat_id: "oc_radar_active",
      message_id: "om_radar_active_company",
      message_type: "text",
      content: JSON.stringify({ text: "世航智能" })
    }
  });

  const listResult = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_radar_active",
      message_id: "om_radar_active_list",
      message_type: "text",
      content: JSON.stringify({ text: "最新公司融资" })
    }
  });
  assert.equal(listResult.ok, true);
  await Promise.all(jobs);

  const detailResult = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_radar_active",
      message_id: "om_radar_active_pick_6",
      message_type: "text",
      content: JSON.stringify({ text: "6" })
    }
  });

  assert.equal(detailResult.ok, true);
  assert.equal(detailResult.selection, true);
  assert.equal(detailResult.companyName, "DeepSeek");
  assert.match(requests.at(-1).options.body, /DeepSeek/);
  assert.doesNotMatch(requests.at(-1).options.body, /世航智能是一家海洋机器人公司/);
});

test("Feishu keeps selection lists private per sender while sharing active company in a chat", async () => {
  const requests = [];
  const jobs = [];
  const qaCalls = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [{
        id: "entry_shihang",
        title: "世航智能",
        type: "公司",
        status: "已发布",
        summary: "世航智能是一家海洋机器人公司。",
        companyIntro: "世航智能是一家海洋机器人公司。"
      }]
    }),
    qaService: {
      answerQuestion: async (payload) => {
        qaCalls.push(payload);
        if (!payload.entryId) {
          return {
            ok: true,
            engine: "financing-radar",
            answer: "1. DeepSeek｜首轮外部融资｜500亿元",
            citations: [{ id: "C1", title: "DeepSeek" }],
            contexts: [{
              entryTitle: "DeepSeek",
              sourceTitle: "融资雷达候选",
              sourceType: "radar",
              text: "DeepSeek\n首轮外部融资\n500亿元"
            }]
          };
        }
        return { ok: true, answer: "世航智能 CEO 暂未披露。", citations: [] };
      }
    },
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
    sender: { sender_id: { open_id: "ou_a" } },
    message: {
      chat_id: "oc_shared",
      message_id: "om_shared_company",
      message_type: "text",
      content: JSON.stringify({ text: "世航智能" })
    }
  });

  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_a" } },
    message: {
      chat_id: "oc_shared",
      message_id: "om_shared_list",
      message_type: "text",
      content: JSON.stringify({ text: "最新融资公司" })
    }
  });
  await Promise.all(jobs);

  const miss = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_b" } },
    message: {
      chat_id: "oc_shared",
      message_id: "om_shared_pick_b",
      message_type: "text",
      content: JSON.stringify({ text: "1" })
    }
  });
  assert.equal(miss.selection, true);
  assert.equal(miss.missed, true);

  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_b" } },
    message: {
      chat_id: "oc_shared",
      message_id: "om_shared_question_b",
      message_type: "text",
      content: JSON.stringify({ text: "CEO是谁？" })
    }
  });
  await Promise.all(jobs);
  assert(qaCalls.some((call) => call.entryId === "entry_shihang" && call.question === "CEO是谁？"));
});
