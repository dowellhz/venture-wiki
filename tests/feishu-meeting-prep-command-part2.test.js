/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
"use strict";

const test = require("node:test");

const assert = require("node:assert/strict");

const {
  MEETING_RESEARCH_COMMAND_MAX_CHARS,
  formatFeishuHelpText,
  isSlashCommand,
  parsePrepSlashCommand
} = require("../connectors/feishu/commands.js");

const {
  createFeishuMeetingPrepFlowService,
  formatMeetingPrepReply
} = require("../connectors/feishu/meeting-prep-flow-service.js");

const { createFeishuSlashCommandFlowService } = require("../connectors/feishu/slash-command-flow-service.js");

function createPendingMeetingPrepState() {
  let value = null;
  return {
    deps: {
      clearPendingMeetingPrep: () => { value = null; },
      getPendingMeetingPrep: () => value,
      setPendingMeetingPrep: (event, pending) => {
        value = { ...pending, messageId: event.messageId, createdAt: Date.now() };
      },
      updatePendingMeetingPrep: (_event, patch) => {
        value = value ? { ...value, ...patch } : null;
      }
    },
    read: () => value
  };
}

test("feishu meeting prep command uses the single prep command", () => {
  const prompt = "我要见一个公司叫 RedX，创始人是刘童璇，他们会基于 xLLM 做商业研究";
  assert.deepEqual(parsePrepSlashCommand(`/prep ${prompt}`), { action: "research", prompt });
  assert.deepEqual(parsePrepSlashCommand("/prep"), { action: "help", prompt: "" });
  assert.equal(parsePrepSlashCommand(`/research ${prompt}`), null);
  assert.equal(parsePrepSlashCommand(`/res ${prompt}`), null);
  assert.match(formatFeishuHelpText(), /\/prep/);
  assert.match(formatFeishuHelpText(), /示例科技.*虚构|虚构.*示例科技/s);
  assert.doesNotMatch(formatFeishuHelpText(), /XSKY|星辰天合|RedX|刘童璇/);
  assert.doesNotMatch(formatFeishuHelpText(), /\/(?:res|research)\b/);
});

test("global Feishu slash routing delegates research commands with parsed context", async () => {
  let received = null;
  const prompt = `研究 RedX\n${"补充公司信息。".repeat(180)}`;
  const service = createFeishuSlashCommandFlowService({
    audit: { record: async () => {} },
    handleCompanyIntroQuery: async () => null,
    handleRefSlashCommand: async () => null,
    handleReportSlashCommand: async () => null,
    handleResearchSlashCommand: async (input) => {
      received = input;
      return { ok: true, research: true };
    },
    handleSourceCommand: async () => null,
    sendFeishuTextMessage: async () => ({ ok: true })
  });
  const result = await service.handleGlobalSlashCommand({
    event: { text: `/prep ${prompt}`, messageId: "m-route" },
    config: { connectionId: "conn-1" },
    transport: "long_connection"
  });
  assert.equal(result.research, true);
  assert.equal(received.command.prompt, prompt);
  assert.equal(received.transport, "long_connection");
});

test("feishu meeting prep flow reports parse or generation failures", async () => {
  const replies = [];
  let background = null;
  const pending = createPendingMeetingPrepState();
  const service = createFeishuMeetingPrepFlowService({
    audit: { record: async () => {} },
    researchRequestParser: { parse: async () => ({ ok: false, error: "没有识别到公司" }) },
    meetingPrepService: { generate: async () => ({ ok: true }) },
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    ...pending.deps,
    startBackgroundJob: (jobId, run) => {
      background = run;
      return { jobId };
    }
  });
  await service.handleResearchSlashCommand({
    event: { messageId: "m2" },
    config: {},
    transport: "webhook",
    command: { action: "research", prompt: "帮我研究一下" }
  });
  await service.handlePendingMeetingPrepReply({
    event: { messageId: "m2-reply", text: "不需要", files: [] },
    config: {},
    transport: "webhook"
  });
  await background({});
  assert.match(replies[2], /会前研究失败：没有识别到公司/);
});

test("feishu meeting prep reads the next PowerPoint attachment as unverified research material", async () => {
  const replies = [];
  const generated = [];
  const pending = createPendingMeetingPrepState();
  let background = null;
  const service = createFeishuMeetingPrepFlowService({
    audit: { record: async () => {} },
    documentExtractionService: {
      extractFile: async (file) => ({
        ok: true,
        markdown: `# ${file.filename}\n\nARR 为 5000 万元，客户包括 Acme。`,
        engine: "docling",
        stagedPath: "/data/uploads/deck.pptx"
      })
    },
    downloadFeishuFile: async ({ file }) => ({
      ...file,
      dataBase64: Buffer.from("pptx").toString("base64"),
      size: 4
    }),
    meetingPrepPdfService: {
      renderBriefPdf: async () => ({ ok: true, filename: "RedX.pdf", buffer: Buffer.from("%PDF") })
    },
    meetingPrepService: {
      generate: async (request) => {
        generated.push(request);
        return {
          ok: true,
          version: 1,
          brief: { companyName: "RedX", version: 1, sections: { executiveSummary: "完成" } }
        };
      }
    },
    researchRequestParser: {
      parse: async () => ({ ok: true, request: { companyName: "RedX", purpose: "investment" } })
    },
    sendFeishuFileMessage: async () => ({ ok: true }),
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    startBackgroundJob: (jobId, run) => {
      background = run;
      return { jobId };
    },
    ...pending.deps
  });

  await service.handleResearchSlashCommand({
    event: { messageId: "m-ppt-command", senderName: "Alice" },
    config: {},
    transport: "long_connection",
    command: { action: "research", prompt: "研究 RedX" }
  });
  const awaiting = await service.handlePendingMeetingPrepReply({
    event: { messageId: "m-ppt-yes", senderName: "Alice", text: "需要", files: [] },
    config: {},
    transport: "long_connection"
  });
  assert.equal(awaiting.awaitingMaterial, true);
  const accepted = await service.handlePendingMeetingPrepReply({
    event: {
      messageId: "m-ppt-file",
      senderName: "Alice",
      text: "",
      files: [{
        fileKey: "file_deck",
        filename: "RedX 商业计划书.pptx",
        mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
      }]
    },
    config: {},
    transport: "long_connection"
  });
  assert.equal(accepted.accepted, true);
  assert.match(replies[2], /把其中陈述作为待核实线索/);

  await background({});
  assert.equal(generated[0].supplementalMaterials.length, 1);
  assert.equal(generated[0].supplementalMaterials[0].sourceType, "user_presentation");
  assert.match(generated[0].supplementalMaterials[0].text, /ARR 为 5000 万元/);
  assert.equal(generated[0].supplementalMaterials[0].engine, "docling");
});

test("feishu meeting prep treats a directly uploaded PDF as confirmation to use material", async () => {
  const replies = [];
  const generated = [];
  const progress = [];
  const pending = createPendingMeetingPrepState();
  let background = null;
  const service = createFeishuMeetingPrepFlowService({
    audit: { record: async () => {} },
    documentExtractionService: {
      extractFile: async () => ({
        ok: true,
        markdown: "# Copula BP\n\n预计收入 5000 万元。",
        engine: "pdf"
      })
    },
    downloadFeishuFile: async ({ file }) => ({
      ...file,
      dataBase64: Buffer.from("%PDF").toString("base64"),
      size: 4
    }),
    meetingPrepPdfService: {
      renderBriefPdf: async () => ({ ok: true, filename: "Copula.pdf", buffer: Buffer.from("%PDF") })
    },
    meetingPrepService: {
      generate: async (request) => {
        generated.push(request);
        return {
          ok: true,
          version: 1,
          brief: { companyName: "Copula", version: 1, sections: { executiveSummary: "完成" } }
        };
      }
    },
    researchRequestParser: { parse: async () => ({ ok: true, request: { companyName: "RedX" } }) },
    sendFeishuFileMessage: async () => ({ ok: true }),
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    startBackgroundJob: (jobId, run) => {
      background = run;
      return { jobId };
    },
    ...pending.deps
  });
  await service.handleResearchSlashCommand({
    event: { messageId: "m-wait" },
    config: {},
    transport: "webhook",
    command: { action: "research", prompt: "研究 RedX" }
  });
  const result = await service.handlePendingMeetingPrepReply({
    event: {
      messageId: "m-wait-pdf",
      text: "",
      files: [{
        filename: "Copula_BP（0715）-ver4-2ndstory.pdf",
        fileKey: "pdf",
        mime: "application/pdf"
      }]
    },
    config: {},
    transport: "webhook"
  });
  assert.equal(result.accepted, true);
  assert.equal(pending.read(), null);
  assert.match(replies.at(-1), /已收到 Copula_BP/);

  await background({ reportProgress: (event) => progress.push(event) });
  assert.equal(generated[0].supplementalMaterials.length, 1);
  assert.equal(generated[0].supplementalMaterials[0].sourceType, "user_document");
  assert.match(generated[0].supplementalMaterials[0].text, /预计收入 5000 万元/);
  assert.ok(progress.some((event) => (
    event.stage === "material-extraction"
    && event.status === "completed"
    && /提取 \d+ 个字符/.test(event.message)
  )));
});

test("feishu meeting prep keeps waiting for unsupported attachments", async () => {
  const replies = [];
  const pending = createPendingMeetingPrepState();
  const service = createFeishuMeetingPrepFlowService({
    audit: { record: async () => {} },
    meetingPrepService: { generate: async () => ({ ok: true }) },
    researchRequestParser: { parse: async () => ({ ok: true, request: { companyName: "RedX" } }) },
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    startBackgroundJob: () => assert.fail("unsupported attachment must not start research"),
    ...pending.deps
  });
  await service.handleResearchSlashCommand({
    event: { messageId: "m-unsupported-command" },
    config: {},
    transport: "webhook",
    command: { action: "research", prompt: "研究 RedX" }
  });
  const result = await service.handlePendingMeetingPrepReply({
    event: { messageId: "m-unsupported-file", files: [{ filename: "memo.docx", fileKey: "docx" }] },
    config: {},
    transport: "webhook"
  });
  assert.equal(result.unsupportedAttachment, true);
  assert.equal(pending.read().stage, "confirm_material");
  assert.match(replies.at(-1), /\.pdf、\.ppt 或 \.pptx/);
});
