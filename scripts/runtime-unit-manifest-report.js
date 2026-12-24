"use strict";

const START_MARKER = "<!-- runtime-unit-as-built:start -->";
const END_MARKER = "<!-- runtime-unit-as-built:end -->";

function formatRuntimeUnitAsBuilt(units = []) {
  const rows = [...units]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((unit) => [
      unit.name,
      `${unit.contractVersion}/${unit.capabilityVersion}`,
      unit.requiredConfig.map((item) => `${item.name}${item.secret ? "(secret)" : ""}`).join("<br>"),
      unit.healthChecks.map((item) => `${item.name}:${item.capability}`).join("<br>"),
      unit.conflictsWith.join("<br>"),
      unit.compatibilityExit.rollbackOwner
    ].map(escapeCell));
  return [
    START_MARKER,
    "| 运行单元 | contract/capability | 必需配置 | readiness 检查 | 冲突 owner | 回滚 owner |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((cells) => `| ${cells.join(" | ")} |`),
    END_MARKER
  ].join("\n");
}

function replaceRuntimeUnitAsBuilt(document, generated) {
  const start = document.indexOf(START_MARKER);
  const end = document.indexOf(END_MARKER);
  if (start < 0 || end < start) throw new Error("runtime unit As-built markers are missing");
  return `${document.slice(0, start)}${generated}${document.slice(end + END_MARKER.length)}`;
}

function escapeCell(value) {
  return String(value || "").replaceAll("|", "\\|");
}

module.exports = {
  END_MARKER,
  START_MARKER,
  formatRuntimeUnitAsBuilt,
  replaceRuntimeUnitAsBuilt
};
