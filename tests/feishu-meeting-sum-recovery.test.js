"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createFeishuMeetingSumExecutionService
} = require("../connectors/feishu/meeting-sum-execution-service.js");
const {
  buildMeetingSumJobPayload
} = require("../connectors/feishu/meeting-sum-job-command.js");

test("meeting sum recovery reuses the persisted report and completed deliveries", async () => {
  let downloaded = 0;
  let generated = 0;
  let rendered = 0;
  let sent = 0;
  let audited = 0;
  const report = {
    id: "meeting-sum-example",
    companyName: "示例科技",
    status: "published",
    version: 2,
    sections: { snapshot: [] }
  };
  const service = createFeishuMeetingSumExecutionService({
    audit: { record: async () => { audited += 1; } },
    downloadFeishuFile: async () => { downloaded += 1; },
    getConfig: () => ({ restored: true }),
    meetingSumRuntime: {
      generate: async () => { generated += 1; },
      read: async (id) => id === report.id ? report : null,
      readByRequestId: async () => null,
      renderPdf: async () => { rendered += 1; }
    },
    sendFeishuFileMessage: async () => { sent += 1; },
    sendFeishuTextMessage: async () => { sent += 1; },
    setPendingMeetingSum: () => {},
    startBackgroundJob: () => ({ jobId: "unused" })
  });
  const job = {
    id: "job_feishu_meeting_sum_command-1",
    type: "meeting-sum",
    payload: buildMeetingSumJobPayload({
      actor: "Alice",
      event: {
        messageId: "document-message",
        chatId: "chat-1",
        connectionIndex: 2
      },
      instructions: "核实融资",
      originalMessageId: "command-1",
      pdfFile: {
        filename: "meeting.pdf",
        fileKey: "pdf-1",
        mime: "application/pdf"
      },
      requestedAt: "2026-07-29T08:00:00.000Z",
      transport: "long_connection"
    })
  };

  const result = await service.resumeMeetingSumJob(job, {
    checkpointData: {
      meetingSum: {
        reportId: report.id,
        pdfSent: true,
        pdfMessageId: "pdf-message",
        textSent: true,
        textMessageId: "text-message",
        auditRecorded: true
      }
    },
    checkpoint: async () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(downloaded, 0);
  assert.equal(generated, 0);
  assert.equal(rendered, 0);
  assert.equal(sent, 0);
  assert.equal(audited, 0);
});

test("meeting sum recovery finds a report by stable request id before regenerating", async () => {
  let generated = 0;
  let requestedId = "";
  const report = {
    id: "meeting-sum-example",
    companyName: "示例科技",
    status: "published",
    version: 1,
    sections: { snapshot: [] }
  };
  const service = createFeishuMeetingSumExecutionService({
    audit: { record: async () => {} },
    downloadFeishuFile: async () => assert.fail("must not download after report persistence"),
    getConfig: () => ({}),
    meetingSumRuntime: {
      generate: async () => { generated += 1; },
      read: async () => null,
      readByRequestId: async (requestId) => {
        requestedId = requestId;
        return report;
      },
      renderPdf: async () => ({ ok: true, filename: "result.pdf", buffer: Buffer.from("%PDF") })
    },
    sendFeishuFileMessage: async () => ({ ok: true }),
    sendFeishuTextMessage: async () => ({ ok: true }),
    setPendingMeetingSum: () => {},
    startBackgroundJob: () => ({ jobId: "unused" })
  });
  const job = {
    id: "job_feishu_meeting_sum_command-2",
    type: "meeting-sum",
    payload: buildMeetingSumJobPayload({
      actor: "Alice",
      event: { messageId: "document-2", senderOpenId: "open-1" },
      instructions: "核实融资",
      originalMessageId: "command-2",
      pdfFile: { filename: "meeting.pdf", fileKey: "pdf-2" },
      requestedAt: "2026-07-29T08:00:00.000Z"
    })
  };

  const result = await service.resumeMeetingSumJob(job, {
    checkpointData: {},
    checkpoint: async () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(requestedId, job.id);
  assert.equal(generated, 0);
});

test("meeting sum generation forwards persisted ODR resume state", async () => {
  let generateContext = null;
  const report = {
    id: "meeting-sum-agentic",
    companyName: "无涯智远",
    status: "needs_review",
    version: 1,
    sections: { snapshot: [] }
  };
  const service = createFeishuMeetingSumExecutionService({
    audit: { record: async () => {} },
    downloadFeishuFile: async () => ({
      filename: "meeting.pdf",
      mime: "application/pdf",
      dataBase64: Buffer.from("pdf").toString("base64")
    }),
    getConfig: () => ({}),
    meetingSumRuntime: {
      generate: async (_input, context) => {
        generateContext = context;
        return { ok: true, report, reportId: report.id, version: 1 };
      },
      read: async () => null,
      readByRequestId: async () => null,
      renderPdf: async () => ({
        ok: true,
        filename: "无涯智远-公司概要.pdf",
        buffer: Buffer.from("%PDF")
      })
    },
    sendFeishuFileMessage: async () => ({ ok: true, messageId: "pdf-message" }),
    sendFeishuTextMessage: async () => ({ ok: true, messageId: "text-message" }),
    setPendingMeetingSum: () => {},
    startBackgroundJob: () => ({ jobId: "unused" })
  });
  const job = {
    id: "job_feishu_meeting_sum_agentic",
    type: "meeting-sum",
    payload: buildMeetingSumJobPayload({
      actor: "Alice",
      event: { messageId: "document-3", senderOpenId: "open-1" },
      instructions: "无涯智远",
      originalMessageId: "command-3",
      pdfFile: { filename: "meeting.pdf", fileKey: "pdf-3" },
      requestedAt: "2026-07-29T08:00:00.000Z"
    })
  };
  const checkpoint = async () => {};
  const checkpointData = {
    openDeepResearch: { threadId: "thread-resume" }
  };

  const result = await service.resumeMeetingSumJob(job, { checkpoint, checkpointData });

  assert.equal(result.ok, true);
  assert.equal(generateContext.checkpoint, checkpoint);
  assert.equal(generateContext.checkpointData.openDeepResearch.threadId, "thread-resume");
});
