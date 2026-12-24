"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const { fixture, authorize } = require("./helpers/mcp-oauth-fixture.js");

test("OAuth binds code to PKCE/client/redirect/resource and consumes it exactly once", async () => {
  const f = fixture();
  const a = await authorize(f.provider);
  const exchange = (client = a.client, verifier = a.verifier, redirect = a.client.redirect_uris[0], resource) => f.provider.exchangeAuthorizationCode(client, a.code, verifier, redirect, resource);
  await assert.rejects(exchange({ client_id: "other" }), /grant/i);
  await assert.rejects(exchange(a.client, "wrong"), /PKCE/);
  await assert.rejects(exchange(a.client, a.verifier, "https://evil.example"), /Redirect/);
  await assert.rejects(exchange(a.client, a.verifier, a.client.redirect_uris[0], new URL("https://other.example/mcp")), /resource/);
  const tokens = await exchange();
  assert.equal((await f.provider.verifyAccessToken(tokens.access_token)).extra.user.username, "alice");
  await assert.rejects(exchange(), /grant/i);
  await assert.rejects(f.provider.approve(a.request, { username: "alice" }, true), /expired/i);
  const serialized = JSON.stringify([...f.records.values()]);
  assert.equal(serialized.includes(tokens.access_token), false);
  assert.equal(serialized.includes(tokens.refresh_token), false);
});

test("OAuth refresh rotates atomically, expiry is enforced, and revocation invalidates the family", async () => {
  const f = fixture(); const a = await authorize(f.provider);
  const first = await f.provider.exchangeAuthorizationCode(a.client, a.code, a.verifier, a.client.redirect_uris[0]);
  f.advance(3600001);
  await assert.rejects(f.provider.verifyAccessToken(first.access_token), /token/i);
  const renewed = await f.provider.exchangeRefreshToken(a.client, first.refresh_token);
  await assert.rejects(f.provider.exchangeRefreshToken(a.client, first.refresh_token), /grant/i);
  await f.provider.revokeToken(a.client, { token: renewed.access_token });
  await assert.rejects(f.provider.verifyAccessToken(renewed.access_token), /token/i);
  await assert.rejects(f.provider.exchangeRefreshToken(a.client, renewed.refresh_token), /revoked/i);
});

test("OAuth rejects removed users and supports website-side revocation", async () => {
  const f = fixture(); const a = await authorize(f.provider);
  const tokens = await f.provider.exchangeAuthorizationCode(a.client, a.code, a.verifier, a.client.redirect_uris[0]);
  f.users[0].enabled = false;
  await assert.rejects(f.provider.verifyAccessToken(tokens.access_token), /account/i);
  f.users[0].enabled = true;
  await f.provider.revokeUser({ username: "alice" });
  await assert.rejects(f.provider.verifyAccessToken(tokens.access_token), /token/i);
});

test("OAuth rejects unsafe redirects and unsupported scopes and public clients persist no shared secret", async () => {
  const { provider } = fixture();
  await assert.rejects(provider.clientsStore.registerClient({ redirect_uris: ["http://evil.example/callback"] }), /HTTPS/);
  await assert.rejects(provider.clientsStore.registerClient({ redirect_uris: ["https://user:secret@evil.example/"] }), /HTTPS/);
  const client = await provider.clientsStore.registerClient({ client_secret: "must-not-persist", redirect_uris: ["https://chatgpt.com/connector_platform/oauth_redirect"] });
  assert.equal((await provider.clientsStore.getClient(client.client_id)).client_secret, undefined);
  await assert.rejects(provider.authorize(client, { scopes: ["wiki.write"] }, {}), /wiki.read/);
});

