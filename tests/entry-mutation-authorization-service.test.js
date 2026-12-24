"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPermissionService } = require("../auth/permission-service.js");
const {
  createEntryMutationAuthorizationService
} = require("../entry/entry-mutation-authorization-service.js");

const smokeEntry = {
  id: "entry_smoke_authorized",
  title: "Smoke Fixture authorized",
  type: "公司",
  status: "已发布",
  tags: ["公司", "smoke-fixture"],
  sourceIds: []
};

function createService(entries = []) {
  return createEntryMutationAuthorizationService({
    permissionService: createPermissionService(),
    readEntry: async (entryId) => entries.find((entry) => entry.id === entryId) || null
  });
}

test("entry mutation authorization lets admins manage formal entries and denies ordinary users", async () => {
  const service = createService();
  const admin = { username: "root", role: "admin" };
  const reader = { username: "reader", role: "user" };

  assert.equal((await service.authorizeCreate({ user: admin, payload: { entry: { id: "real" } } })).ok, true);
  assert.equal(service.authorizeManage({ user: admin }).actor, "root");
  assert.equal((await service.authorizeCreate({ user: reader, payload: { entry: smokeEntry } })).status, 403);
  assert.equal(service.authorizeManage({ user: reader }).ok, false);
});

test("entry mutation authorization confines smoke users to exact disposable fixtures", async () => {
  const service = createService([smokeEntry, {
    id: "entry_smoke_collision",
    title: "正式公司",
    type: "公司",
    tags: ["公司"]
  }]);
  const smoke = { username: "smoke-e2e", role: "smoke" };

  assert.equal((await service.authorizeCreate({ user: smoke, payload: { entry: smokeEntry } })).ok, true);
  assert.equal((await service.authorizeCreate({
    user: smoke,
    payload: { entry: { ...smokeEntry, title: "正式公司" } }
  })).ok, false);
  assert.equal((await service.authorizeUpdate({
    user: smoke,
    payload: { entryId: smokeEntry.id, patch: { summary: "updated" } }
  })).ok, true);
  assert.equal((await service.authorizeUpdate({
    user: smoke,
    payload: { entryId: smokeEntry.id, patch: { title: "Smoke Fixture renamed", summary: "updated" } }
  })).ok, true);
  assert.equal((await service.authorizeUpdate({
    user: smoke,
    payload: { entryId: smokeEntry.id, patch: { title: "renamed" } }
  })).ok, false);
  assert.equal((await service.authorizeDelete({
    user: smoke,
    payload: { entryId: smokeEntry.id }
  })).ok, true);
  assert.equal((await service.authorizeDelete({
    user: smoke,
    payload: { entryId: "entry_smoke_collision" }
  })).ok, false);
  assert.equal((await service.authorizeDelete({
    user: smoke,
    payload: { entryId: "entry_smoke_already_absent" }
  })).alreadyAbsent, true);
});

test("entry mutation authorization fails closed across every non-fixture mutation path", async () => {
  const service = createService([smokeEntry]);
  const reader = { username: "reader", role: "user" };
  const smoke = { username: "smoke-e2e", role: "smoke" };
  const adminById = { id: "system-id", role: "admin" };

  assert.equal((await service.authorizeUpdate({ user: reader, payload: {} })).requiredPermission, "entry.manage");
  assert.equal((await service.authorizeDelete({ user: reader, payload: {} })).requiredPermission, "entry.manage");
  assert.equal((await service.authorizeUpdate({
    user: smoke,
    payload: { entryId: "formal_entry", patch: { summary: "changed" } }
  })).ok, false);
  assert.equal((await service.authorizeUpdate({
    user: smoke,
    payload: { entryId: "entry_smoke_missing", patch: { summary: "changed" } }
  })).ok, false);
  assert.equal((await service.authorizeDelete({
    user: smoke,
    payload: { entryId: "formal_entry" }
  })).ok, false);
  assert.equal((await service.authorizeUpdate({ user: adminById, payload: {} })).actor, "system-id");
  assert.equal((await service.authorizeDelete({ user: adminById, payload: {} })).ok, true);
  assert.equal(createEntryMutationAuthorizationService().authorizeManage().actor, undefined);
});
