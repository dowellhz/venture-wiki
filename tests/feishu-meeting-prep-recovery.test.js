"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createFeishuMeetingPrepExecutionService
} = require("../connectors/feishu/meeting-prep-execution-service.js");
const {
  buildMeetingPrepJobPayload
} = require("../connectors/feishu/meeting-prep-job-command.js");

test("meeting prep recovery resumes a prepared request and ODR checkpoint without reparsing attachments", async () => {
  const checkpoints = [];
  const generated = [];
  const files = [];
  const texts = [];
  const configCalls = [];
  const job = buildJob();
  const service = createService({
    getConfig: (options) => {
      configCalls.push(options);
      return { canDownloadFiles: true, connection: "restored" };
    },
    researchRequestParser: {
      parse: async () => assert.fail("prepared recovery must not parse the prompt again")
    },
    downloadFeishuFile: async () => assert.fail("prepared recovery must not download the attachment again"),
    meetingPrepService: {
      generate: async (request, options) => {
        generated.push({ request, options });
        return {
          ok: true,
          version: 4,
          brief: {
            id: "brief-xllm",
            companyName: "xLLM",
            version: 4,
            sections: { executiveSummary: "完成" }
          }
        };
      }
    },
    sendFeishuFileMessage: async (payload) => {
      files.push(payload);
      return { ok: true, fileKey: "pdf-file", messageId: "pdf-message" };
    },
    sendFeishuTextMessage: async (payload) => {
      texts.push(payload);
      return { ok: true, messageId: "text-message" };
    }
  });
  const checkpointData = {
    meetingPrep: {
      stage: "request-prepared",
      request: {
        companyName: "xLLM",
        generationId: job.id,
        purpose: "intro",
        supplementalMaterials: [{ filename: "xLLM.pdf", text: "材料正文" }]
      }
    },
    openDeepResearch: { threadId: "thread-before-restart", runId: "run-before-restart" }
  };

  const result = await service.resumeMeetingPrepJob(job, {
    checkpointData,
    checkpoint: async (patch) => checkpoints.push(patch),
    reportProgress: () => {}
  });

  assert.equal(result.ok, true);
  assert.deepEqual(configCalls, [{ connectionIndex: 2 }]);
  assert.equal(generated.length, 1);
  assert.equal(generated[0].request.companyName, "xLLM");
  assert.equal(generated[0].options.checkpointData.openDeepResearch.threadId, "thread-before-restart");
  assert.equal(files[0].event.chatId, "chat-1");
  assert.equal(files[0].config.connection, "restored");
  assert.match(files[0].uuid, /^[a-f0-9]{32}$/);
  assert.match(texts[0].uuid, /^[a-f0-9]{32}$/);
  assert.ok(checkpoints.some((patch) => patch.meetingPrep?.briefId === "brief-xllm"));
  assert.ok(checkpoints.some((patch) => patch.meetingPrep?.pdfSent === true));
  assert.ok(checkpoints.some((patch) => patch.meetingPrep?.textSent === true));
});

test("meeting prep recovery skips persisted research and already delivered messages", async () => {
  let generated = 0;
  let rendered = 0;
  let fileMessages = 0;
  let textMessages = 0;
  let audits = 0;
  const job = buildJob();
  const service = createService({
    meetingPrepService: {
      generate: async () => {
        generated += 1;
        return { ok: false };
      },
      getLatest: async () => ({
        id: "brief-xllm",
        companyName: "xLLM",
        version: 4,
        sections: { executiveSummary: "已保存" }
      })
    },
    meetingPrepPdfService: {
      renderBriefPdf: async () => {
        rendered += 1;
        return { ok: true, filename: "xLLM.pdf", buffer: Buffer.from("%PDF") };
      }
    },
    sendFeishuFileMessage: async () => {
      fileMessages += 1;
      return { ok: true };
    },
    sendFeishuTextMessage: async () => {
      textMessages += 1;
      return { ok: true };
    },
    audit: {
      record: async () => {
        audits += 1;
      }
    }
  });

  const result = await service.resumeMeetingPrepJob(job, {
    checkpointData: {
      meetingPrep: {
        stage: "delivered",
        briefId: "brief-xllm",
        version: 4,
        request: { companyName: "xLLM" },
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
  assert.equal(generated, 0);
  assert.equal(rendered, 0);
  assert.equal(fileMessages, 0);
  assert.equal(textMessages, 0);
  assert.equal(audits, 0);
});

test("meeting prep retries a transient abort once and reuses the resource checkpoint", async () => {
  const job = buildJob();
  const calls = [];
  const checkpoints = [];
  const resourceBundle = {
    queries: [{ query: "xLLM" }],
    resources: [{ url: "https://example.com/xllm" }],
    sources: [],
    claims: []
  };
  const service = createService({
    meetingPrepService: {
      generate: async (request, options) => {
        calls.push({ request, options });
        if (calls.length === 1) {
          await options.checkpoint({
            meetingPrep: {
              ...options.checkpointData.meetingPrep,
              stage: "resources-collected",
              resourceBundle
            }
          });
          return {
            ok: false,
            error: "This operation was aborted",
            aborted: true,
            retryable: true
          };
        }
        assert.equal(options.checkpointData.meetingPrep.resourceBundle, resourceBundle);
        return {
          ok: true,
          version: 1,
          brief: {
            id: "brief-retried",
            companyName: "xLLM",
            sections: { executiveSummary: "恢复完成" }
          }
        };
      }
    }
  });

  const resumeContext = {
    checkpointData: {
      meetingPrep: {
        stage: "request-prepared",
        request: { companyName: "xLLM", generationId: job.id }
      }
    },
    reportProgress: () => {}
  };
  resumeContext.checkpoint = async (patch) => {
    checkpoints.push(patch);
    resumeContext.checkpointData = {
      ...resumeContext.checkpointData,
      ...patch
    };
  };
  const result = await service.resumeMeetingPrepJob(job, resumeContext);

  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.checkpoint, resumeContext.checkpoint);
  assert.ok(checkpoints.some((patch) => patch.meetingPrep?.resourceBundle === resourceBundle));
});

function buildJob() {
  return {
    id: "job-feishu-xllm",
    type: "meeting-prep",
    payload: buildMeetingPrepJobPayload({
      actor: "Alice",
      event: {
        messageId: "material-message",
        chatId: "chat-1",
        senderOpenId: "open-1",
        connectionId: "primary",
        connectionIndex: 2
      },
      originalMessageId: "command-message",
      prompt: "研究 xLLM",
      transport: "long_connection",
      supplementalFile: {
        filename: "xLLM.pdf",
        fileKey: "file-1",
        mime: "application/pdf"
      }
    })
  };
}

function createService(overrides = {}) {
  return createFeishuMeetingPrepExecutionService({
    audit: { record: async () => {} },
    documentExtractionService: { extractFile: async () => ({ ok: true, text: "material" }) },
    downloadFeishuFile: async () => ({ filename: "xLLM.pdf" }),
    getConfig: () => ({ canDownloadFiles: true }),
    meetingPrepPdfService: {
      renderBriefPdf: async () => ({
        ok: true,
        filename: "xLLM-会前研究-v4.pdf",
        buffer: Buffer.from("%PDF")
      })
    },
    meetingPrepService: {
      generate: async () => ({ ok: false, error: "not configured" }),
      getLatest: async () => null
    },
    researchRequestParser: { parse: async () => ({ ok: true, request: { companyName: "xLLM" } }) },
    sendFeishuFileMessage: async () => ({ ok: true }),
    sendFeishuTextMessage: async () => ({ ok: true }),
    startBackgroundJob: () => ({ jobId: "unused" }),
    ...overrides
  });
}
