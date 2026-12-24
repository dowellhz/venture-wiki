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

test("feishu meeting prep accepts long multiline context without falling through to material ingest", () => {
  const prompt = [
    "EverMind｜以记忆为底座的个人 AI 全栈基础设施",
    ...Array.from({ length: 80 }, (_, index) => `第 ${index + 1} 条公司、产品、团队和技术背景。`)
  ].join("\n");

  assert.equal(prompt.length > 1000, true);
  assert.equal(isSlashCommand(`/prep ${prompt}`), true);
  assert.deepEqual(parsePrepSlashCommand(`/prep ${prompt}`), {
    action: "research",
    prompt
  });
  assert.deepEqual(
    parsePrepSlashCommand(`/prep ${"研".repeat(MEETING_RESEARCH_COMMAND_MAX_CHARS + 1)}`),
    {
      action: "invalid",
      reason: "too_long",
      maxChars: MEETING_RESEARCH_COMMAND_MAX_CHARS,
      prompt: ""
    }
  );
});

test("feishu meeting prep reports an explicit limit instead of treating an oversized command as material", async () => {
  const replies = [];
  const audits = [];
  const service = createFeishuMeetingPrepFlowService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    }
  });

  const result = await service.handleResearchSlashCommand({
    event: { messageId: "m-too-long", senderName: "Alice" },
    config: {},
    transport: "long_connection",
    command: {
      action: "invalid",
      reason: "too_long",
      maxChars: MEETING_RESEARCH_COMMAND_MAX_CHARS,
      prompt: ""
    }
  });

  assert.equal(result.invalid, true);
  assert.match(replies[0], /不会作为资料入库/);
  assert.equal(audits[0].type, "connector.feishu.meeting_prep.invalid");
});

test("feishu meeting prep flow acknowledges and sends the completed brief", async () => {
  const replies = [];
  const files = [];
  const audits = [];
  let background = null;
  let generateOptions = null;
  let parseContext = null;
  const pending = createPendingMeetingPrepState();
  const longPrompt = `研究 RedX\n${"补充公司、团队、技术和商业信息。".repeat(30)}`;
  const service = createFeishuMeetingPrepFlowService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    researchRequestParser: {
      parse: async (_prompt, context) => {
        parseContext = context;
        return {
        ok: true,
        request: {
          companyName: "RedX",
          attendeeNames: ["刘童璇"],
          focusTopics: ["xLLM", "商业研究"],
          purpose: "intro"
        }
        };
      }
    },
    meetingPrepService: {
      generate: async (_request, options) => {
        generateOptions = options;
        return {
        ok: true,
        version: 1,
        brief: {
          companyName: "RedX",
          purpose: "intro",
          version: 1,
          sections: {
            executiveSummary: "RedX 会前速览",
            company: "公司情况",
            leadership: ["刘童璇"],
            industry: "行业情况",
            papers: [],
            recentDevelopments: [],
            keyJudgments: "待核实",
            questions: { mustAsk: ["xLLM 如何形成壁垒？"] },
            sources: [{ title: "官网", url: "https://redx.test" }]
          }
        }
      };
      }
    },
    meetingPrepPdfService: {
      renderBriefPdf: async () => ({
        ok: true,
        filename: "RedX-会前研究-v1.pdf",
        buffer: Buffer.from("%PDF-report")
      })
    },
    sendFeishuFileMessage: async (payload) => {
      files.push(payload);
      return { ok: true };
    },
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    ...pending.deps,
    startBackgroundJob: (jobId, run) => {
      background = run;
      return { jobId, duplicate: false };
    }
  });
  const accepted = await service.handleResearchSlashCommand({
    event: { messageId: "m1", senderName: "Alice" },
    config: {},
    transport: "long_connection",
    command: { action: "research", prompt: longPrompt }
  });
  assert.equal(accepted.pendingMaterialConfirmation, true);
  assert.match(replies[0], /^已收到长文本预研要求（共 \d+ 字）/);
  assert.match(replies[0], /下一步：是否需要补充 PDF 或 PowerPoint/);
  assert.doesNotMatch(replies[0], /补充公司、团队、技术和商业信息/);
  const started = await service.handlePendingMeetingPrepReply({
    event: { messageId: "m1-reply", senderName: "Alice", text: "不需要", files: [] },
    config: {},
    transport: "long_connection"
  });
  assert.equal(started.accepted, true);
  assert.match(replies[1], /已开始会前研究/);
  assert.doesNotMatch(replies[1], /补充公司、团队、技术和商业信息/);
  const progress = [];
  const checkpoint = async () => {};
  await background({
    checkpoint,
    checkpointData: { openDeepResearch: { threadId: "thread_previous" } },
    reportProgress: (event) => progress.push(event)
  });
  assert.equal(files[0].filename, "RedX-会前研究-v1.pdf");
  assert.equal(files[0].mime, "application/pdf");
  assert.match(replies[2], /完整 PDF 报告已发送/);
  assert.equal(generateOptions.checkpoint, checkpoint);
  assert.equal(generateOptions.checkpointData.openDeepResearch.threadId, "thread_previous");
  assert.equal(parseContext.jobId, "job_feishu_meeting_prep_m1");
  assert.equal(parseContext.checkpoint, checkpoint);
  assert.equal(parseContext.checkpointData.openDeepResearch.threadId, "thread_previous");
  assert.equal(parseContext.modelResultCheckpointLimits.maxUnits, 32);
  generateOptions.onProgress({
    stage: "deep-research",
    status: "researching",
    message: "正在执行深度研究。"
  });
  assert.equal(progress.some((event) => event.stage === "deep-research"), true);
  assert.equal(progress.some((event) => event.stage === "pdf-delivery"), true);
  assert.deepEqual(audits.map((item) => item.type), [
    "connector.feishu.meeting_prep.material_prompted",
    "connector.feishu.meeting_prep.accepted",
    "connector.feishu.meeting_prep.done"
  ]);
});

test("feishu meeting prep flow reports PDF delivery failures without losing the completed research", async () => {
  const replies = [];
  let background = null;
  const pending = createPendingMeetingPrepState();
  const service = createFeishuMeetingPrepFlowService({
    audit: { record: async () => {} },
    researchRequestParser: {
      parse: async () => ({ ok: true, request: { companyName: "RedX", purpose: "intro" } })
    },
    meetingPrepService: {
      generate: async () => ({
        ok: true,
        version: 1,
        brief: { companyName: "RedX", version: 1, sections: { executiveSummary: "研究摘要" } }
      })
    },
    meetingPrepPdfService: {
      renderBriefPdf: async () => ({ ok: true, filename: "RedX.pdf", buffer: Buffer.from("%PDF") })
    },
    sendFeishuFileMessage: async () => ({ ok: false, error: "upload denied" }),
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
    event: { messageId: "m3" },
    config: {},
    transport: "long_connection",
    command: { action: "research", prompt: "研究 RedX" }
  });
  await service.handlePendingMeetingPrepReply({
    event: { messageId: "m3-reply", text: "不需要", files: [] },
    config: {},
    transport: "long_connection"
  });
  const result = await background({});
  assert.equal(result.ok, true);
  assert.equal(result.pdfSent, false);
  assert.match(replies[2], /PDF 发送失败：upload denied/);
  assert.match(replies[2], /研究摘要/);
});

test("feishu meeting prep retains the research prompt when PowerPoint parsing fails", async () => {
  const replies = [];
  const pending = createPendingMeetingPrepState();
  let background = null;
  const service = createFeishuMeetingPrepFlowService({
    audit: { record: async () => {} },
    documentExtractionService: {
      extractFile: async () => ({ ok: false, error: "文件损坏" })
    },
    downloadFeishuFile: async ({ file }) => ({
      ...file,
      dataBase64: Buffer.from("broken").toString("base64")
    }),
    meetingPrepService: { generate: async () => assert.fail("research must not start") },
    researchRequestParser: { parse: async () => ({ ok: true, request: { companyName: "RedX" } }) },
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
    event: { messageId: "m-broken-command" },
    config: {},
    transport: "webhook",
    command: { action: "research", prompt: "研究 RedX" }
  });
  await service.handlePendingMeetingPrepReply({
    event: {
      messageId: "m-broken-file",
      files: [{ fileKey: "broken", filename: "broken.pptx" }]
    },
    config: {},
    transport: "webhook"
  });

  await background({});
  assert.equal(pending.read().prompt, "研究 RedX");
  assert.equal(pending.read().stage, "await_material");
  assert.match(replies.at(-1), /预研主题已保留/);
});

test("meeting prep reply formatter bounds source output", () => {
  const text = formatMeetingPrepReply({
    companyName: "RedX",
    sections: { sources: Array.from({ length: 30 }, (_, index) => ({ title: `S${index}`, url: `https://s${index}.test` })) }
  });
  assert.match(text, /S19/);
  assert.doesNotMatch(text, /S20/);
});
