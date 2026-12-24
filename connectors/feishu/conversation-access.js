function createFeishuConversationAccess(conversationStore) {
  return {
    setActiveConversation: (event, entry) => conversationStore.setActiveConversation(event, entry),
    getActiveConversation: (event) => conversationStore.getActiveConversation(event),
    rememberConversationMessage: (event, role, text) => conversationStore.rememberConversationMessage(event, role, text),
    getRecentConversationHistory: (event, rounds = 10) => conversationStore.getRecentConversationHistory(event, rounds),
    setLastSelectionList: (event, items, options = {}) => conversationStore.setLastSelectionList(event, items, options),
    getLastSelectionList: (event) => conversationStore.getLastSelectionList(event),
    setPendingCreation: (event, companyName) => conversationStore.setPendingCreation(event, companyName),
    getPendingCreation: (event) => conversationStore.getPendingCreation(event),
    clearPendingCreation: (event) => conversationStore.clearPendingCreation(event),
    setPendingMaterialIngest: (event, parsed = null, options = {}) => conversationStore.setPendingMaterialIngest(event, parsed, options),
    updatePendingMaterialIngest: (event, patch = {}) => conversationStore.updatePendingMaterialIngest(event, patch),
    getPendingMaterialIngest: (event) => conversationStore.getPendingMaterialIngest(event),
    clearPendingMaterialIngest: (event) => conversationStore.clearPendingMaterialIngest(event),
    setPendingReportCreation: (event, pending = {}) => conversationStore.setPendingReportCreation(event, pending),
    updatePendingReportCreation: (event, patch = {}) => conversationStore.updatePendingReportCreation(event, patch),
    getPendingReportCreation: (event) => conversationStore.getPendingReportCreation(event),
    clearPendingReportCreation: (event) => conversationStore.clearPendingReportCreation(event),
    setPendingMeetingPrep: (event, pending = {}) => conversationStore.setPendingMeetingPrep(event, pending),
    updatePendingMeetingPrep: (event, patch = {}) => conversationStore.updatePendingMeetingPrep(event, patch),
    getPendingMeetingPrep: (event) => conversationStore.getPendingMeetingPrep(event),
    clearPendingMeetingPrep: (event) => conversationStore.clearPendingMeetingPrep(event),
    setPendingMeetingSum: (event, pending = {}) => conversationStore.setPendingMeetingSum(event, pending),
    getPendingMeetingSum: (event) => conversationStore.getPendingMeetingSum(event),
    clearPendingMeetingSum: (event) => conversationStore.clearPendingMeetingSum(event),
    rememberReceiveTarget: (connectionIndex, event = {}) => conversationStore.rememberReceiveTarget(connectionIndex, event),
    getLastReceiveTarget: (connectionIndex) => conversationStore.getLastReceiveTarget(connectionIndex)
  };
}

module.exports = { createFeishuConversationAccess };
