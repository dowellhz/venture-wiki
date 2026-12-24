const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");

test("Feishu /rep command searches industry reports, sends PDF and switches QA context", async () => {
  const requests = [];
  const jobs = [];
  const qaPayloads = [];
  const audits = [];
  const state = {
    entries: [{
      id: "entry_report_ai_storage",
      title: "AI 存储行业研究",
      type: "行业",
      status: "已发布",
      renderMode: "markdown",
      summary: "覆盖 AI 数据基础设施、训练存储和推理场景。",
      companyIntro: "# 摘要\n\nAI 存储行业研究正文。"
    }, {
      id: "entry_report_robot",
      title: "人形机器人行业研究",
      type: "行业",
      status: "已发布",
      summary: "覆盖执行器和机器人本体。",
      companyIntro: "# 摘要\n\n机器人行业研究正文。"
    }]
  };
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    readState: async () => state,
    qaService: {
      answerQuestion: async (payload) => {
        qaPayloads.push(payload);
        return { ok: true, answer: "AI 存储趋势回答", citations: [] };
      }
    },
    entryPdfService: {
      renderEntryPdf: async (entryId) => ({
        ok: true,
        filename: `${entryId}.pdf`,
        buffer: Buffer.from("pdf-bytes")
      })
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) {
        return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      }
      if (String(url).includes("/im/v1/files")) {
        return { ok: true, json: async () => ({ code: 0, data: { file_key: "file_report_pdf" } }) };
      }
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const search = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_rep" } },
    message: {
      chat_id: "oc_rep",
      message_id: "om_rep_search",
      message_type: "text",
      content: JSON.stringify({ text: "/rep AI 存储" })
    }
  });

  assert.equal(search.ok, true);
  assert.equal(search.report, true);
  assert.equal(search.found, true);
  assert.match(requests.at(-1).options.body, /R1\. AI 存储行业研究/);

  const selected = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_rep" } },
    message: {
      chat_id: "oc_rep",
      message_id: "om_rep_select",
      message_type: "text",
      content: JSON.stringify({ text: "/rep 1" })
    }
  });

  assert.equal(selected.ok, true);
  assert.equal(selected.entryId, "entry_report_ai_storage");
  assert.equal(selected.pdfSent, true);
  assert(requests.some((request) => String(request.url).includes("/im/v1/files")));
  assert(audits.some((audit) => audit.type === "connector.feishu.report_select"));

  const question = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_rep" } },
    message: {
      chat_id: "oc_rep",
      message_id: "om_rep_question",
      message_type: "text",
      content: JSON.stringify({ text: "趋势是什么？" })
    }
  });
  assert.equal(question.ok, true);
  await Promise.all(jobs);
  assert.equal(qaPayloads.at(-1).entryId, "entry_report_ai_storage");
});

test("Feishu /report create asks report type then generates report after confirmation", async () => {
  const requests = [];
  const jobs = [];
  const jobMetas = [];
  const qaPayloads = [];
  const ingestPayloads = [];
  const state = { entries: [] };
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: {
      ingestMaterials: async (payload) => {
        ingestPayloads.push(payload);
        state.entries.push({
          id: "entry_report_lwam",
          title: payload.entryName,
          type: "行业",
          status: "已发布",
          renderMode: "markdown",
          summary: "LWAM 技术研究摘要。",
          companyIntro: "# 摘要\n\nLWAM 技术研究正文。"
        });
        return { ok: true, entryId: "entry_report_lwam" };
      }
    },
    startBackgroundJob: (jobId, task, metadata) => {
      const promise = task({});
      jobs.push(promise);
      jobMetas.push({ jobId, metadata });
      return { ok: true, jobId };
    },
    appendAuditEvent: async () => {},
    readState: async () => state,
    qaService: {
      answerQuestion: async (payload) => {
        qaPayloads.push(payload);
        return { ok: true, answer: "技术路线回答", citations: [] };
      }
    },
    entryPdfService: {
      renderEntryPdf: async (entryId) => ({
        ok: true,
        filename: `${entryId}.pdf`,
        buffer: Buffer.from("pdf-bytes")
      })
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) {
        return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      }
      if (String(url).includes("/im/v1/files")) {
        return { ok: true, json: async () => ({ code: 0, data: { file_key: "file_report_pdf" } }) };
      }
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const create = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_report_create" } },
    message: {
      chat_id: "oc_report_create",
      message_id: "om_report_create_1",
      message_type: "text",
      content: JSON.stringify({ text: "/report create LWAM" })
    }
  });
  assert.equal(create.ok, true);
  assert.equal(create.stage, "select_type");
  assert.match(requests.at(-1).options.body, /请选择报告类型/);

  const selectedType = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_report_create" } },
    message: {
      chat_id: "oc_report_create",
      message_id: "om_report_create_2",
      message_type: "text",
      content: JSON.stringify({ text: "技术研究" })
    }
  });
  assert.equal(selectedType.ok, true);
  assert.equal(selectedType.stage, "confirm");
  assert.equal(selectedType.researchTemplate, "technical");
  assert.match(requests.at(-1).options.body, /回复「确认」开始生成/);

  const confirmed = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_report_create" } },
    message: {
      chat_id: "oc_report_create",
      message_id: "om_report_create_3",
      message_type: "text",
      content: JSON.stringify({ text: "确认" })
    }
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.accepted, true);
  assert.equal(jobMetas[0].metadata.type, "ingest-materials");
  assert.equal(jobMetas[0].metadata.payload.entryName, "LWAM");
  assert.equal(jobMetas[0].metadata.payload.companyName, "");
  assert.equal(jobMetas[0].metadata.payload.researchTemplate, "technical");
  await Promise.all(jobs);
  assert.equal(ingestPayloads[0].entryType, "行业");
  assert.equal(ingestPayloads[0].entryName, "LWAM");
  assert.equal(ingestPayloads[0].companyName, "");
  assert.equal(ingestPayloads[0].researchTemplate, "technical");
  assert(requests.some((request) => String(request.url).includes("/im/v1/files")));

  const question = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_report_create" } },
    message: {
      chat_id: "oc_report_create",
      message_id: "om_report_create_4",
      message_type: "text",
      content: JSON.stringify({ text: "技术路线是什么？" })
    }
  });
  assert.equal(question.ok, true);
  await Promise.all(jobs);
  assert.equal(qaPayloads.at(-1).entryId, "entry_report_lwam");
});
