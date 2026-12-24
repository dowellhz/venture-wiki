import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { withBrowserPage } from "./smoke-playwright-harness.mjs";
import { createMcpOAuthRoutes } from "../routes/mcp-oauth-routes.js";
import { fixture } from "../tests/helpers/mcp-oauth-fixture.js";
import { writeStdout } from "../shared/cli-output.js";

// Isolated browser integration: in-memory persistence and mock website credentials only.
let routes;
let origin;
const submissions = [];
const server = createServer((req, res) => {
  if (req.method === "POST" && req.url.startsWith("/mcp/")) submissions.push(req.headers.origin);
  routes.handle(req, res, new URL(req.url, origin)).then(handled => {
    if (!handled) { res.statusCode = 404; res.end(); }
  }).catch(() => { res.statusCode = 500; res.end(); });
});
const callbackReferrers = [];
const callbackServer = createServer((req, res) => {
  callbackReferrers.push(req.headers.referer);
  res.setHeader("Content-Type", "text/html");
  res.end("Callback received");
});
try {
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const { provider, users } = fixture({ publicUrl: origin });
  routes = createMcpOAuthRoutes({ provider, publicUrl: origin, authService: {
    currentUser: async req => req.headers.cookie?.includes("ew_session=valid") ? users[0] : null,
    login: async ({ username, password }) => username === "alice" && password === "test-only-password"
      ? { ok: true, user: users[0], cookie: "ew_session=valid; HttpOnly; SameSite=Lax; Path=/" } : { ok: false }
  } });
  await withBrowserPage({ baseUrl: origin, headless: true, timeoutMs: 10000 }, async (page, context) => {
    await new Promise((resolve, reject) => { callbackServer.once("error", reject); callbackServer.listen(0, "127.0.0.1", resolve); });
    const callback = `http://127.0.0.1:${callbackServer.address().port}/callback`;
    const registration = await context.request.post(`${origin}/register`, { data: {
      redirect_uris: [callback], client_name: "Browser regression", token_endpoint_auth_method: "none"
    } });
    assert.equal(registration.status(), 201);
    const client = await registration.json();
    const verifier = "v".repeat(64);
    async function openConsent(state) {
      const params = new URLSearchParams({ client_id: client.client_id, redirect_uri: callback, response_type: "code",
        code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"), state });
      const response = await page.goto(`${origin}/authorize?${params}`);
      assert.equal(response.status(), 200);
    }
    await openConsent("deny-test");
    await page.locator('button[value="deny"]').click();
    await page.waitForURL(`${callback}**`);
    assert.equal(new URL(page.url()).searchParams.get("error"), "access_denied");
    assert.equal(new URL(page.url()).searchParams.get("state"), "deny-test");
    await openConsent("allow-test");
    await page.locator('input[name="username"]').fill("alice");
    await page.locator('input[name="password"]').fill("test-only-password");
    await page.locator('button[value="allow"]').click();
    await page.waitForURL(`${callback}**`);
    const approved = new URL(page.url());
    assert.equal(approved.searchParams.get("state"), "allow-test");
    assert.ok(approved.searchParams.get("code"));
    assert.ok(callbackReferrers.length >= 2);
    assert.ok(callbackReferrers.every(value => value === undefined), "Cross-origin callbacks must not leak the consent URL");
    const tokenResponse = await context.request.post(`${origin}/token`, { form: {
      grant_type: "authorization_code", client_id: client.client_id, redirect_uri: callback,
      code: approved.searchParams.get("code"), code_verifier: verifier
    } });
    assert.equal(tokenResponse.status(), 200);
    const token = await tokenResponse.json();
    assert.equal((await provider.verifyAccessToken(token.access_token)).extra.user.username, "alice");
    await page.goto(`${origin}/mcp/connections`);
    const revoked = page.waitForResponse(response => response.url() === `${origin}/mcp/connections` && response.request().method() === "POST");
    await page.locator('button[type="submit"]').click();
    assert.equal((await revoked).status(), 200);
    await assert.rejects(provider.verifyAccessToken(token.access_token), /token/);
    assert.deepEqual(submissions, [origin, origin, origin], "The browser must supply same-origin POST headers without overrides");
    writeStdout("PASS: browser cancellation, login, authorization, PKCE exchange, revocation and callback referrer privacy");
  });
} finally {
  callbackServer.closeAllConnections();
  await new Promise(resolve => callbackServer.close(resolve));
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
