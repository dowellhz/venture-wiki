"use strict";

const { Result } = require("../shared/result.js");
const { PERMISSIONS } = require("../auth/permission-service.js");
const {
  SMOKE_FIXTURE_ID_PREFIX,
  isSmokeFixtureEntry,
  isValidSmokeFixtureCreation,
  isValidSmokeFixtureUpdate
} = require("../shared/transient-entry-policy.js");

function createEntryMutationAuthorizationService({
  permissionService,
  readEntry = async () => null
} = {}) {
  function can(user, permission) {
    return permissionService?.hasPermission?.(user, permission) === true;
  }

  function authorizeManage({ user = {} } = {}) {
    return can(user, PERMISSIONS.ENTRY_MANAGE)
      ? allowed(user)
      : denied(PERMISSIONS.ENTRY_MANAGE);
  }

  async function authorizeCreate({ user = {}, payload = {} } = {}) {
    if (can(user, PERMISSIONS.ENTRY_MANAGE)) return allowed(user);
    if (!can(user, PERMISSIONS.ENTRY_SMOKE_MANAGE)) {
      return denied(PERMISSIONS.ENTRY_MANAGE);
    }
    return isValidSmokeFixtureCreation(payload.entry)
      ? allowed(user, { scope: "smoke_fixture" })
      : denied(PERMISSIONS.ENTRY_SMOKE_MANAGE, "Smoke 账号只能创建严格标记的临时条目");
  }

  async function authorizeUpdate({ user = {}, payload = {} } = {}) {
    if (can(user, PERMISSIONS.ENTRY_MANAGE)) return allowed(user);
    if (!can(user, PERMISSIONS.ENTRY_SMOKE_MANAGE)) {
      return denied(PERMISSIONS.ENTRY_MANAGE);
    }
    const entry = await readSmokeEntry(payload.entryId);
    if (!entry || !isValidSmokeFixtureUpdate(entry, payload.patch)) {
      return denied(PERMISSIONS.ENTRY_SMOKE_MANAGE, "Smoke 账号只能安全更新临时条目");
    }
    return allowed(user, { scope: "smoke_fixture" });
  }

  async function authorizeDelete({ user = {}, payload = {} } = {}) {
    if (can(user, PERMISSIONS.ENTRY_MANAGE)) return allowed(user);
    if (!can(user, PERMISSIONS.ENTRY_SMOKE_MANAGE)) {
      return denied(PERMISSIONS.ENTRY_MANAGE);
    }
    const entryId = String(payload.entryId || "").trim();
    if (!entryId.startsWith(SMOKE_FIXTURE_ID_PREFIX)) {
      return denied(PERMISSIONS.ENTRY_SMOKE_MANAGE, "Smoke 账号只能删除临时条目");
    }
    const entry = await readEntry(entryId);
    if (entry && !isSmokeFixtureEntry(entry)) {
      return denied(PERMISSIONS.ENTRY_SMOKE_MANAGE, "目标条目不是可回收的 Smoke Fixture");
    }
    return allowed(user, { scope: "smoke_fixture", alreadyAbsent: !entry });
  }

  async function readSmokeEntry(entryId) {
    const id = String(entryId || "").trim();
    if (!id.startsWith(SMOKE_FIXTURE_ID_PREFIX)) return null;
    const entry = await readEntry(id);
    return isSmokeFixtureEntry(entry) ? entry : null;
  }

  return {
    authorizeCreate,
    authorizeDelete,
    authorizeManage,
    authorizeUpdate
  };
}

function allowed(user = {}, detail = {}) {
  return Result.ok({
    actor: String(user.username || user.id || "").trim() || "authenticated-user",
    ...detail
  });
}

function denied(requiredPermission, error = "没有条目写入权限") {
  return Result.fail(error, { status: 403, requiredPermission });
}

module.exports = {
  createEntryMutationAuthorizationService
};
