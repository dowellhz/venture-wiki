"use strict";
const { Result } = require("../../shared/result.js");
async function readMaintenanceState({ postgresStore, readLocalState, collection, dryRun }) {
  if (!["jobs", "sources", "entries"].includes(collection)) return Result.fail("维护集合不受支持", { code: "MAINTENANCE_STATE_INVALID" });
  const postgres = Boolean(postgresStore?.isEnabled?.());
  if (postgres && dryRun !== true) {
    return Result.fail("此维护脚本尚无逐记录条件更新与不可变对象保证，Postgres 模式仅允许 --dry-run", {
      code: "MAINTENANCE_CONDITIONAL_WRITES_REQUIRED" });
  }
  try {
    const state = postgres
      ? (typeof postgresStore.readMaintenanceStateSnapshot === "function"
          ? await postgresStore.readMaintenanceStateSnapshot({ collection })
          : { [collection]: await postgresStore.readMaintenanceCollection(collection) })
      : await readLocalState();
    if (!state || !Array.isArray(state[collection])) return Result.fail("权威维护数据缺失或不兼容", { code: "MAINTENANCE_STATE_INVALID" });
    return Result.ok({ state, source: postgres ? "postgres" : "file" });
  } catch (error) { return Result.fail(error, { code: "MAINTENANCE_STATE_READ_FAILED" }); }
}
module.exports = { readMaintenanceState };
