"use strict";

const { randomBytes, createHash } = require("node:crypto");
const { InvalidGrantError, InvalidTokenError, InvalidScopeError, InvalidRequestError, InvalidClientMetadataError } = require("@modelcontextprotocol/sdk/server/auth/errors.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

const SCOPE = "wiki.read";
const HOUR = 3600000;
const MONTH = 30 * 24 * HOUR;
const hash = value => createHash("sha256").update(String(value)).digest("hex");

function createMcpOAuthProvider({ store, publicUrl, listUsers, appendAuditEvent, now = Date.now, randomToken = () => randomBytes(32).toString("base64url") }) {
  const resource = new URL("/mcp", publicUrl).href;
  const audit = createAuditRecorder(appendAuditEvent || (async () => {}));
  const record = (kind, token, data, expiresAt) => ({ kind, key: hash(token), data, expiresAt });
  const read = (kind, token) => store.get(kind, hash(token));
  function assertResource(value) {
    if (value && String(value) !== resource) throw new InvalidRequestError("Invalid resource");
  }
  function assertScopes(scopes = []) {
    if (scopes.some(scope => scope !== SCOPE && scope !== "offline_access")) throw new InvalidScopeError("Only wiki.read and offline_access are supported");
  }
  async function userFor(username) {
    const user = (await listUsers()).find(item => item.username === username && item.enabled !== false && item.role !== "smoke");
    if (!user) throw new InvalidTokenError("Website account unavailable");
    return user;
  }
  async function owned(kind, token, client) {
    const data = await read(kind, token);
    if (!data || data.clientId !== client.client_id) throw new InvalidGrantError("Invalid or expired grant");
    return data;
  }
  const clientsStore = {
    getClient: id => read("client", id),
    async registerClient(client) {
      if (!client.redirect_uris?.length || client.redirect_uris.length > 10) throw new InvalidClientMetadataError("Provide 1–10 redirect URIs");
      for (const redirect of client.redirect_uris) {
        const url = new URL(redirect);
        if (url.username || url.password || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) {
          throw new InvalidClientMetadataError("Redirect URI must use HTTPS or loopback HTTP");
        }
      }
      // Public PKCE clients do not need a stored shared client secret.
      const { client_secret, client_secret_expires_at, ...metadata } = client;
      const registered = { ...metadata, client_id: client.client_id || randomToken(), token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: `${SCOPE} offline_access` };
      await store.put(record("client", registered.client_id, registered, now() + 90 * 24 * HOUR));
      return registered;
    }
  };
  async function authorize(client, params, res) {
    assertResource(params.resource);
    assertScopes(params.scopes);
    const request = randomToken();
    await store.put(record("pending", request, {
      clientId: client.client_id, clientName: String(client.client_name || "MCP client").slice(0, 150),
      redirectUri: params.redirectUri, state: params.state || "", codeChallenge: params.codeChallenge,
      scopes: [SCOPE, "offline_access"], resource
    }, now() + 10 * 60000));
    res.redirect(new URL(`/mcp/consent?request=${encodeURIComponent(request)}`, publicUrl).href);
  }
  async function approve(request, user, allow) {
    const pending = await read("pending", request);
    if (!pending) throw new InvalidGrantError("Authorization request expired; reconnect from your client");
    if (allow) await userFor(user.username);
    const target = new URL(pending.redirectUri);
    if (pending.state) target.searchParams.set("state", pending.state);
    const code = randomToken();
    const replacements = allow ? [record("code", code, { ...pending, username: user.username }, now() + 60000)] : [];
    if (!await store.consume("pending", hash(request), replacements)) throw new InvalidGrantError("Authorization request already used");
    target.searchParams.set(allow ? "code" : "error", allow ? code : "access_denied");
    await audit.record("mcp.oauth.consent", { actor: user?.username || "anonymous", clientId: pending.clientId, approved: allow });
    return target.href;
  }
  async function challengeForAuthorizationCode(client, code) {
    return (await owned("code", code, client)).codeChallenge;
  }
  async function exchangeAuthorizationCode(client, code, verifier, redirectUri, target) {
    const data = await owned("code", code, client);
    assertResource(target);
    // The SDK verifies PKCE before calling this method and omits the verifier.
    // Check it here too when an adapter explicitly passes one.
    if (redirectUri !== data.redirectUri || (verifier !== undefined && createHash("sha256").update(verifier).digest("base64url") !== data.codeChallenge)) {
      throw new InvalidGrantError("Redirect URI or PKCE verifier mismatch");
    }
    await userFor(data.username);
    const grantId = randomToken();
    const grant = { clientId: data.clientId, username: data.username, resource, expiresAt: now() + MONTH };
    return issue("code", code, grantId, grant, [record("grant", grantId, grant, grant.expiresAt)]);
  }
  async function exchangeRefreshToken(client, token, scopes, target) {
    assertResource(target);
    assertScopes(scopes);
    const data = await owned("refresh", token, client);
    const grant = await read("grant", data.grantId);
    if (!grant || grant.clientId !== client.client_id) throw new InvalidGrantError("Grant revoked");
    await userFor(grant.username);
    return issue("refresh", token, data.grantId, grant);
  }
  async function issue(kind, token, grantId, grant, extra = []) {
    const access = randomToken();
    const refresh = randomToken();
    const expiresAt = Math.min(now() + HOUR, grant.expiresAt);
    const data = { clientId: grant.clientId, grantId, resource, expiresAt };
    const replacements = [...extra, record("access", access, data, expiresAt),
      record("refresh", refresh, { ...data, expiresAt: grant.expiresAt }, grant.expiresAt)];
    if (!await store.consume(kind, hash(token), replacements)) throw new InvalidGrantError("Grant already used or expired");
    return { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: Math.max(1, Math.floor((expiresAt - now()) / 1000)), scope: `${SCOPE} offline_access` };
  }
  async function verifyAccessToken(token) {
    const data = await read("access", token);
    const grant = data && await read("grant", data.grantId);
    if (!grant || data.resource !== resource || grant.resource !== resource) throw new InvalidTokenError("Invalid or revoked token");
    const user = await userFor(grant.username);
    return { token, clientId: grant.clientId, scopes: [SCOPE], expiresAt: Math.floor(data.expiresAt / 1000), resource: new URL(resource), extra: { user } };
  }
  async function revokeToken(client, request) {
    const data = await read("access", request.token) || await read("refresh", request.token);
    if (data?.clientId === client.client_id) {
      await store.remove("grant", hash(data.grantId));
      await audit.record("mcp.oauth.revoked", { actor: client.client_id });
    }
  }
  async function revokeUser(user) {
    await store.revokeUser(user.username);
    await audit.record("mcp.oauth.user_revoked", { actor: user.username });
  }
  return { clientsStore, authorize, approve, revokeUser, pending: request => read("pending", request), challengeForAuthorizationCode,
    exchangeAuthorizationCode, exchangeRefreshToken, verifyAccessToken, revokeToken };
}

module.exports = { createMcpOAuthProvider, SCOPE };
