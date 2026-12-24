const assert = require("node:assert/strict");
const test = require("node:test");
const { resolveAuthStateWithFallback } = require("../auth/auth-state-resolver.js");

test("auth state resolver falls back to file users when postgres auth users are empty", () => {
  const resolved = resolveAuthStateWithFallback(
    { users: [], authSessions: [] },
    {
      users: [{ username: "admin", passwordHash: "hash" }],
      authSessions: [{ tokenHash: "session1" }]
    }
  );

  assert.deepEqual(resolved.users, [{ username: "admin", passwordHash: "hash" }]);
  assert.deepEqual(resolved.authSessions, [{ tokenHash: "session1" }]);
});

test("auth state resolver keeps postgres auth users authoritative when present", () => {
  const resolved = resolveAuthStateWithFallback(
    {
      users: [{ username: "admin", passwordHash: "postgres-hash" }],
      authSessions: []
    },
    {
      users: [{ username: "admin", passwordHash: "file-hash" }],
      authSessions: [{ tokenHash: "stale-file-session" }]
    }
  );

  assert.deepEqual(resolved.users, [{ username: "admin", passwordHash: "postgres-hash" }]);
  assert.deepEqual(resolved.authSessions, []);
});
