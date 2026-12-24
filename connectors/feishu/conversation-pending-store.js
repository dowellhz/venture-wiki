"use strict";

const { conversationPrivateKey } = require("./conversation-keys.js");

function createFeishuConversationPendingStore({
  persistenceAccess,
  pendingMaterialIngests = new Map(),
  pendingMeetingPreps = new Map(),
  pendingMeetingSums = new Map(),
  pendingReportCreations = new Map()
} = {}) {
  function setPendingMaterialIngest(event, parsed = null, options = {}) {
    const key = conversationPrivateKey(event);
    if (!key) return;
    const pending = {
      event: { ...event, cachedFiles: parsed?.downloadedFiles || event.cachedFiles || [] },
      stage: options.stage || parsed?.stage || "ask_company",
      companyName: options.companyName || parsed?.companyName || "",
      suggestedCompanyName: parsed?.suggestedCompanyName || "",
      downloadedFiles: parsed?.downloadedFiles || event.cachedFiles || [],
      createdAt: Date.now()
    };
    pendingMaterialIngests.set(key, pending);
    persistenceAccess.writePendingMaterialIngest(key, pending);
  }

  function updatePendingMaterialIngest(event, patch = {}) {
    const key = conversationPrivateKey(event);
    if (!key) return;
    const current = getPendingMaterialIngest(event);
    if (!current) return;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    pendingMaterialIngests.set(key, next);
    persistenceAccess.writePendingMaterialIngest(key, next);
  }

  function getPendingMaterialIngest(event) {
    const key = conversationPrivateKey(event);
    if (!key) return null;
    const pending = pendingMaterialIngests.get(key)
      || persistenceAccess.readPendingMaterialIngest(key);
    if (!pending) return null;
    pendingMaterialIngests.set(key, pending);
    if (Date.now() - pending.createdAt <= 30 * 60 * 1000) return pending;
    pendingMaterialIngests.delete(key);
    persistenceAccess.deletePendingMaterialIngest(key);
    return null;
  }

  function clearPendingMaterialIngest(event) {
    clearPendingRecord({
      event,
      records: pendingMaterialIngests,
      remove: persistenceAccess.deletePendingMaterialIngest
    });
  }

  function setPendingReportCreation(event, pending = {}) {
    const key = conversationPrivateKey(event);
    const title = String(pending.title || "").trim();
    if (!key || !title) return;
    const value = {
      title,
      researchTemplate: String(pending.researchTemplate || "").trim(),
      stage: pending.stage || "select_type",
      messageId: event.messageId || "",
      createdAt: Date.now(),
      updatedAt: new Date().toISOString()
    };
    pendingReportCreations.set(key, value);
    persistenceAccess.writePendingReportCreation(key, value);
  }

  function updatePendingReportCreation(event, patch = {}) {
    const key = conversationPrivateKey(event);
    if (!key) return;
    const current = getPendingReportCreation(event);
    if (!current) return;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    pendingReportCreations.set(key, next);
    persistenceAccess.writePendingReportCreation(key, next);
  }

  function getPendingReportCreation(event) {
    const key = conversationPrivateKey(event);
    if (!key) return null;
    const pending = pendingReportCreations.get(key)
      || persistenceAccess.readPendingReportCreation(key);
    if (!pending) return null;
    pendingReportCreations.set(key, pending);
    if (Date.now() - pending.createdAt <= 60 * 60 * 1000) return pending;
    pendingReportCreations.delete(key);
    persistenceAccess.deletePendingReportCreation(key);
    return null;
  }

  function clearPendingReportCreation(event) {
    clearPendingRecord({
      event,
      records: pendingReportCreations,
      remove: persistenceAccess.deletePendingReportCreation
    });
  }

  function setPendingMeetingPrep(event, pending = {}) {
    const key = conversationPrivateKey(event);
    const prompt = String(pending.prompt || "").trim();
    if (!key || !prompt) return;
    const value = {
      prompt,
      stage: pending.stage || "confirm_material",
      messageId: event.messageId || "",
      actor: pending.actor || event.senderName || event.senderId || "飞书",
      transport: pending.transport || "",
      createdAt: Date.now(),
      updatedAt: new Date().toISOString()
    };
    pendingMeetingPreps.set(key, value);
    persistenceAccess.writePendingMeetingPrep(key, value);
  }

  function updatePendingMeetingPrep(event, patch = {}) {
    const key = conversationPrivateKey(event);
    if (!key) return;
    const current = getPendingMeetingPrep(event);
    if (!current) return;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    pendingMeetingPreps.set(key, next);
    persistenceAccess.writePendingMeetingPrep(key, next);
  }

  function getPendingMeetingPrep(event) {
    const key = conversationPrivateKey(event);
    if (!key) return null;
    const pending = pendingMeetingPreps.get(key)
      || persistenceAccess.readPendingMeetingPrep(key);
    if (!pending) return null;
    pendingMeetingPreps.set(key, pending);
    if (Date.now() - Number(pending.createdAt || 0) <= 30 * 60 * 1000) return pending;
    pendingMeetingPreps.delete(key);
    persistenceAccess.deletePendingMeetingPrep(key);
    return null;
  }

  function clearPendingMeetingPrep(event) {
    clearPendingRecord({
      event,
      records: pendingMeetingPreps,
      remove: persistenceAccess.deletePendingMeetingPrep
    });
  }

  function setPendingMeetingSum(event, pending = {}) {
    const key = conversationPrivateKey(event);
    const instructions = String(pending.instructions || "").trim();
    if (!key || !instructions) return;
    const value = {
      instructions,
      stage: pending.stage || "await_pdf",
      messageId: event.messageId || "",
      actor: pending.actor || event.senderName || event.senderId || "飞书",
      transport: pending.transport || "",
      createdAt: Date.now(),
      updatedAt: new Date().toISOString()
    };
    pendingMeetingSums.set(key, value);
    persistenceAccess.writePendingMeetingSum(key, value);
  }

  function getPendingMeetingSum(event) {
    const key = conversationPrivateKey(event);
    if (!key) return null;
    const pending = pendingMeetingSums.get(key)
      || persistenceAccess.readPendingMeetingSum(key);
    if (!pending) return null;
    pendingMeetingSums.set(key, pending);
    if (Date.now() - Number(pending.createdAt || 0) <= 30 * 60 * 1000) return pending;
    pendingMeetingSums.delete(key);
    persistenceAccess.deletePendingMeetingSum(key);
    return null;
  }

  function clearPendingMeetingSum(event) {
    clearPendingRecord({
      event,
      records: pendingMeetingSums,
      remove: persistenceAccess.deletePendingMeetingSum
    });
  }

  return {
    clearPendingMaterialIngest,
    clearPendingMeetingPrep,
    clearPendingMeetingSum,
    clearPendingReportCreation,
    getPendingMaterialIngest,
    getPendingMeetingPrep,
    getPendingMeetingSum,
    getPendingReportCreation,
    setPendingMaterialIngest,
    setPendingMeetingPrep,
    setPendingMeetingSum,
    setPendingReportCreation,
    updatePendingMaterialIngest,
    updatePendingMeetingPrep,
    updatePendingReportCreation
  };
}

function clearPendingRecord({ event, records, remove } = {}) {
  const key = conversationPrivateKey(event);
  if (!key) return;
  records.delete(key);
  remove(key);
}

module.exports = { createFeishuConversationPendingStore };
