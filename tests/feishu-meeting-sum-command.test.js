"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MEETING_RESEARCH_COMMAND_MAX_CHARS,
  formatFeishuHelpText,
  isSlashCommand,
  parseSumSlashCommand
} = require("../connectors/feishu/commands.js");
const {
  createFeishuMeetingSumFlowService
} = require("../connectors/feishu/meeting-sum-flow-service.js");
const {
  createFeishuSlashCommandFlowService
} = require("../connectors/feishu/slash-command-flow-service.js");

test("feishu meeting sum command mirrors prep command parsing", () => {
  const instructions = "整理示例科技公司概要，重点核实核心技术和融资";
  assert.deepEqual(parseSumSlashCommand(`/sum ${instructions}`), {
    action: "summarize",
    instructions
  });
  assert.deepEqual(parseSumSlashCommand("/sum"), { action: "help", instructions: "" });
  assert.equal(parseSumSlashCommand(`/summary ${instructions}`), null);
  assert.match(formatFeishuHelpText(), /\/sum 一句话/);
});

test("feishu meeting sum accepts long multiline instructions and reports an explicit upper bound", () => {
  const instructions = [
    "整理完整公司概要",
    ...Array.from({ length: 80 }, (_, index) => `第 ${index + 1} 条会议背景与核实要求。`)
  ].join("\n");

  assert.equal(instructions.length > 1000, true);
  assert.equal(isSlashCommand(`/sum ${instructions}`), true);
  assert.deepEqual(parseSumSlashCommand(`/sum ${instructions}`), {
    action: "summarize",
    instructions
  });
  assert.deepEqual(
    parseSumSlashCommand(`/sum ${"核".repeat(MEETING_RESEARCH_COMMAND_MAX_CHARS + 1)}`),
    {
      action: "invalid",
      reason: "too_long",
      maxChars: MEETING_RESEARCH_COMMAND_MAX_CHARS,
      instructions: ""
    }
  );
});

test("global Feishu slash routing delegates sum commands", async () => {
  let received = null;
  const service = createFeishuSlashCommandFlowService({
    audit: { record: async () => {} },
    handleCompanyIntroQuery: async () => null,
    handleMeetingSumSlashCommand: async (input) => {
      received = input;
      return { ok: true, meetingSum: true };
    },
    handlePrepSlashCommand: async () => null,
    handleRefSlashCommand: async () => null,
    handleReportSlashCommand: async () => null,
    handleResearchSlashCommand: async () => null,
    handleSourceCommand: async () => null,
    sendFeishuTextMessage: async () => ({ ok: true })
  });

  const result = await service.handleGlobalSlashCommand({
    event: { text: "/sum 核实融资金额", messageId: "sum-route" },
    config: {},
    transport: "long_connection"
  });

  assert.equal(result.meetingSum, true);
  assert.equal(received.command.instructions, "核实融资金额");
  assert.equal(received.transport, "long_connection");
});

test("feishu meeting sum does not repeat long instructions before asking for the PDF", async () => {
  const replies = [];
  const pending = createPendingState();
  const instructions = `整理完整公司概要\n${"核实团队、技术、商业模式和融资历史。".repeat(30)}`;
  const service = createFeishuMeetingSumFlowService({
    audit: { record: async () => {} },
    meetingSumRuntime: { generate: async () => ({ ok: true }) },
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    ...pending.deps
  });

  const result = await service.handleMeetingSumSlashCommand({
    event: { messageId: "sum-long", senderName: "Alice" },
    config: {},
    transport: "long_connection",
    command: { action: "summarize", instructions }
  });

  assert.equal(result.awaitingPdf, true);
  assert.match(replies[0], /^已收到长文本公司概要要求（共 \d+ 字）/);
  assert.match(replies[0], /下一步：请在下一条消息发送一份 PDF/);
  assert.doesNotMatch(replies[0], /核实团队、技术、商业模式和融资历史/);
  assert.equal(pending.get()?.instructions, instructions);
});

test("feishu meeting sum waits for a PDF then runs a recoverable background job", async () => {
  const replies = [];
  const files = [];
  const audits = [];
  const generated = [];
  const pending = createPendingState();
  let background = null;
  let metadata = null;
  const service = createFeishuMeetingSumFlowService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    downloadFeishuFile: async ({ file }) => ({
      ...file,
      mime: "application/pdf",
      dataBase64: Buffer.from("%PDF-meeting").toString("base64")
    }),
    meetingSumRuntime: {
      generate: async (request) => {
        generated.push(request);
        return {
          ok: true,
          report: {
            id: "meeting-sum-example",
            companyName: "示例科技",
            status: "published",
            version: 1,
            sections: { snapshot: [{ text: "已核实的公司定位" }] }
          }
        };
      },
      renderPdf: async () => ({
        ok: true,
        filename: "示例科技-公司研究-v1.pdf",
        buffer: Buffer.from("%PDF-report")
      })
    },
    sendFeishuFileMessage: async (payload) => {
      files.push(payload);
      return { ok: true, fileKey: "result-file", messageId: "result-message" };
    },
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    ...pending.deps,
    startBackgroundJob: (jobId, run, jobMetadata) => {
      background = run;
      metadata = jobMetadata;
      return { jobId, duplicate: false };
    }
  });

  const prompted = await service.handleMeetingSumSlashCommand({
    event: { messageId: "sum-command", senderName: "Alice" },
    config: {},
    transport: "long_connection",
    command: { action: "summarize", instructions: "重点核实核心技术和融资金额" }
  });
  assert.equal(prompted.awaitingPdf, true);
  assert.match(replies[0], /下一条消息发送一份 PDF/);

  const unsupported = await service.handlePendingMeetingSumReply({
    event: {
      messageId: "sum-docx",
      senderName: "Alice",
      files: [{ filename: "meeting.docx", fileKey: "docx-1" }]
    },
    config: {},
    transport: "long_connection"
  });
  assert.equal(unsupported.unsupportedAttachment, true);
  assert.equal(pending.get()?.instructions, "重点核实核心技术和融资金额");

  const accepted = await service.handlePendingMeetingSumReply({
    event: {
      messageId: "sum-pdf",
      senderName: "Alice",
      chatId: "chat-1",
      files: [{ filename: "meeting.pdf", fileKey: "pdf-1", mime: "application/pdf" }]
    },
    config: {},
    transport: "long_connection"
  });
  assert.equal(accepted.accepted, true);
  assert.equal(metadata.type, "meeting-sum");
  assert.equal(metadata.payload.meetingDocument.messageId, "sum-pdf");
  assert.equal(pending.get(), null);

  const checkpoints = [];
  const result = await background({
    checkpointData: {},
    checkpoint: async (patch) => checkpoints.push(patch),
    reportProgress: () => {}
  });
  assert.equal(result.ok, true);
  assert.equal(generated[0].requestId, "job_feishu_meeting_sum_sum-command");
  assert.deepEqual(generated[0].focusTopics, ["重点核实核心技术和融资金额"]);
  assert.equal(files[0].filename, "示例科技-公司研究-v1.pdf");
  assert.match(replies.at(-1), /公司概要已完成/);
  assert.ok(checkpoints.some((patch) => patch.meetingSum?.reportId === "meeting-sum-example"));
  assert.ok(checkpoints.some((patch) => patch.meetingSum?.pdfSent === true));
  assert.deepEqual(audits.map((item) => item.type), [
    "connector.feishu.meeting_sum.document_awaiting",
    "connector.feishu.meeting_sum.accepted",
    "connector.feishu.meeting_sum.done"
  ]);
});

test("feishu meeting sum rejects oversized instructions without entering PDF or material intake", async () => {
  const replies = [];
  const audits = [];
  const service = createFeishuMeetingSumFlowService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    }
  });

  const result = await service.handleMeetingSumSlashCommand({
    event: { messageId: "sum-too-long", senderName: "Alice" },
    config: {},
    transport: "long_connection",
    command: {
      action: "invalid",
      reason: "too_long",
      maxChars: MEETING_RESEARCH_COMMAND_MAX_CHARS,
      instructions: ""
    }
  });

  assert.equal(result.invalid, true);
  assert.match(replies[0], /不会作为资料入库/);
  assert.equal(audits[0].type, "connector.feishu.meeting_sum.invalid");
});

function createPendingState() {
  let value = null;
  return {
    get: () => value,
    deps: {
      setPendingMeetingSum: (event, pending) => {
        value = { ...pending, messageId: event.messageId };
      },
      getPendingMeetingSum: () => value,
      clearPendingMeetingSum: () => {
        value = null;
      }
    }
  };
}
