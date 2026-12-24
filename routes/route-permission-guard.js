"use strict";

function createRoutePermissionGuard({ permissionService, json } = {}) {
  async function denyUnless(res, user, permission) {
    if (permissionService?.hasPermission?.(user, permission)) return false;
    await json(res, {
      ok: false,
      error: "权限不足",
      requiredPermission: permission
    }, 403);
    return true;
  }

  return { denyUnless };
}

module.exports = { createRoutePermissionGuard };
