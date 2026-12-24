"use strict";

const { createFeishuMeetingPrepConnector } = require("./meeting-prep-connector-factory.js");
const { createFeishuMeetingSumConnector } = require("./meeting-sum-connector-factory.js");

function createFeishuMeetingResearchConnectors({
  audit,
  conversation,
  documentExtractionService,
  downloadFeishuFile,
  fetchImpl,
  getConfig,
  meetingPrepPdfService,
  meetingPrepService,
  meetingSumRuntime,
  researchRequestParser,
  sendFeishuTextMessage,
  startBackgroundJob
} = {}) {
  const meetingPrepConnector = createFeishuMeetingPrepConnector({
    audit,
    clearPendingMeetingPrep: conversation.clearPendingMeetingPrep,
    documentExtractionService,
    downloadFeishuFile,
    fetchImpl,
    getConfig,
    getPendingMeetingPrep: conversation.getPendingMeetingPrep,
    meetingPrepPdfService,
    meetingPrepService,
    researchRequestParser,
    sendFeishuTextMessage,
    setPendingMeetingPrep: conversation.setPendingMeetingPrep,
    startBackgroundJob,
    updatePendingMeetingPrep: conversation.updatePendingMeetingPrep
  });
  const meetingSumConnector = createFeishuMeetingSumConnector({
    audit,
    clearPendingMeetingSum: conversation.clearPendingMeetingSum,
    downloadFeishuFile,
    fetchImpl,
    getConfig,
    getPendingMeetingSum: conversation.getPendingMeetingSum,
    meetingSumRuntime,
    sendFeishuTextMessage,
    setPendingMeetingSum: conversation.setPendingMeetingSum,
    startBackgroundJob
  });
  const handleResearchSlashCommand = (args) => {
    conversation.clearPendingMeetingSum(args.event);
    return meetingPrepConnector.handleResearchSlashCommand(args);
  };
  const handleMeetingSumSlashCommand = (args) => {
    conversation.clearPendingMeetingPrep(args.event);
    return meetingSumConnector.handleMeetingSumSlashCommand(args);
  };
  return {
    handleMeetingSumSlashCommand,
    handleResearchSlashCommand,
    meetingPrepConnector,
    meetingSumConnector
  };
}

module.exports = { createFeishuMeetingResearchConnectors };
