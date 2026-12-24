"use strict";

const { createMcpOAuthProvider } = require("../mcp/mcp-oauth-provider.js");
const { createMcpMemoryService } = require("../mcp/mcp-memory-service.js");
const { createMcpMemoryServer } = require("../mcp/mcp-memory-server.js");
const { createMcpOAuthRoutes } = require("../routes/mcp-oauth-routes.js");
const { createMcpRoutes } = require("../routes/mcp-routes.js");
const { createMcpResearchService } = require("../mcp/mcp-research-service.js");

function createMcpMemoryRuntime({ publicUrl, stores, authService, readBodyJson, logApi, appendAuditEvent, findRelated }) {
  if (!publicUrl) return null;
  const url = new URL(publicUrl);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("MCP_PUBLIC_URL must be an HTTPS origin (loopback HTTP allowed for development)");
  }
  if (!stores?.authorizationStore || !stores?.contentStore || !stores?.researchStore) return null;
  const { authorizationStore, contentStore, researchStore } = stores;
  const provider = createMcpOAuthProvider({ store: authorizationStore, publicUrl, listUsers: () => authService.listUsers(), appendAuditEvent });
  const service = createMcpMemoryService({ contentStore, publicUrl, appendAuditEvent });
  service.research = createMcpResearchService({
    store: researchStore, contentStore, memoryService: service,
    publicUrl, appendAuditEvent, findRelated
  });
  const oauthRoutes = createMcpOAuthRoutes({ provider, authService, publicUrl });
  const routes = createMcpRoutes({ readBodyJson, logApi, toolService: service, createServer: createMcpMemoryServer });
  const challenge = `Bearer resource_metadata="${new URL("/.well-known/oauth-protected-resource/mcp", publicUrl).href}", scope="wiki.read"`;
  return { provider, oauthRoutes, routes, challenge };
}

module.exports = { createMcpMemoryRuntime };
