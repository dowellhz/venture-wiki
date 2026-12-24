"use strict";

const { createFeishuMeetingPrepFlowService } = require("./meeting-prep-flow-service.js");
const { sendFeishuFileMessage } = require("./sender.js");

function createFeishuMeetingPrepConnector({
  audit,
  clearPendingMeetingPrep,
  documentExtractionService,
  downloadFeishuFile,
  fetchImpl,
  getConfig,
  getPendingMeetingPrep,
  meetingPrepPdfService,
  meetingPrepService,
  researchRequestParser,
  sendFeishuTextMessage,
  setPendingMeetingPrep,
  startBackgroundJob,
  updatePendingMeetingPrep
} = {}) {
  const flow = createFeishuMeetingPrepFlowService({
    audit,
    clearPendingMeetingPrep,
    documentExtractionService,
    downloadFeishuFile,
    getConfig,
    getPendingMeetingPrep,
    meetingPrepPdfService,
    meetingPrepService,
    researchRequestParser,
    sendFeishuFileMessage: (payload) => sendFeishuFileMessage({ ...payload, fetchImpl }),
    sendFeishuTextMessage,
    setPendingMeetingPrep,
    startBackgroundJob,
    updatePendingMeetingPrep
  });
  return {
    handlePendingMeetingPrepReply: flow.handlePendingMeetingPrepReply,
    handleResearchSlashCommand: flow.handleResearchSlashCommand,
    resumeMeetingPrepJob: flow.resumeMeetingPrepJob
  };
}

module.exports = { createFeishuMeetingPrepConnector };
