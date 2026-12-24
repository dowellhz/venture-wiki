"use strict";

const { sendFeishuFileMessage } = require("./sender.js");
const { createFeishuMeetingSumFlowService } = require("./meeting-sum-flow-service.js");

function createFeishuMeetingSumConnector({
  audit,
  clearPendingMeetingSum,
  downloadFeishuFile,
  fetchImpl,
  getConfig,
  getPendingMeetingSum,
  meetingSumRuntime,
  sendFeishuTextMessage,
  setPendingMeetingSum,
  startBackgroundJob
} = {}) {
  return createFeishuMeetingSumFlowService({
    audit,
    clearPendingMeetingSum,
    downloadFeishuFile,
    getConfig,
    getPendingMeetingSum,
    meetingSumRuntime,
    sendFeishuFileMessage: (payload) => sendFeishuFileMessage({ ...payload, fetchImpl }),
    sendFeishuTextMessage,
    setPendingMeetingSum,
    startBackgroundJob
  });
}

module.exports = { createFeishuMeetingSumConnector };
