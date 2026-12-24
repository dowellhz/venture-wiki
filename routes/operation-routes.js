"use strict";

const { PERMISSIONS } = require("../auth/permission-service.js");
const { SOURCE } = require("../operations/operation-run-adapters.js");

function createOperationRoutes({
  json,
  logApi = () => {},
  operationRunService,
  operationRunCommandService,
  permissionService,
  isAdminUser = () => false
} = {}) {
  async function handle(req, res, url, context = {}) {
    const command = readOperationCommand(url.pathname);
    if (req.method === "POST" && command?.action === "cancel") {
      logApi(req.method, "/api/operations/:id/cancel");
      if (!isAdminUser(context.currentUser || {})) {
        await json(res, { ok: false, error: "Forbidden" }, 403);
        return true;
      }
      if (typeof operationRunCommandService?.cancelRun !== "function") {
        await json(res, { ok: false, error: "运行命令服务不可用" }, 503);
        return true;
      }
      const result = await operationRunCommandService.cancelRun(command.id, {
        actor: context.currentUser?.username || "系统管理员"
      });
      if (result.ok !== false) operationRunService?.invalidate?.();
      await json(res, result, result.ok === false ? (result.statusCode || 503) : 200);
      return true;
    }
    if (req.method !== "GET") return false;
    if (url.pathname === "/api/operations") {
      logApi(req.method, url.pathname);
      if (typeof operationRunService?.listRuns !== "function") {
        await json(res, { ok: false, error: "运行查询服务不可用", unavailable: true }, 503);
        return true;
      }
      const allowedSources = allowedOperationSources({
        user: context.currentUser,
        permissionService,
        isAdminUser
      });
      const requestedSources = parseSources(url.searchParams);
      const sources = requestedSources.length
        ? requestedSources.filter((source) => allowedSources.includes(source))
        : allowedSources;
      const result = await operationRunService.listRuns({
        sources,
        limit: url.searchParams.get("limit"),
        state: url.searchParams.get("state") || url.searchParams.get("status"),
        outcome: url.searchParams.get("outcome"),
        allowCommands: isAdminUser(context.currentUser || {})
      });
      await json(res, result, result.ok === false ? (result.statusCode || 503) : 200);
      return true;
    }
    const id = readOperationId(url.pathname);
    if (!id) return false;
    logApi(req.method, "/api/operations/:id");
    if (typeof operationRunService?.getRun !== "function") {
      await json(res, { ok: false, error: "运行查询服务不可用", unavailable: true }, 503);
      return true;
    }
    const source = id.split(":", 1)[0];
    const allowedSources = allowedOperationSources({
      user: context.currentUser,
      permissionService,
      isAdminUser
    });
    if (!allowedSources.includes(source)) {
      await json(res, { ok: false, error: "运行记录不存在或无权访问" }, 404);
      return true;
    }
    const result = await operationRunService.getRun(id, {
      sources: allowedSources,
      allowCommands: isAdminUser(context.currentUser || {})
    });
    await json(res, result, result.ok === false ? (result.statusCode || 503) : 200);
    return true;
  }

  return { handle };
}

function allowedOperationSources({ user = {}, permissionService, isAdminUser = () => false } = {}) {
  const sources = [SOURCE.JOB];
  if (permissionService?.hasPermission?.(user, PERMISSIONS.DATA_REPAIR_READ)) {
    sources.push(SOURCE.WIKI_LINT);
  }
  if (permissionService?.hasPermission?.(user, PERMISSIONS.RADAR_READ)) {
    sources.push(SOURCE.FINANCING_RADAR);
    sources.push(SOURCE.US_COMPANY_RADAR);
  }
  if (isAdminUser(user)) {
    sources.push(SOURCE.BATCH_INGEST);
    sources.push(SOURCE.CONTENT_RELATION);
  }
  return sources;
}

function parseSources(searchParams = new URLSearchParams()) {
  return Array.from(new Set([
    ...searchParams.getAll("source"),
    ...String(searchParams.get("sources") || "").split(",")
  ].map((value) => String(value || "").trim()).filter(Boolean)));
}

function readOperationId(pathname) {
  const prefix = "/api/operations/";
  if (!String(pathname || "").startsWith(prefix)) return "";
  const raw = String(pathname).slice(prefix.length);
  if (!raw || raw.includes("/")) return "";
  try {
    const id = decodeURIComponent(raw);
    return id.includes("/") ? "" : id;
  } catch {
    return "";
  }
}

function readOperationCommand(pathname) {
  const prefix = "/api/operations/";
  const suffix = "/cancel";
  const value = String(pathname || "");
  if (!value.startsWith(prefix) || !value.endsWith(suffix)) return null;
  const raw = value.slice(prefix.length, -suffix.length);
  if (!raw || raw.includes("/")) return null;
  try {
    const id = decodeURIComponent(raw);
    return id && !id.includes("/") ? { id, action: "cancel" } : null;
  } catch {
    return null;
  }
}

module.exports = {
  allowedOperationSources,
  createOperationRoutes,
  readOperationCommand,
  readOperationId
};
