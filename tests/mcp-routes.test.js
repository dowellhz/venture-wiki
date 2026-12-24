"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createMcpRoutes } = require("../routes/mcp-routes.js");
const { createMockResponse } = require("./helpers/http.js");

test("stateless Streamable HTTP MCP route connects, handles, and closes per request", async () => {
  const calls = [];
  const server = {
    connect: async (transport) => calls.push(["connect", transport]),
    close: async () => calls.push(["server.close"])
  };
  const transport = {
    handleRequest: async (req, res, body) => {
      calls.push(["handle", req.method, body]);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }));
    },
    close: async () => calls.push(["transport.close"])
  };
  const routes = createMcpRoutes({
    readBodyJson: async () => ({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    toolService: { marker: true },
    createServer: ({ toolService }) => {
      assert.equal(toolService.marker, true);
      return server;
    },
    createTransport: () => transport
  });
  const res = createMockResponse();

  const handled = await routes.handle(
    { method: "POST", headers: {} },
    res,
    new URL("http://localhost/mcp")
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [
    ["connect", transport],
    ["handle", "POST", { jsonrpc: "2.0", id: 1, method: "initialize" }],
    ["transport.close"],
    ["server.close"]
  ]);
});

test("MCP route rejects unsupported HTTP methods with JSON-RPC error", async () => {
  const routes = createMcpRoutes({
    readBodyJson: async () => ({}),
    toolService: {},
    createServer: () => {
      throw new Error("server must not be created");
    }
  });
  const res = createMockResponse();

  await routes.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/mcp"));

  assert.equal(res.statusCode, 405);
  assert.equal(JSON.parse(res.body).error.code, -32000);
});
