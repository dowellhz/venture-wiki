const { Annotation, END, START, StateGraph } = require("@langchain/langgraph");

function createFeishuQaRouter({
  intentRouterService = null,
  appendAuditEvent = async () => {},
  getActiveConversation,
  getPendingCreation,
  getPendingMaterialIngest,
  setPendingCreation,
  resolveCompanyFieldQuestion,
  extractCompanyQueryCommand,
  extractLocalCompanyLookupText,
  findCompanyRecordByName = null,
  isPlainQuestionForActiveCompany,
  isQuestionLikeText,
  isPlainUnsupportedChatText,
  looksLikeFinancingRadarQuestion,
  isAssistantMetaQuestion,
  isGreetingText,
  hasIncomingMaterialEvent,
  actions
}) {
  const graph = createFeishuMessageGraph();

  async function handle({ event, config, transport }) {
    const graphResult = await graph.invoke({
      event,
      config,
      transport,
      activeConversation: getActiveConversation(event),
      pending: {
        creation: Boolean(getPendingCreation(event)),
        material: Boolean(getPendingMaterialIngest(event))
      },
      intent: null,
      result: null
    });
    return graphResult.result || null;
  }

  function createFeishuMessageGraph() {
    const FeishuMessageState = Annotation.Root({
      event: Annotation({ reducer: (_previous, next) => next, default: () => null }),
      config: Annotation({ reducer: (_previous, next) => next, default: () => null }),
      transport: Annotation({ reducer: (_previous, next) => next, default: () => "" }),
      activeConversation: Annotation({ reducer: (_previous, next) => next || null, default: () => null }),
      pending: Annotation({ reducer: (_previous, next) => next || {}, default: () => ({}) }),
      intent: Annotation({ reducer: (_previous, next) => next || null, default: () => null }),
      result: Annotation({ reducer: (_previous, next) => next || null, default: () => null })
    });

    return new StateGraph(FeishuMessageState)
      .addNode("classify", classifyFeishuMessageNode)
      .addNode("execute", executeFeishuMessageNode)
      .addEdge(START, "classify")
      .addEdge("classify", "execute")
      .addEdge("execute", END)
      .compile();
  }

  async function classifyFeishuMessageNode(graphState) {
    const { event, transport, activeConversation, pending } = graphState;
    const guarded = await classifyFeishuIntentGuard(event);
    if (guarded) return { intent: guarded };
    const routed = await classifyFeishuIntent({ event, activeConversation, pending, transport });
    if (routed && routed.intent !== "unknown") return { intent: routed };
    return { intent: await classifyFeishuIntentDeterministically(event) };
  }

  async function executeFeishuMessageNode(graphState) {
    const { event, config, transport, intent } = graphState;
    const result = await executeFeishuIntent({ event, config, transport, intent });
    return { result };
  }

  async function classifyFeishuIntent({ event, activeConversation, pending, transport }) {
    if (!intentRouterService?.classifyMessage) return null;
    const context = getActiveConversation(event);
    const routed = await intentRouterService.classifyMessage({
      event,
      activeConversation: activeConversation || context,
      pending: pending || {}
    });
    if (!routed?.ok) return null;
    await appendAuditEvent("connector.feishu.intent.routed", {
      actor: event.senderName || event.senderId || "飞书",
      messageId: event.messageId,
      transport,
      intent: routed.intent,
      confidence: routed.confidence,
      companyName: routed.companyName || ""
    });
    return routed;
  }

  async function classifyFeishuIntentGuard(event) {
    return classifyFeishuIntentLocally(event, {
      source: "deterministic-guard",
      includeFallbacks: false
    });
  }

  async function classifyFeishuIntentDeterministically(event) {
    return classifyFeishuIntentLocally(event, {
      source: "deterministic",
      includeFallbacks: true
    });
  }

  async function classifyFeishuIntentLocally(event, { source, includeFallbacks }) {
    const explicitFieldQuestion = await resolveCompanyFieldQuestion(event);
    if (explicitFieldQuestion) {
      return {
        ok: true,
        source,
        intent: "company_field_question",
        companyName: explicitFieldQuestion.companyName,
        question: explicitFieldQuestion.question,
        record: explicitFieldQuestion.record,
        confidence: 1
      };
    }
    const explicitCompanyName = extractCompanyQueryCommand(event);
    const localLookupText = extractLocalCompanyLookupText(event);
    if (findCompanyRecordByName && localLookupText) {
      const localRecord = await findCompanyRecordByName({ companyName: localLookupText });
      if (localRecord) {
        return { ok: true, source, intent: "company_lookup", companyName: localLookupText, record: localRecord, confidence: 1 };
      }
    }
    if (explicitCompanyName) {
      return { ok: true, source, intent: "company_lookup", companyName: explicitCompanyName, confidence: 1 };
    }
    if (looksLikeFinancingRadarQuestion(event.text)) {
      return { ok: true, source, intent: "global_question", question: event.text, label: "融资雷达", confidence: 0.95 };
    }
    if (isAssistantMetaQuestion(event.text) || isGreetingText(event.text)) {
      return { ok: true, source, intent: "global_question", question: event.text, label: "Wiki机器人", confidence: 0.9 };
    }
    if (!includeFallbacks) return null;
    if (getActiveConversation(event) && isPlainQuestionForActiveCompany(event) && isQuestionLikeText(event.text)) {
      return { ok: true, source, intent: "active_company_question", question: event.text, confidence: 0.9 };
    }
    if (isPlainQuestionForActiveCompany(event)) {
      return { ok: true, source, intent: "active_company_question", question: event.text, confidence: 0.75 };
    }
    if (isPlainUnsupportedChatText(event) && isQuestionLikeText(event.text)) {
      return { ok: true, source, intent: "global_question", question: event.text, label: "全局", confidence: 0.7 };
    }
    if (isPlainUnsupportedChatText(event)) {
      return { ok: true, source, intent: "missing_active_company", question: event.text, confidence: 0.8 };
    }
    return { ok: true, source, intent: "unknown", confidence: 0 };
  }

  async function executeFeishuIntent({ event, config, transport, intent }) {
    if (!intent || intent.intent === "unknown") return null;
    const context = getActiveConversation(event);
    if (intent.intent === "confirm" && getPendingCreation(event)) {
      return actions.handleCompanyCreationConfirmation({ event, config, transport });
    }
    if (intent.intent === "company_lookup" && intent.companyName) {
      return actions.handleCompanyIntroQuery({ event, config, transport, companyName: intent.companyName, record: intent.record });
    }
    if (intent.intent === "company_field_question" && intent.companyName) {
      return actions.handleCompanyFieldQuestion({ event, config, transport, companyName: intent.companyName, question: intent.question || event.text, record: intent.record });
    }
    if (intent.intent === "active_company_question") {
      if (context?.entryId) {
        return actions.handleActiveCompanyQuestion({ event: { ...event, text: intent.question || event.text }, config, transport });
      }
      return actions.handleMissingActiveCompanyPrompt({ event: { ...event, text: intent.question || event.text }, config, transport });
    }
    if (intent.intent === "global_question") {
      return actions.handleGlobalQuestion({ event: { ...event, text: intent.question || event.text }, config, transport, label: intent.label || "全局" });
    }
    if (intent.intent === "create_company" && intent.companyName) {
      setPendingCreation(event, intent.companyName);
      return actions.handleCompanyCreationConfirmation({ event: { ...event, text: "确认" }, config, transport });
    }
    if (intent.intent === "ingest_material" && hasIncomingMaterialEvent(event) && intent.companyName) {
      const parsed = await actions.buildIngestPayloadFromEvent(event, config, { aiSuggestedCompanyName: intent.companyName });
      if (parsed.needsCompanySelection || parsed.needsCompanyConfirmation || !parsed.ok) {
        return actions.handlePendingMaterialCompanyPrompt({ event, config, transport, parsed, reason: parsed.error });
      }
      return actions.acceptIngest({ event, parsed, transport });
    }
    if (intent.intent === "missing_active_company") return actions.handleMissingActiveCompanyPrompt({ event, config, transport });
    return null;
  }

  return { handle };
}

module.exports = {
  createFeishuQaRouter
};
