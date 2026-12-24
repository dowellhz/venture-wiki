"use strict";

const PERMISSIONS = Object.freeze({
  USER_MANAGE: "user.manage",
  CONFIG_READ: "config.read",
  CONFIG_MANAGE: "config.manage",
  DATA_REPAIR_READ: "data_repair.read",
  DATA_REPAIR_MANAGE: "data_repair.manage",
  RADAR_READ: "radar.read",
  RADAR_MANAGE: "radar.manage",
  SOURCE_ARCHIVE_READ: "source_archive.read",
  ENTRY_MANAGE: "entry.manage",
  ENTRY_SMOKE_MANAGE: "entry.smoke_manage"
});

const ALL_PERMISSIONS = Object.freeze(Object.values(PERMISSIONS));
const DEFAULT_ROLE_PERMISSIONS = Object.freeze({
  user: Object.freeze([
    PERMISSIONS.CONFIG_READ,
    PERMISSIONS.DATA_REPAIR_READ,
    PERMISSIONS.RADAR_READ
  ]),
  smoke: Object.freeze([
    PERMISSIONS.ENTRY_SMOKE_MANAGE
  ]),
  admin: ALL_PERMISSIONS,
  system: Object.freeze([
    PERMISSIONS.CONFIG_READ,
    PERMISSIONS.DATA_REPAIR_READ,
    PERMISSIONS.DATA_REPAIR_MANAGE,
    PERMISSIONS.RADAR_READ,
    PERMISSIONS.RADAR_MANAGE,
    PERMISSIONS.SOURCE_ARCHIVE_READ,
    PERMISSIONS.ENTRY_MANAGE
  ])
});

function createPermissionService({ rolePermissions = DEFAULT_ROLE_PERMISSIONS } = {}) {
  const matrix = normalizeRolePermissions(rolePermissions);

  function hasPermission(user = {}, permission = "") {
    const target = String(permission || "").trim();
    if (!target || !ALL_PERMISSIONS.includes(target)) return false;
    return matrix.get(resolveRole(user))?.has(target) === true;
  }

  function listPermissions(user = {}) {
    return Array.from(matrix.get(resolveRole(user)) || []);
  }

  function getRoleMatrix() {
    return Object.fromEntries(Array.from(matrix.entries()).map(([role, permissions]) => [
      role,
      Array.from(permissions)
    ]));
  }

  return {
    hasPermission,
    listPermissions,
    getRoleMatrix,
    resolveRole
  };
}

function resolveRole(user = {}) {
  const role = String(user?.role || "").trim().toLowerCase();
  if (role === "admin" || role === "system" || role === "smoke") return role;
  if (String(user?.username || "").trim() === "admin") return "admin";
  return "user";
}

function normalizeRolePermissions(rolePermissions = {}) {
  return new Map(["user", "smoke", "admin", "system"].map((role) => {
    const values = Array.isArray(rolePermissions?.[role]) ? rolePermissions[role] : [];
    return [role, new Set(values.filter((permission) => ALL_PERMISSIONS.includes(permission)))];
  }));
}

module.exports = {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  createPermissionService,
  resolveRole
};
