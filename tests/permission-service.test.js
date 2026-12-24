"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { PERMISSIONS, createPermissionService } = require("../auth/permission-service.js");
const { createRoutePermissionGuard } = require("../routes/route-permission-guard.js");

test("permission service exposes the explicit admin, user and system matrix", () => {
  const service = createPermissionService();

  assert.equal(service.hasPermission({ username: "reader", role: "user" }, PERMISSIONS.CONFIG_READ), true);
  assert.equal(service.hasPermission({ username: "reader", role: "user" }, PERMISSIONS.CONFIG_MANAGE), false);
  assert.equal(service.hasPermission({ username: "Admin", role: "user" }, PERMISSIONS.USER_MANAGE), false);
  assert.equal(service.hasPermission({ username: "admin" }, PERMISSIONS.USER_MANAGE), true);
  assert.equal(service.hasPermission({ username: "system-worker", role: "system" }, PERMISSIONS.DATA_REPAIR_MANAGE), true);
  assert.equal(service.hasPermission({ username: "system-worker", role: "system" }, PERMISSIONS.USER_MANAGE), false);
  assert.equal(service.hasPermission({ username: "reader", role: "user" }, PERMISSIONS.ENTRY_MANAGE), false);
  assert.equal(service.hasPermission({ username: "smoke-e2e", role: "smoke" }, PERMISSIONS.ENTRY_SMOKE_MANAGE), true);
  assert.equal(service.hasPermission({ username: "smoke-e2e", role: "smoke" }, PERMISSIONS.ENTRY_MANAGE), false);
  assert.equal(service.hasPermission({ username: "admin", role: "admin" }, PERMISSIONS.ENTRY_MANAGE), true);
  assert.equal(service.hasPermission({ role: "unknown" }, "unknown.permission"), false);
  assert.ok(service.listPermissions({ role: "smoke" }).includes(PERMISSIONS.ENTRY_SMOKE_MANAGE));
  assert.ok(service.getRoleMatrix().admin.includes(PERMISSIONS.USER_MANAGE));
});

test("route permission guard fails closed with a 403 contract", async () => {
  const writes = [];
  const guard = createRoutePermissionGuard({
    permissionService: createPermissionService(),
    json: async (_res, payload, status) => writes.push({ payload, status })
  });

  assert.equal(await guard.denyUnless({}, { role: "user" }, PERMISSIONS.SOURCE_ARCHIVE_READ), true);
  assert.deepEqual(writes, [{
    status: 403,
    payload: {
      ok: false,
      error: "权限不足",
      requiredPermission: PERMISSIONS.SOURCE_ARCHIVE_READ
    }
  }]);
});
