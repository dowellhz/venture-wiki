"use strict";

const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { createWikiMcpServer } = require("../mcp/mcp-server-factory.js");

function createMcpRoutes({
  readBodyJson,
  logApi = () => {},
  toolService,
  createServer = createWikiMcpServer,
  createTransport = () => new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  })
} = {}) {
  function matches(url) {
    return url.pathname === "/mcp";
  }

  async function handle(req, res, url, context = {}) {
    if (!matches(url)) return false;
    logApi(req.method, url.pathname);
    if (req.method !== "POST") {
      writeJsonRpcError(res, 405, -32000, "Method not allowed");
      return true;
    }
    let server;
    let transport;
    try {
      const body = await readBodyJson(req);
      server = createServer({ toolService, actor: context.currentUser?.username || "" });
      transport = createTransport();
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      if (!res.headersSent) {
        writeJsonRpcError(res, 500, -32603, error?.message || "Internal MCP error");
      }
    } finally {
      await transport?.close().catch(() => {});
      await server?.close().catch(() => {});
    }
    return true;
  }

  return { handle, matches };
}

function writeJsonRpcError(res, status, code, message) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify({
    jsonrpc: "2.0",
    error: { code, message },
    id: null
  }));
}

module.exports = {
  createMcpRoutes,
  writeJsonRpcError
};
