"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { IncomingMessage, ServerResponse } = require("node:http");
const { Duplex } = require("node:stream");
const { createHash } = require("node:crypto");
const { createMcpOAuthRoutes } = require("../routes/mcp-oauth-routes.js");
const { createMcpMemoryRuntime } = require("../server/server-mcp-memory-runtime.js");
const { fixture } = require("./helpers/mcp-oauth-fixture.js");

// Exercise native HTTP/Express request semantics without opening a network socket.
async function request(routes, path, { method = "GET", headers = {}, body = "" } = {}) {
  const chunks = [];
  const socket = new Duplex({ read() {}, write(chunk, _encoding, cb) { chunks.push(chunk); cb(); } });
  socket.remoteAddress = "127.0.0.1";
  const req = new IncomingMessage(socket);
  Object.assign(req, { complete: true, method, url: path, headers: { host: "wiki.example", ...headers, ...(body ? { "content-length": String(Buffer.byteLength(body)) } : {}) } });
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  if (body) req.push(body);
  req.push(null);
  const handled = await routes.handle(req, res, new URL(path, "https://wiki.example"));
  const wire = Buffer.concat(chunks).toString();
  socket.destroy();
  const text = wire.slice(wire.indexOf("\r\n\r\n") + 4);
  return { handled, status: res.statusCode, headers: res.getHeaders(), text, json: () => JSON.parse(text) };
}
function createRoutes() {
  const f = fixture();
  return { ...f, routes: createMcpOAuthRoutes({ publicUrl: "https://wiki.example", provider: f.provider, authService: {
    currentUser: async req => req.headers.cookie?.includes("ew_session=valid") ? f.users[0] : null,
    login: async input => input.username === "alice" && input.password === "correct"
      ? { ok: true, user: f.users[0], cookie: "ew_session=valid; HttpOnly; Secure" } : { ok: false }
  } }) };
}

test("OAuth discovery, registration, browser consent, PKCE exchange and revocation work through HTTP handlers", async () => {
  const { routes, provider } = createRoutes();
  const discovery = await request(routes, "/.well-known/oauth-protected-resource/mcp");
  assert.equal(discovery.json().resource, "https://wiki.example/mcp");
  const metadata = (await request(routes, "/.well-known/oauth-authorization-server")).json();
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  const registration = await request(routes, "/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], client_name: "Claude", token_endpoint_auth_method: "none" }) });
  assert.equal(registration.status, 201);
  const client = registration.json();
  const verifier = "v".repeat(64);
  const params = new URLSearchParams({ client_id: client.client_id, redirect_uri: client.redirect_uris[0], response_type: "code", code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"), scope: "wiki.read", state: "original-state", resource: "https://wiki.example/mcp" });
  const authorize = await request(routes, `/authorize?${params}`);
  assert.equal(authorize.status, 302);
  const location = new URL(authorize.headers.location);
  const page = await request(routes, location.pathname + location.search);
  assert.equal(page.status, 200);
  assert.equal(page.headers["referrer-policy"], "same-origin");
  assert.match(page.headers["content-security-policy"], /form-action 'self' https:\/\/claude\.ai;/);
  assert.match(page.text, /网站账号/);
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.text)[1];
  const body = new URLSearchParams({ csrf, request: location.searchParams.get("request"), username: "alice", password: "correct", decision: "allow" }).toString();
  const headers = { "content-type": "application/x-www-form-urlencoded", origin: "https://wiki.example", cookie: String(page.headers["set-cookie"]).split(";")[0] };
  const forbidden = await request(routes, "/mcp/consent", { method: "POST", headers: { ...headers, origin: "https://evil.example" }, body });
  assert.equal(forbidden.status, 403);
  for (const origin of ["null", undefined]) {
    assert.equal((await request(routes, "/mcp/consent", { method: "POST", headers: { ...headers, origin }, body })).status, 403);
  }
  assert.equal((await request(routes, "/mcp/consent", { method: "POST", headers: { ...headers, cookie: "" }, body })).status, 403);
  assert.equal((await request(routes, "/mcp/consent", { method: "POST", headers, body: body.replace(csrf, "x".repeat(43)) })).status, 403);
  const approved = await request(routes, "/mcp/consent", { method: "POST", headers, body });
  assert.equal(approved.status, 303);
  const callback = new URL(approved.headers.location);
  assert.equal(callback.searchParams.get("state"), "original-state");
  const tokenParams = new URLSearchParams({ grant_type: "authorization_code", code: callback.searchParams.get("code"), code_verifier: verifier, client_id: client.client_id, redirect_uri: client.redirect_uris[0], resource: "https://wiki.example/mcp" });
  const wrongParams = new URLSearchParams(tokenParams);
  wrongParams.set("code_verifier", "wrong".repeat(12));
  const wrong = await request(routes, "/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: wrongParams.toString() });
  assert.equal(wrong.status, 400);
  const token = await request(routes, "/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: tokenParams.toString() });
  assert.equal(token.status, 200, token.text);
  assert.equal((await provider.verifyAccessToken(token.json().access_token)).extra.user.username, "alice");
  const replay = await request(routes, "/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: tokenParams.toString() });
  assert.equal(replay.status, 400);
  const revoke = await request(routes, "/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: client.client_id, token: token.json().refresh_token }).toString() });
  assert.equal(revoke.status, 200);
  await assert.rejects(provider.verifyAccessToken(token.json().access_token), /token/);
});

test("MCP runtime is disabled without explicit origin and rejects unsafe origins before wiring services", () => {
  assert.equal(createMcpMemoryRuntime({}), null);
  const postgresWikiStore = { query() {}, withClient() {} };
  assert.throws(() => createMcpMemoryRuntime({ publicUrl: "http://wiki.example", postgresWikiStore }), /HTTPS/);
  assert.throws(() => createMcpMemoryRuntime({ publicUrl: "https://wiki.example/path", postgresWikiStore }), /origin/);
});

test("website authorization management requires login and CSRF, then revokes only the signed-in user", async () => {
  const { routes, provider } = createRoutes();
  const revoked = [];
  provider.revokeUser = async user => revoked.push(user.username);
  assert.equal((await request(routes, "/mcp/connections")).status, 401);
  const page = await request(routes, "/mcp/connections", { headers: { cookie: "ew_session=valid" } });
  assert.equal(page.headers["referrer-policy"], "same-origin");
  assert.match(page.headers["content-security-policy"], /form-action 'self';/);
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.text)[1];
  const headers = { "content-type": "application/x-www-form-urlencoded", origin: "https://wiki.example", cookie: `ew_session=valid; ${String(page.headers["set-cookie"]).split(";")[0]}` };
  assert.equal((await request(routes, "/mcp/connections", { method: "POST", headers, body: "csrf=wrong" })).status, 403);
  assert.equal((await request(routes, "/mcp/connections", { method: "POST", headers, body: new URLSearchParams({ csrf }).toString() })).status, 200);
  assert.deepEqual(revoked, ["alice"]);
});
