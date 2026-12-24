const { createCache } = require("../../shared/cache.js");
const { sendFeishuTextMessage: sendFeishuTextMessageWithClient } = require("./sender.js");
const { createFeishuConversationStore } = require("./conversation-store.js");
const { createFeishuConversationAccess } = require("./conversation-access.js");
const { createFeishuQaRouter } = require("./qa-router.js");
const { createFeishuSelectionHandler } = require("./selection-handler.js");
const { createFeishuMessageReceiver } = require("./message-receiver.js");
const { createFeishuMessageSender } = require("./message-sender.js");
const { createMessageClaimService } = require("./message-claim-service.js");
const { createFeishuIntentRouter } = require("./intent-router.js");
const { createFeishuMaterialIngestService } = require("./material-ingest-service.js");
const { createFeishuReportFlowService } = require("./report-flow-service.js");
const { createFeishuPendingMaterialFlowService } = require("./pending-material-flow-service.js");
const { createFeishuSourceCommandFlowService } = require("./source-command-flow-service.js");
const { createFeishuQaFlowService } = require("./qa-flow-service.js");
const { createFeishuCompanyEntryFlowService } = require("./company-entry-flow-service.js");
const { createFeishuEntryDeliveryService } = require("./entry-delivery-service.js");
const { createFeishuSlashCommandFlowService } = require("./slash-command-flow-service.js");
const { createFeishuMeetingResearchConnectors } = require("./meeting-research-connectors-factory.js");
const { createFeishuCompanyLookupService } = require("./company-lookup-service.js");
const {
  extractCompanyQueryCommand, extractLocalCompanyLookupText, hasIncomingMaterialEvent,
  isAssistantMetaQuestion, isConnectionTestText, isGreetingText,
  isPlainQuestionForActiveCompany, isPlainUnsupportedChatText, isQuestionLikeText,
  looksLikeCompanyFieldQuestion,
  looksLikeFinancingRadarQuestion,
  verifyToken
} = require("./text-utils.js");
const { findCompanyEntry, findCompanyMentionRecord } = require("./company-records.js");

const CLAIMED_MESSAGE_TTL_MS = 10 * 60 * 1000;
const CLAIMED_MESSAGE_MAX_SIZE = 10000;
function createFeishuConnectorServices(input) {
  const {
    appendAuditEvent,
    audit,
    crawlerService,
    cwd,
    entryPdfService,
    entryWorkflowService,
    fetchImpl,
    getBroadcastConnections,
    getConfig,
    getStatus,
    ingestService,
    intentRouterService,
    now,
    qaService,
    readConnectorState,
    startBackgroundJob,
    wikiRepositoryV2
  } = input;
  const { claim: claimMessage } = createMessageClaimService({ cache: createCache({
    ttlMs: CLAIMED_MESSAGE_TTL_MS,
    maxSize: CLAIMED_MESSAGE_MAX_SIZE,
    name: "feishu.claimedMessageIds"
  }) });
  const conversationStore = createFeishuConversationStore({ now, cwd });
  const conversation = createFeishuConversationAccess(conversationStore);
  const readStateForChildConnectors = readConnectorState ? () => readConnectorState("feishu.child.read") : null;
  const companyLookupService = createFeishuCompanyLookupService({ wikiRepositoryV2, readConnectorState: readStateForChildConnectors });
  const { findCompanyRecordByName } = companyLookupService;
  let companyEntryFlowService = null;
  const sendFeishuTextMessage = (payload) => sendFeishuTextMessageWithClient({ ...payload, fetchImpl });
  const handleCompanyIntroQuery = (args) => companyEntryFlowService.handleCompanyIntroQuery(args);
  const handleCompanyFieldQuestion = (args) => companyEntryFlowService.handleCompanyFieldQuestion(args);
  const handleCompanyCreationConfirmation = (args) => companyEntryFlowService.handleCompanyCreationConfirmation(args);
  const entryDeliveryService = createFeishuEntryDeliveryService({
    audit,
    entryPdfService,
    fetchImpl,
    readConnectorState,
    sendFeishuTextMessage,
    setActiveConversation: conversation.setActiveConversation
  });
  const { notifyIngestCompletion, sendEntryPdfMessage } = entryDeliveryService;
  const materialIngestService = createFeishuMaterialIngestService({
    audit,
    crawlerService,
    fetchImpl,
    ingestService,
    notifyIngestCompletion,
    readConnectorState,
    startBackgroundJob,
    wikiRepositoryV2,
    getConfig
  });
  const { acceptIngest, buildIngestPayloadFromEvent, downloadFeishuFile } = materialIngestService;
  const reportFlowService = createFeishuReportFlowService({
    audit,
    clearPendingReportCreation: conversation.clearPendingReportCreation,
    getLastSelectionList: conversation.getLastSelectionList,
    getPendingReportCreation: conversation.getPendingReportCreation,
    ingestService,
    readConnectorState,
    sendEntryPdfMessage,
    sendFeishuTextMessage,
    setActiveConversation: conversation.setActiveConversation,
    setLastSelectionList: conversation.setLastSelectionList,
    setPendingReportCreation: conversation.setPendingReportCreation,
    startBackgroundJob,
    updatePendingReportCreation: conversation.updatePendingReportCreation
  });
  const { handlePendingReportCreationReply, handleReportSlashCommand } = reportFlowService;
  const sourceCommandFlowService = createFeishuSourceCommandFlowService({
    audit,
    entryWorkflowService,
    getActiveConversation: conversation.getActiveConversation,
    readConnectorState,
    sendFeishuTextMessage,
    setActiveConversation: conversation.setActiveConversation
  });
  const { handleRefSlashCommand, handleSourceCommand } = sourceCommandFlowService;
  const selectionHandler = createFeishuSelectionHandler({
    appendAuditEvent,
    findCompanyRecordByName,
    getLastSelectionList: conversation.getLastSelectionList,
    rememberConversationMessage: conversation.rememberConversationMessage,
    sendFeishuTextMessage,
    setLastSelectionList: conversation.setLastSelectionList,
    handleCompanyIntroQuery
  });
  const qaFlowService = createFeishuQaFlowService({
    audit,
    getActiveConversation: conversation.getActiveConversation,
    getRecentConversationHistory: conversation.getRecentConversationHistory,
    qaService,
    rememberConversationMessage: conversation.rememberConversationMessage,
    selectionHandler,
    sendFeishuTextMessage,
    startBackgroundJob
  });
  const { handleActiveCompanyQuestion, handleGlobalQuestion, handleMissingActiveCompanyPrompt } = qaFlowService;
  const pendingMaterialFlowService = createFeishuPendingMaterialFlowService({
    acceptIngest,
    audit,
    buildIngestPayloadFromEvent,
    clearPendingMaterialIngest: conversation.clearPendingMaterialIngest,
    getActiveConversation: conversation.getActiveConversation,
    getPendingCreation: conversation.getPendingCreation,
    getPendingMaterialIngest: conversation.getPendingMaterialIngest,
    handleActiveCompanyQuestion,
    handleCompanyFieldQuestion,
    handleMissingActiveCompanyPrompt,
    intentRouterService,
    readConnectorState,
    sendFeishuTextMessage,
    setPendingMaterialIngest: conversation.setPendingMaterialIngest,
    updatePendingMaterialIngest: conversation.updatePendingMaterialIngest
  });
  const { handlePendingMaterialCompanyPrompt, handlePendingMaterialCompanySelection, resolvePendingConfirmationIntent } = pendingMaterialFlowService;
  companyEntryFlowService = createFeishuCompanyEntryFlowService({
    audit,
    clearPendingCreation: conversation.clearPendingCreation,
    entryWorkflowService,
    getActiveConversation: conversation.getActiveConversation,
    getPendingCreation: conversation.getPendingCreation,
    handleActiveCompanyQuestion,
    ingestService,
    qaService,
    readConnectorState,
    resolvePendingConfirmationIntent,
    sendEntryPdfMessage,
    sendFeishuTextMessage,
    setActiveConversation: conversation.setActiveConversation,
    setPendingCreation: conversation.setPendingCreation,
    startBackgroundJob
  });
  const {
    handleMeetingSumSlashCommand,
    handleResearchSlashCommand,
    meetingPrepConnector,
    meetingSumConnector
  } = createFeishuMeetingResearchConnectors({
    ...input,
    conversation,
    downloadFeishuFile,
    sendFeishuTextMessage
  });
  const slashCommandFlowService = createFeishuSlashCommandFlowService({
    audit,
    handleCompanyIntroQuery,
    handleRefSlashCommand,
    handleReportSlashCommand,
    handleResearchSlashCommand,
    handleMeetingSumSlashCommand,
    handleSourceCommand,
    sendFeishuTextMessage
  });
  const qaRouter = createFeishuQaRouter({
    intentRouterService,
    appendAuditEvent,
    getActiveConversation: conversation.getActiveConversation,
    getPendingCreation: conversation.getPendingCreation,
    getPendingMaterialIngest: conversation.getPendingMaterialIngest,
    getPendingReportCreation: conversation.getPendingReportCreation,
    setPendingCreation: conversation.setPendingCreation,
    resolveCompanyFieldQuestion: (event) => resolveCompanyFieldQuestion({ event, readConnectorState }),
    extractCompanyQueryCommand,
    extractLocalCompanyLookupText,
    findCompanyRecordByName,
    isPlainQuestionForActiveCompany,
    isQuestionLikeText,
    isPlainUnsupportedChatText,
    looksLikeFinancingRadarQuestion,
    isAssistantMetaQuestion,
    isGreetingText,
    hasIncomingMaterialEvent,
    actions: {
      acceptIngest,
      buildIngestPayloadFromEvent,
      handleActiveCompanyQuestion,
      handleCompanyCreationConfirmation,
      handleCompanyFieldQuestion,
      handleCompanyIntroQuery,
      handleGlobalQuestion,
      handleMissingActiveCompanyPrompt,
      handlePendingMaterialCompanyPrompt
    }
  });
  const feishuIntentRouter = createFeishuIntentRouter({
    getPendingCreation: conversation.getPendingCreation,
    getPendingReportCreation: conversation.getPendingReportCreation,
    handleActiveGraph: ({ event, config, transport }) => qaRouter.handle({ event, config, transport }),
    handleCompanyCreationConfirmation,
    handleGlobalSlashCommand: ({ event, config, transport }) => slashCommandFlowService.handleGlobalSlashCommand({ event, config, transport }),
    handlePendingMeetingPrepReply: meetingPrepConnector.handlePendingMeetingPrepReply,
    handlePendingMeetingSumReply: meetingSumConnector.handlePendingMeetingSumReply,
    handlePendingMaterialCompanySelection,
    handlePendingReportCreationReply,
    handleSourceCommand,
    selectionHandler
  });
  const messageSender = createFeishuMessageSender({
    appendAuditEvent,
    audit,
    fetchImpl,
    findCompanyEntry,
    findCompanyRecordByName,
    getBroadcastConnections,
    getConfig,
    getLastReceiveTarget: conversation.getLastReceiveTarget,
    getStatus,
    readConnectorState,
    setActiveConversation: conversation.setActiveConversation
  });
  const messageReceiver = createFeishuMessageReceiver({
    acceptIngest,
    audit,
    buildIngestPayloadFromEvent,
    claimMessage,
    getConfig,
    handleConversationalMessage: (event, config, transport) => feishuIntentRouter.handleConversationalMessage(event, config, transport),
    handlePendingMaterialCompanyPrompt,
    isConnectionTestText,
    normalizeFeishuEvent: require("./event-utils.js").normalizeFeishuEvent,
    rememberConversationMessage: conversation.rememberConversationMessage,
    rememberReceiveTarget: conversation.rememberReceiveTarget,
    verifyToken
  });
  return {
    buildIngestPayloadFromEvent,
    feishuIntentRouter,
    messageReceiver,
    messageSender,
    resumeMeetingPrepJob: meetingPrepConnector.resumeMeetingPrepJob,
    resumeMeetingSumJob: meetingSumConnector.resumeMeetingSumJob
  };
}
async function resolveCompanyFieldQuestion({ event, readConnectorState }) {
  if (!readConnectorState) return null;
  const text = String(event?.text || "").trim();
  if (!looksLikeCompanyFieldQuestion(event)) return null;
  const state = await readConnectorState("feishu.company_field.resolve", { textLength: text.length });
  const record = findCompanyMentionRecord(state, text);
  if (!record?.item?.title) return null;
  return { companyName: record.item.title, question: text, record };
}
module.exports = { createFeishuConnectorServices };
