"use strict";

async function readEntityRelationsPayload({
  url,
  context,
  contentRelationService,
  relationFeedbackService,
  isAdminUser
} = {}) {
  const refType = url.searchParams.get("refType");
  const refId = url.searchParams.get("refId");
  const result = await contentRelationService.getEntityRelations({
    refType,
    refId,
    includeInactive: url.searchParams.get("includeInactive") === "true",
    includeEvidenceDetails: isAdminUser(context.currentUser || {}),
    limit: url.searchParams.get("limit") || 100,
    offset: url.searchParams.get("offset") || 0,
    groupLimit: url.searchParams.get("groupLimit") || 20,
    groupOffsets: {
      entity_fact: url.searchParams.get("entityFactOffset") || 0,
      related_content: url.searchParams.get("relatedContentOffset") || 0,
      incoming_content: url.searchParams.get("incomingContentOffset") || 0
    }
  });
  const feedback = relationFeedbackService?.list
    ? await relationFeedbackService.list({ ownerRefType: refType, ownerRefId: refId, limit: 200 })
    : [];
  return { ...result, feedback };
}

async function handleRelationFeedbackRoute({
  req,
  res,
  url,
  context,
  json,
  logApi,
  readBodyJson,
  relationFeedbackService
} = {}) {
  if (req.method !== "POST" || url.pathname !== "/api/content-relations/feedback") return false;
  logApi(req.method, url.pathname);
  if (!relationFeedbackService?.record) {
    await json(res, { ok: false, error: "关系反馈服务未启用" }, 503);
    return true;
  }
  const payload = await readBodyJson(req);
  await json(res, await relationFeedbackService.record({
    ...payload,
    actor: context.currentUser?.username || "当前用户"
  }));
  return true;
}

module.exports = {
  handleRelationFeedbackRoute,
  readEntityRelationsPayload
};
