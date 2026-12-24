const { createFeishuConversationFileStorage } = require("./conversation-storage.js");
const {
  conversationKey,
  conversationPrivateKey,
  conversationSharedKey
} = require("./conversation-keys.js");
const { createFeishuConversationPersistence } = require("./conversation-persistence.js");
const { createFeishuConversationPendingStore } = require("./conversation-pending-store.js");

function createConversationPersistenceAccess({ persistence, activeConversations, lastReceiveTargets }) {
  function writeConversations() {
    try { persistence.writeConversations(activeConversations); } catch {}
  }
  function readConversations() {
    try {
      const payload = persistence.readConversations();
      Object.entries(payload || {}).forEach(([key, value]) => activeConversations.set(key, {
        ...value, history: Array.isArray(value?.history) ? value.history.slice(-10) : []
      }));
    } catch {}
  }
  function writePendingMaterialIngest(key, pending) {
    try { persistence.writePendingMaterialIngest(key, pending); } catch {}
  }
  function readPendingMaterialIngest(key) {
    try { return persistence.readPendingMaterialIngest(key); } catch { return null; }
  }
  function deletePendingMaterialIngest(key) {
    try { persistence.deletePendingMaterialIngest(key); } catch {}
  }
  function writePendingReportCreation(key, pending) {
    try { persistence.writePendingReportCreation(key, pending); } catch {}
  }
  function readPendingReportCreation(key) {
    try { return persistence.readPendingReportCreation(key); } catch { return null; }
  }
  function deletePendingReportCreation(key) {
    try { persistence.deletePendingReportCreation(key); } catch {}
  }
  function writePendingMeetingPrep(key, pending) {
    try { persistence.writePendingMeetingPrep(key, pending); } catch {}
  }
  function readPendingMeetingPrep(key) {
    try { return persistence.readPendingMeetingPrep(key); } catch { return null; }
  }
  function deletePendingMeetingPrep(key) {
    try { persistence.deletePendingMeetingPrep(key); } catch {}
  }
  function writePendingMeetingSum(key, pending) {
    try { persistence.writePendingMeetingSum(key, pending); } catch {}
  }
  function readPendingMeetingSum(key) {
    try { return persistence.readPendingMeetingSum(key); } catch { return null; }
  }
  function deletePendingMeetingSum(key) {
    try { persistence.deletePendingMeetingSum(key); } catch {}
  }
  function writeReceiveTargets() {
    try { persistence.writeReceiveTargets(lastReceiveTargets); } catch {}
  }
  function readReceiveTargets() {
    try {
      const payload = persistence.readReceiveTargets();
      Object.entries(payload || {}).forEach(([key, value]) => {
        const index = Number(key);
        if (Number.isFinite(index) && value?.receiveId) lastReceiveTargets.set(index, value);
      });
    } catch {}
  }
  return {
    writeConversations, readConversations, writePendingMaterialIngest, readPendingMaterialIngest,
    deletePendingMaterialIngest, writePendingReportCreation, readPendingReportCreation,
    deletePendingReportCreation, writePendingMeetingPrep, readPendingMeetingPrep,
    deletePendingMeetingPrep, writePendingMeetingSum, readPendingMeetingSum,
    deletePendingMeetingSum, writeReceiveTargets, readReceiveTargets
  };
}

function createPendingCreationStore(pendingCreations) {
  function setPendingCreation(event, companyName) {
    const key = conversationPrivateKey(event);
    if (!key) return;
    pendingCreations.set(key, {
      companyName, messageId: event.messageId || "", updatedAt: new Date().toISOString()
    });
  }
  function getPendingCreation(event) {
    const key = conversationPrivateKey(event);
    return key ? pendingCreations.get(key) || null : null;
  }
  function clearPendingCreation(event) {
    const key = conversationPrivateKey(event);
    if (key) pendingCreations.delete(key);
  }
  return { setPendingCreation, getPendingCreation, clearPendingCreation };
}

function createFeishuConversationStore({
  now = () => new Date().toISOString(),
  cwd = process.cwd(),
  storage = createFeishuConversationFileStorage({ cwd })
} = {}) {
  const persistence = createFeishuConversationPersistence({ storage });
  const activeConversations = new Map();
  const pendingCreations = new Map();
  const lastReceiveTargets = new Map();
  const pendingCreationStore = createPendingCreationStore(pendingCreations);
  const persistenceAccess = createConversationPersistenceAccess({
    persistence,
    activeConversations,
    lastReceiveTargets
  });
  const {
    writeConversations,
    readConversations,
    writeReceiveTargets,
    readReceiveTargets
  } = persistenceAccess;
  const pendingWorkflowStore = createFeishuConversationPendingStore({ persistenceAccess });

  function setActiveConversation(event, entry) {
    const key = conversationSharedKey(event);
    if (!key) return;
    const current = getStoredConversation(key);
    setStoredConversation(key, {
      ...current,
      entryId: entry.id,
      companyName: entry.title,
      updatedAt: new Date().toISOString()
    });
  }

  function getActiveConversation(event) {
    const key = conversationSharedKey(event);
    if (!key) return null;
    return getStoredConversation(key);
  }

  function rememberConversationMessage(event, role, text) {
    const key = conversationPrivateKey(event);
    const value = String(text || "").trim();
    if (!key || !value) return;
    const current = getStoredConversation(key);
    const history = Array.isArray(current.history) ? current.history : [];
    setStoredConversation(key, {
      ...current,
      history: [...history, { role: role === "assistant" ? "assistant" : "user", text: value, at: new Date().toISOString(), messageId: event.messageId || "" }].slice(-10),
      updatedAt: new Date().toISOString()
    });
  }

  function getRecentConversationHistory(event, rounds = 10) {
    const key = conversationPrivateKey(event);
    if (!key) return [];
    const history = getStoredConversation(key).history || [];
    return history.slice(-Math.max(1, Number(rounds)));
  }

  function setLastSelectionList(event, list = [], options = {}) {
    const key = conversationPrivateKey(event);
    const items = Array.isArray(list) ? list.filter((item) => item?.companyName || item?.title).slice(0, 20) : [];
    if (!key || !items.length) return;
    const current = getStoredConversation(key);
    setStoredConversation(key, {
      ...current,
      lastSelectionList: {
        kind: options.kind || "list",
        title: options.title || "",
        items,
        createdAt: Date.now(),
        updatedAt: new Date().toISOString()
      },
      updatedAt: new Date().toISOString()
    });
  }

  function getLastSelectionList(event) {
    const key = conversationPrivateKey(event);
    if (!key) return null;
    const list = getStoredConversation(key).lastSelectionList || null;
    if (!list?.items?.length) return null;
    if (Date.now() - Number(list.createdAt || 0) > 30 * 60 * 1000) return null;
    return list;
  }

  function rememberReceiveTarget(connectionIndex, event = {}) {
    const index = Number.isFinite(Number(connectionIndex)) ? Number(connectionIndex) : null;
    const chatId = String(event.chatId || "").trim();
    const openId = String(event.senderOpenId || event.senderId || "").trim();
    const userId = String(event.senderUserId || "").trim();
    const receiveId = chatId || openId || userId;
    if (index === null || !receiveId) return;
    const target = {
      receiveId,
      receiveIdType: chatId ? "chat_id" : (openId ? "open_id" : "user_id"),
      chatId,
      openId,
      userId,
      at: now?.() || new Date().toISOString()
    };
    lastReceiveTargets.set(index, target);
    writeReceiveTargets();
  }

  function getLastReceiveTarget(connectionIndex) {
    const index = Number.isFinite(Number(connectionIndex)) ? Number(connectionIndex) : null;
    if (index === null) return {};
    if (!lastReceiveTargets.size) readReceiveTargets();
    return lastReceiveTargets.get(index) || {};
  }

  function getStoredConversation(key, options = {}) {
    if (!key) return {};
    if (!activeConversations.size) readConversations();
    return activeConversations.get(key) || (options.fallbackKey ? activeConversations.get(options.fallbackKey) : null) || {};
  }

  function setStoredConversation(key, value) {
    if (!key) return;
    activeConversations.set(key, value);
    writeConversations();
  }

  return {
    ...pendingCreationStore,
    ...pendingWorkflowStore,
    getActiveConversation,
    getLastReceiveTarget,
    getRecentConversationHistory,
    getLastSelectionList,
    rememberConversationMessage,
    rememberReceiveTarget,
    setActiveConversation,
    setLastSelectionList,
  };
}

module.exports = {
  conversationKey,
  conversationSharedKey,
  conversationPrivateKey,
  createFeishuConversationStore
};
