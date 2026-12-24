const assert = require("node:assert/strict");
const test = require("node:test");
const { createAuthStateAccess } = require("../auth/auth-state-access.js");

test("postgres auth state reads do not touch file state when users exist", async () => {
  let fileReads = 0;
  const access = createAuthStateAccess({
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {
      readAuthState: async () => ({
        users: [{ username: "admin" }],
        authSessions: [{ tokenHash: "session-1" }],
        revision: 2
      })
    },
    stateStore: {
      readState: async () => {
        fileReads += 1;
        return { users: [{ username: "file-admin" }], authSessions: [] };
      },
      writeState: async () => {
        throw new Error("file state should not be written");
      }
    }
  });

  const state = await access.readAuthState();

  assert.equal(fileReads, 0);
  assert.equal(state.users[0].username, "admin");
  assert.equal(state.authSessions[0].tokenHash, "session-1");
});

test("postgres auth state remains authoritative when its user set is empty", async () => {
  let fileReads = 0;
  const access = createAuthStateAccess({
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {
      readAuthState: async () => ({ users: [], authSessions: [], revision: 1 })
    },
    stateStore: {
      readState: async () => {
        fileReads += 1;
        return {
          users: [{ username: "file-admin" }],
          authSessions: [{ tokenHash: "file-session" }]
        };
      },
      writeState: async () => {
        throw new Error("file state should not be written");
      }
    }
  });

  const state = await access.readAuthState();

  assert.equal(fileReads, 0);
  assert.deepEqual(state.users, []);
  assert.deepEqual(state.authSessions, []);
});

test("postgres auth state writes do not mirror full file state by default", async () => {
  const writes = [];
  const access = createAuthStateAccess({
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {
      readAuthState: async () => ({ users: [], authSessions: [], revision: 1 }),
      writeAuthState: async (state, options) => {
        writes.push([state, options]);
        return { ...state, revision: 2 };
      }
    },
    stateStore: {
      readState: async () => {
        throw new Error("file state should not be read");
      },
      writeState: async () => {
        throw new Error("file state should not be written");
      }
    }
  });

  const state = await access.writeAuthState({
    users: [{ username: "admin" }],
    authSessions: [{ tokenHash: "session-1" }]
  });

  assert.equal(writes.length, 1);
  assert.equal(writes[0][1].expectedRevision, 0);
  assert.equal(state.users[0].username, "admin");
  assert.equal(state.authSessions[0].tokenHash, "session-1");
});

test("postgres auth state refuses to clear existing users", async () => {
  const writes = [];
  const access = createAuthStateAccess({
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {
      readAuthState: async () => ({
        users: [{ username: "admin", passwordHash: "hash" }],
        authSessions: [],
        revision: 2
      }),
      writeAuthState: async (state, options) => writes.push([state, options])
    },
    stateStore: {
      readState: async () => ({ users: [], authSessions: [] }),
      writeState: async () => {
        throw new Error("file state should not be written");
      }
    }
  });

  await assert.rejects(
    () => access.writeAuthState({ users: [], authSessions: [] }),
    /Refusing to clear all auth users/
  );
  assert.deepEqual(writes, []);
});

test("postgres auth state mutation retries a revision conflict from a fresh snapshot", async () => {
  let revision = 1;
  let writes = 0;
  const access = createAuthStateAccess({
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {
      readAuthState: async () => ({ users: [], authSessions: [], revision }),
      writeAuthState: async (state, { expectedRevision }) => {
        writes += 1;
        if (writes === 1) {
          revision = 2;
          return { ok: false, code: "auth_revision_conflict", error: "conflict" };
        }
        assert.equal(expectedRevision, 2);
        revision = 3;
        return { ...state, revision };
      }
    }
  });

  const result = await access.mutateAuthState((state) => ({
    ...state,
    users: [{ username: "admin", passwordHash: "hash" }]
  }));

  assert.equal(writes, 2);
  assert.equal(result.revision, 3);
  assert.equal(result.users[0].username, "admin");
});

test("postgres auth state access fails closed without its dedicated repository", async () => {
  const access = createAuthStateAccess({
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: {},
    stateStore: {
      readState: async () => ({ users: [{ username: "file-admin" }] }),
      writeState: async () => {}
    }
  });

  await assert.rejects(() => access.readAuthState(), /readAuthState is required/);
  await assert.rejects(
    () => access.writeAuthState({ users: [], authSessions: [] }),
    /writeAuthState is required/
  );
});
