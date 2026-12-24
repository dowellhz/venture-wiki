"use strict";

const path = require("path");

function createFeishuConversationPersistence({ storage } = {}) {
  function readConversations() {
    return storage.readJson(conversationsFilePath(), {});
  }

  function writeConversations(activeConversations = new Map()) {
    const payload = Object.fromEntries(
      Array.from(activeConversations.entries()).map(([key, value]) => [
        key,
        {
          ...value,
          history: Array.isArray(value.history) ? value.history.slice(-10) : []
        }
      ])
    );
    storage.writeJson(conversationsFilePath(), payload);
  }

  function writePendingMaterialIngest(key, pending) {
    storage.writeJson(pendingMaterialFilePath(key), pending);
  }

  function readPendingMaterialIngest(key) {
    return storage.readJson(pendingMaterialFilePath(key), null);
  }

  function deletePendingMaterialIngest(key) {
    storage.deleteJson(pendingMaterialFilePath(key));
  }

  function writePendingReportCreation(key, pending) {
    storage.writeJson(pendingReportFilePath(key), pending);
  }

  function readPendingReportCreation(key) {
    return storage.readJson(pendingReportFilePath(key), null);
  }

  function deletePendingReportCreation(key) {
    storage.deleteJson(pendingReportFilePath(key));
  }

  function writePendingMeetingPrep(key, pending) {
    storage.writeJson(pendingMeetingPrepFilePath(key), pending);
  }

  function readPendingMeetingPrep(key) {
    return storage.readJson(pendingMeetingPrepFilePath(key), null);
  }

  function deletePendingMeetingPrep(key) {
    storage.deleteJson(pendingMeetingPrepFilePath(key));
  }

  function writePendingMeetingSum(key, pending) {
    storage.writeJson(pendingMeetingSumFilePath(key), pending);
  }

  function readPendingMeetingSum(key) {
    return storage.readJson(pendingMeetingSumFilePath(key), null);
  }

  function deletePendingMeetingSum(key) {
    storage.deleteJson(pendingMeetingSumFilePath(key));
  }

  function writeReceiveTargets(lastReceiveTargets = new Map()) {
    const payload = Object.fromEntries(Array.from(lastReceiveTargets.entries()).map(([key, value]) => [String(key), value]));
    storage.writeJson(receiveTargetsFilePath(), payload);
  }

  function readReceiveTargets() {
    return storage.readJson(receiveTargetsFilePath(), {});
  }

  return {
    deletePendingMeetingPrep,
    deletePendingMeetingSum,
    deletePendingMaterialIngest,
    deletePendingReportCreation,
    readConversations,
    readPendingMeetingPrep,
    readPendingMeetingSum,
    readPendingMaterialIngest,
    readPendingReportCreation,
    readReceiveTargets,
    writeConversations,
    writePendingMeetingPrep,
    writePendingMeetingSum,
    writePendingMaterialIngest,
    writePendingReportCreation,
    writeReceiveTargets
  };
}

function conversationsFilePath() {
  return path.join("data", "feishu-conversations.json");
}

function pendingMaterialFilePath(key) {
  return path.join("data", "pending-feishu-materials", safeStorageKey(key) + ".json");
}

function pendingReportFilePath(key) {
  return path.join("data", "pending-feishu-reports", safeStorageKey(key) + ".json");
}

function pendingMeetingPrepFilePath(key) {
  return path.join("data", "pending-feishu-meeting-prep", safeStorageKey(key) + ".json");
}

function pendingMeetingSumFilePath(key) {
  return path.join("data", "pending-feishu-meeting-sum", safeStorageKey(key) + ".json");
}

function receiveTargetsFilePath() {
  return path.join("data", "feishu-receive-targets.json");
}

function safeStorageKey(key) {
  return String(key || "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 160);
}

module.exports = {
  createFeishuConversationPersistence
};
