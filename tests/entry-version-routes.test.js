"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryVersionRoutes } = require("../routes/entry-version-routes.js");

test("entry update maps report quality rejection to HTTP 422", async () => {
  const responses = [];
  const routes = createEntryVersionRoutes({
    json: async (_res, payload, status) => responses.push({ payload, status }),
    logApi: () => {},
    readBodyJson: async () => ({ entryId: "industry_1" }),
    isAdminUser: () => false,
    entryMutationAuthorization: {
      authorizeUpdate: async () => ({ ok: true, actor: "admin" })
    },
    entryVersionApiService: {
      updateEntry: async () => ({
        ok: false,
        code: "REPORT_QUALITY_REJECTED",
        error: "行业研究报告质量不足：缺少尽调栏目：技术证据矩阵"
      })
    }
  });

  const handled = await routes.handle(
    { method: "POST" },
    {},
    new URL("http://localhost/api/entries/update")
  );

  assert.equal(handled, true);
  assert.equal(responses[0].status, 422);
  assert.match(responses[0].payload.error, /技术证据矩阵/);
});

test("entry update keeps ordinary Result failures on the existing HTTP contract", async () => {
  const responses = [];
  const routes = createEntryVersionRoutes({
    json: async (_res, payload, status) => responses.push({ payload, status }),
    logApi: () => {},
    readBodyJson: async () => ({ entryId: "missing" }),
    isAdminUser: () => false,
    entryMutationAuthorization: {
      authorizeUpdate: async () => ({ ok: true, actor: "admin" })
    },
    entryVersionApiService: {
      updateEntry: async () => ({ ok: false, error: "Entry not found" })
    }
  });

  await routes.handle(
    { method: "POST" },
    {},
    new URL("http://localhost/api/entries/update")
  );

  assert.equal(responses[0].status, 200);
});

test("entry mutation routes deny ordinary users and derive actor from authorization", async () => {
  const responses = [];
  const updates = [];
  const routes = createEntryVersionRoutes({
    json: async (_res, payload, status) => responses.push({ payload, status }),
    logApi: () => {},
    readBodyJson: async () => ({ entryId: "entry_1", actor: "forged", patch: { summary: "new" } }),
    isAdminUser: () => false,
    entryMutationAuthorization: {
      authorizeUpdate: async ({ user }) => user.role === "admin"
        ? { ok: true, actor: user.username }
        : { ok: false, status: 403, error: "没有条目写入权限" }
    },
    entryVersionApiService: {
      updateEntry: async (payload) => {
        updates.push(payload);
        return { ok: true };
      }
    }
  });
  const url = new URL("http://localhost/api/entries/update");

  await routes.handle({ method: "POST" }, {}, url, {
    currentUser: { username: "reader", role: "user" }
  });
  await routes.handle({ method: "POST" }, {}, url, {
    currentUser: { username: "root", role: "admin" }
  });

  assert.equal(responses[0].status, 403);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].actor, "root");
});
