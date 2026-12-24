"use strict";

const {
  handleRelationFeedbackRoute,
  readEntityRelationsPayload
} = require("./content-relation-route-support.js");

function createContentRelationRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  contentRelationService,
  relationFeedbackService = null,
  isAdminUser = () => false
} = {}) {
  const routeHandlers = createRouteHandlers({
    json,
    readBodyJson,
    contentRelationService,
    relationFeedbackService,
    isAdminUser
  });

  async function handle(req, res, url, context = {}) {
    if (await handleRelationFeedbackRoute({ req, res, url, context, json, logApi, readBodyJson, relationFeedbackService })) return true;
    const routeHandler = routeHandlers.get(`${req.method} ${url.pathname}`);
    if (!routeHandler) return false;
    logApi(req.method, url.pathname);
    await routeHandler({ req, res, url, context });
    return true;
  }

  return { handle };
}

function createRouteHandlers({
  json,
  readBodyJson,
  contentRelationService,
  relationFeedbackService,
  isAdminUser
}) {
  return new Map([
    ["GET /api/content-relations/entity", async ({ res, url, context }) => {
      if (!contentRelationService?.getEntityRelations) {
        await json(res, { ok: false, error: "内容关系服务未启用", outgoing: [], incoming: [] }, 503);
        return;
      }
      await json(res, await readEntityRelationsPayload({
        url, context, contentRelationService, relationFeedbackService, isAdminUser
      }));
    }],
    ["GET /api/content-relations/report-matches", async ({ res, url }) => {
      if (!contentRelationService?.findReportEntriesByConcept) {
        await json(res, { ok: false, error: "内容关系查询服务未启用", entryIds: [] }, 503);
        return;
      }
      await json(res, await contentRelationService.findReportEntriesByConcept({
        nodeType: url.searchParams.get("nodeType"),
        key: url.searchParams.get("key"),
        label: url.searchParams.get("label"),
        limit: url.searchParams.get("limit") || 500
      }));
    }],
    ["GET /api/content-relations/metrics", async ({ res, context }) => {
      if (!canReadRelationMetrics(context.currentUser || {}, isAdminUser)) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return;
      }
      await json(res, {
        ok: true,
        metrics: await contentRelationService?.getQueryMetrics?.() || { operations: {} }
      });
    }],
    ["GET /api/content-relations/quality", async ({ res, context }) => {
      if (!isAdminUser(context.currentUser || {})) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return;
      }
      if (!contentRelationService?.getQualitySnapshot) {
        await json(res, { ok: false, error: "关系质量服务未启用" }, 503);
        return;
      }
      await json(res, await contentRelationService.getQualitySnapshot());
    }],
    ["GET /api/content-relations/canary", async ({ res, url, context }) => {
      if (!isAdminUser(context.currentUser || {})) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return;
      }
      if (!contentRelationService?.previewConnectionCanary) {
        await json(res, { ok: false, error: "内容连接灰度预览服务未启用" }, 503);
        return;
      }
      await json(res, await contentRelationService.previewConnectionCanary({
        limit: url.searchParams.get("limit") || 5,
        recentDays: url.searchParams.get("recentDays") || 30,
        scope: url.searchParams.get("scope") || "recent_industry"
      }));
    }],
    ["POST /api/content-relations/rebuild", async ({ req, res, context }) => {
      if (!isAdminUser(context.currentUser || {})) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return;
      }
      const payload = await readBodyJson(req);
      const rebuild = resolveRelationRebuild(contentRelationService, payload.mode);
      if (rebuild.error) {
        await json(res, { ok: false, error: rebuild.error }, rebuild.statusCode);
        return;
      }
      await json(res, await rebuild.handler(payload.entryId, {
        actor: payload.actor || context.currentUser?.username || "当前用户",
        ...(rebuild.mode === "connections" ? { force: true } : {})
      }));
    }],
    ["POST /api/content-relations/sources/status", async ({ req, res, context }) => {
      if (!isAdminUser(context.currentUser || {})) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return;
      }
      const payload = await readBodyJson(req);
      const action = String(payload.action || "").trim();
      const handler = action === "invalidate"
        ? contentRelationService?.invalidateSource
        : action === "restore" ? contentRelationService?.restoreSource : null;
      if (!handler) {
        await json(res, { ok: false, error: "不支持的来源状态动作" }, 400);
        return;
      }
      await json(res, await handler(payload.sourceId));
    }],
    ["POST /api/content-relations/extract", async ({ req, res, context }) => {
      if (!isAdminUser(context.currentUser || {})) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return;
      }
      if (!contentRelationService?.extractEntry) {
        await json(res, { ok: false, error: "内容关系抽取服务未启用" }, 503);
        return;
      }
      const payload = await readBodyJson(req);
      await json(res, await contentRelationService.extractEntry(payload.entryId, {
        actor: payload.actor || context.currentUser?.username || "当前用户"
      }));
    }],
    ["GET /api/content-relations/candidates", async ({ res, url, context }) => {
      if (!isAdminUser(context.currentUser || {})) {
        await json(res, { ok: false, error: "需要管理员权限", candidates: [] }, 403);
        return;
      }
      if (!contentRelationService?.listCandidates) {
        await json(res, { ok: false, error: "内容关系候选服务未启用", candidates: [] }, 503);
        return;
      }
      await json(res, await contentRelationService.listCandidates({
        status: url.searchParams.get("status") || "pending",
        ownerType: url.searchParams.get("ownerType") || "",
        ownerId: url.searchParams.get("ownerId") || "",
        projectorKey: url.searchParams.get("projectorKey") || "",
        limit: url.searchParams.get("limit") || 50
      }));
    }],
    ["POST /api/content-relations/candidates/review", async ({ req, res, context }) => {
      if (!isAdminUser(context.currentUser || {})) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return;
      }
      if (!contentRelationService?.reviewCandidate) {
        await json(res, { ok: false, error: "内容关系候选服务未启用" }, 503);
        return;
      }
      const payload = await readBodyJson(req);
      const action = String(payload.action || "").trim();
      if (!["confirm", "reject", "revoke"].includes(action)) {
        await json(res, { ok: false, error: "不支持的候选审核动作" }, 400);
        return;
      }
      await json(res, await contentRelationService.reviewCandidate(payload.candidateId, action, {
        actor: payload.actor || context.currentUser?.username || "当前用户"
      }));
    }]
  ]);
}

function canReadRelationMetrics(user, isAdminUser) {
  return isAdminUser(user) || String(user?.role || "").trim() === "system";
}

function resolveRelationRebuild(contentRelationService, mode = "") {
  const normalizedMode = String(mode || "authoritative").trim().toLowerCase();
  const method = {
    authoritative: "projectEntry",
    extraction: "extractEntry",
    connections: "enqueueEntryConnections"
  }[normalizedMode];
  if (!method) {
    return {
      error: "不支持的关系重建模式",
      statusCode: 400
    };
  }
  const handler = contentRelationService?.[method];
  if (typeof handler !== "function") {
    return {
      error: "内容关系服务未启用",
      statusCode: 503
    };
  }
  return { handler, mode: normalizedMode };
}

module.exports = {
  canReadRelationMetrics,
  createContentRelationRoutes,
  resolveRelationRebuild
};
