"use strict";

const http = require("node:http");
const { renderSearchOpenMetrics } = require("./search-openmetrics-renderer.js");

function createChromiumSearchHttpServer({ searchService, autocompleteService = null, browserRuntime, runtimeSettings = null, adminToken = "", logger = null } = {}) {
  if (!searchService?.search) throw new TypeError("searchService.search is required");
  const startedAt = Date.now();
  return http.createServer(async (request, response) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.once("aborted", abort);
    response.once("close", abort);
    try {
      const body = ["POST", "PUT"].includes(request.method) ? await readJsonBody(request) : null;
      const result = await routeChromiumSearchRequest({
        method: request.method,
        url: request.url,
        searchService,
        autocompleteService,
        browserRuntime,
        runtimeSettings,
        adminToken,
        headers: request.headers,
        remoteAddress: request.socket?.remoteAddress || "",
        body,
        startedAt,
        signal: controller.signal
      });
      if (!response.destroyed) writeResponse(response, result);
    } catch (error) {
      if (error?.name !== "AbortError") logger?.error?.("Chromium search request failed", error);
      if (!response.destroyed) writeResponse(response, jsonResponse(error?.name === "AbortError" ? 499 : 500, { error: error?.name === "AbortError" ? "request aborted" : "internal search service error" }));
    } finally {
      request.removeListener("aborted", abort);
      response.removeListener("close", abort);
    }
  });
}

async function routeChromiumSearchRequest({ method = "GET", url = "/", searchService, autocompleteService = null, browserRuntime, runtimeSettings = null, adminToken = "", headers = {}, remoteAddress = "127.0.0.1", body = null, startedAt = Date.now(), signal = null } = {}) {
  const requestUrl = new URL(url || "/", "http://127.0.0.1");
  if (requestUrl.pathname === "/admin/config") {
    if (method !== "PUT") return jsonResponse(405, { error: "method not allowed" }, { Allow: "PUT" });
    if (!isAdminAuthorized({ adminToken, headers, remoteAddress })) return jsonResponse(403, { error: "admin authorization required" });
    if (!runtimeSettings?.update) return jsonResponse(503, { error: "runtime settings are unavailable" });
    return jsonResponse(200, { ok: true, settings: runtimeSettings.update(body || {}) });
  }
  const probeMatch = requestUrl.pathname.match(/^\/admin\/engines\/([^/]+)\/probe$/);
  if (probeMatch) {
    if (method !== "POST") return jsonResponse(405, { error: "method not allowed" }, { Allow: "POST" });
    if (!isAdminAuthorized({ adminToken, headers, remoteAddress })) return jsonResponse(403, { error: "admin authorization required" });
    if (!searchService?.probeEngine) return jsonResponse(503, { error: "engine probe is unavailable" });
    const result = await searchService.probeEngine(decodeURIComponent(probeMatch[1]), body || {});
    return jsonResponse(result.ok ? 200 : (result.status || 500), result);
  }
  if (method !== "GET" && method !== "HEAD") return jsonResponse(405, { error: "method not allowed" }, { Allow: "GET, HEAD" });
  const diagnostic = routeDiagnosticRequest({
    pathname: requestUrl.pathname, method, searchService, autocompleteService, browserRuntime,
    adminToken, headers, remoteAddress, startedAt
  });
  if (diagnostic) return diagnostic;
  if (requestUrl.pathname === "/autocomplete") {
    if (!autocompleteService?.suggest) return jsonResponse(503, { error: "autocomplete is unavailable" });
    const result = await autocompleteService.suggest({
      query: requestUrl.searchParams.get("q") || "",
      language: requestUrl.searchParams.get("language") || "en-US",
      providers: requestUrl.searchParams.get("providers") || "",
      signal
    });
    return jsonResponse(result.ok ? 200 : (result.status || 500), result.ok ? result : { error: result.error }, {}, method === "HEAD");
  }
  if (requestUrl.pathname !== "/search") return jsonResponse(404, { error: "not found" });
  const result = await searchService.search({
    query: requestUrl.searchParams.get("q") || "",
    language: requestUrl.searchParams.get("language") || "",
    categories: requestUrl.searchParams.get("categories") || "",
    engines: requestUrl.searchParams.get("engines") || "",
    pageNo: requestUrl.searchParams.get("pageno") || "1",
    timeRange: requestUrl.searchParams.get("time_range") || "",
    safeSearch: requestUrl.searchParams.get("safesearch") || "",
    limit: requestUrl.searchParams.get("results") || "10",
    signal
  });
  if (!result.ok) return jsonResponse(result.status || 500, { error: result.error, unresponsive_engines: result.failures || [] });
  if ((requestUrl.searchParams.get("format") || "json") === "html") {
    return htmlResponse(renderSearchHtml(result.payload), method === "HEAD");
  }
  return jsonResponse(result.status || 200, result.payload, {}, method === "HEAD");
}

function routeDiagnosticRequest({ pathname, method, searchService, autocompleteService, browserRuntime, adminToken, headers, remoteAddress, startedAt }) {
  if (pathname === "/health") {
    return jsonResponse(200, {
      ok: true, service: "chromium-search", uptimeMs: Math.max(0, Date.now() - startedAt),
      runtime: browserRuntime?.status?.() || {}, search: searchService.status?.() || {}
    }, {}, method === "HEAD");
  }
  if (pathname === "/stats") {
    return jsonResponse(200, {
      service: "chromium-search", runtime: browserRuntime?.status?.() || {},
      search: searchService.status?.() || {}, autocomplete: autocompleteService?.status?.() || null,
      metrics: searchService.stats?.() || { engines: {} }
    }, {}, method === "HEAD");
  }
  if (pathname !== "/metrics") return null;
  if (!isAdminAuthorized({ adminToken, headers, remoteAddress })) return jsonResponse(403, { error: "admin authorization required" });
  return textResponse(200, renderSearchOpenMetrics({
    ...(searchService.stats?.() || { engines: {} }),
    runtime: browserRuntime?.status?.() || {}, search: searchService.status?.() || {}
  }), { "Content-Type": "application/openmetrics-text; version=1.0.0; charset=utf-8" }, method === "HEAD");
}

function isAdminAuthorized({ adminToken = "", headers = {}, remoteAddress = "" } = {}) {
  const token = String(adminToken || "");
  if (token) return String(headers.authorization || "") === `Bearer ${token}`;
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(String(remoteAddress || ""));
}

async function readJsonBody(request, maxBytes = 65536) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("request body is too large");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function renderSearchHtml(payload = {}) {
  const items = (payload.results || []).map((item) => `<li><a href="${escapeHtml(item.url)}">${escapeHtml(item.title || item.url)}</a><p>${escapeHtml(item.content || "")}</p></li>`).join("");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${escapeHtml(payload.query || "搜索")}</title><body><h1>${escapeHtml(payload.query || "搜索")}</h1><ol>${items}</ol></body></html>`;
}

function jsonResponse(status, payload, headers = {}, empty = false) {
  return {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
    body: empty ? "" : JSON.stringify(payload)
  };
}

function htmlResponse(body, empty = false) {
  return { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, body: empty ? "" : body };
}

function textResponse(status, body, headers = {}, empty = false) {
  return { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers }, body: empty ? "" : body };
}

function writeResponse(response, result) {
  response.writeHead(result.status, result.headers);
  response.end(result.body);
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
}

module.exports = { createChromiumSearchHttpServer, routeChromiumSearchRequest, renderSearchHtml, isAdminAuthorized };
