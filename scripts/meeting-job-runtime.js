"use strict";

const { getFeishuIntentModelConfig, getModelConfig, getRawFeishuConnections } = require("../shared/runtime-config.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { createMeetingPrepModelService } = require("../meeting-prep/meeting-prep-model-service.js");
const { createMeetingPrepPdfService } = require("../meeting-prep/meeting-prep-pdf-service.js");
const { createServerMeetingPrepService } = require("../server/server-meeting-prep-runtime.js");
const { createMeetingSumRuntime } = require("../routes/meeting-sum-runtime-factory.js");
const {
  createFeishuMeetingPrepExecutionService
} = require("../connectors/feishu/meeting-prep-execution-service.js");
const {
  createFeishuMeetingSumExecutionService
} = require("../connectors/feishu/meeting-sum-execution-service.js");
const { createFeishuFileDownloadService } = require("../connectors/feishu/file-download-service.js");
const { createFeishuConversationStore } = require("../connectors/feishu/conversation-store.js");
const { getFeishuConfig } = require("../connectors/feishu/config.js");
const { sendFeishuFileMessage, sendFeishuTextMessage } = require("../connectors/feishu/sender.js");

function createMeetingJobRuntime({
  rootDir,
  postgresWikiStore,
  crawlerService,
  openDeepResearchClient,
  documentExtractionService,
  appendAuditEvent,
  signalWithTimeout,
  now = () => new Date().toISOString(),
  fetchImpl = globalThis.fetch
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const conversation = createFeishuConversationStore({ cwd: rootDir, now });
  const getConfig = (options = {}) => getFeishuConfig({
    ...options,
    connections: getRawFeishuConnections()
  });
  const meetingPrepModelService = createMeetingPrepModelService({
    getConfig: () => getFeishuIntentModelConfig(getModelConfig()),
    appendAuditEvent,
    signalWithTimeout,
    now
  });
  const meetingPrepService = createServerMeetingPrepService({
    postgresWikiStore,
    crawlerService,
    openDeepResearchClient,
    modelService: meetingPrepModelService,
    auditService: appendAuditEvent,
    now
  });
  const meetingSumRuntime = createMeetingSumRuntime({
    postgresWikiStore,
    documentExtractionService,
    crawlerService,
    openDeepResearchClient,
    appendAuditEvent,
    getModelConfig,
    signalWithTimeout,
    now
  });
  const { downloadFeishuFile } = createFeishuFileDownloadService({ fetchImpl });
  const delivery = {
    sendFeishuFileMessage: (payload) => sendFeishuFileMessage({ ...payload, fetchImpl }),
    sendFeishuTextMessage: (payload) => sendFeishuTextMessage({ ...payload, fetchImpl })
  };
  const prep = createFeishuMeetingPrepExecutionService({
    audit,
    documentExtractionService,
    downloadFeishuFile,
    getConfig,
    meetingPrepPdfService: createMeetingPrepPdfService({ now }),
    meetingPrepService,
    researchRequestParser: meetingPrepModelService,
    ...delivery,
    setPendingMeetingPrep: conversation.setPendingMeetingPrep
  });
  const summary = createFeishuMeetingSumExecutionService({
    audit,
    downloadFeishuFile,
    getConfig,
    meetingSumRuntime,
    ...delivery,
    setPendingMeetingSum: conversation.setPendingMeetingSum
  });
  return Object.freeze({
    resumeMeetingPrepJob: prep.resumeMeetingPrepJob,
    resumeMeetingSumJob: summary.resumeMeetingSumJob
  });
}

module.exports = { createMeetingJobRuntime };
