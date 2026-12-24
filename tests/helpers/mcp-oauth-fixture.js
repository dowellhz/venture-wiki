"use strict";
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createMcpOAuthProvider } = require("../../mcp/mcp-oauth-provider.js");
function fixture({ publicUrl = "https://wiki.example" } = {}) {
  let time = 1000000;
  const records = new Map();
  const users = [{ username: "alice", role: "user", enabled: true }];
  const store = {
    get: async (kind, key) => {
      const item = records.get(`${kind}:${key}`);
      return item && item.expiresAt > time ? item.data : null;
    },
    put: async row => records.set(`${row.kind}:${row.key}`, row),
    consume: async (kind, key, replacements) => {
      const data = await store.get(kind, key);
      if (!data || !records.delete(`${kind}:${key}`)) return null;
      for (const row of replacements) await store.put(row);
      return data;
    },
    remove: async (kind, key) => records.delete(`${kind}:${key}`),
    revokeUser: async username => {
      for (const [key, row] of records) if (row.kind === "grant" && row.data.username === username) records.delete(key);
    }
  };
  const provider = createMcpOAuthProvider({ store, publicUrl, listUsers: async () => users, now: () => time });
  return { provider, records, users, advance: ms => { time += ms; } };
}
async function authorize(provider) {
  const client = await provider.clientsStore.registerClient({ client_name: "Test", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
  const verifier = "a".repeat(64);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  let location;
  await provider.authorize(client, { redirectUri: client.redirect_uris[0], codeChallenge: challenge, state: "state-test", scopes: ["wiki.read"] }, { redirect: url => { location = url; } });
  const request = new URL(location).searchParams.get("request");
  const callback = new URL(await provider.approve(request, { username: "alice" }, true));
  assert.equal(callback.searchParams.get("state"), "state-test");
  return { client, verifier, code: callback.searchParams.get("code"), request };
}

module.exports = { fixture, authorize };
