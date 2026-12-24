"use strict";

const REGENERATION_SOURCE_PRIORITY_TEXT = "第一优先级：员工上传文件；第二优先级：现有条目数据/当前正文快照；第三优先级：互联网公开资料。冲突时必须采用更高优先级来源。";

function createEntryRegenerationMaterialBuilder({ now } = {}) {
  function sourceIdsForRegeneration(sources = []) {
    return Array.from(new Set((sources || []).map((source) => source.id).filter(Boolean)));
  }

  function buildRegenerationMaterial({ entry, sources, text }) {
    return {
      title: `${entry.title} 重新生成`,
      type: entry.type,
      sourceIds: sourceIdsForRegeneration(sources),
      text,
      companyName: entry.type === "公司" ? entry.title : "",
      syncedAt: now(),
      sourcePriority: "regeneration",
      sourcePriorityText: REGENERATION_SOURCE_PRIORITY_TEXT
    };
  }

  function updateRegenerationMaterialSources(material, { sources, text, fieldSupplementalSearch }) {
    return {
      ...material,
      sourceIds: sourceIdsForRegeneration(sources),
      text,
      fieldSupplementalSearch
    };
  }

  return {
    buildRegenerationMaterial,
    updateRegenerationMaterialSources
  };
}

module.exports = {
  createEntryRegenerationMaterialBuilder,
  REGENERATION_SOURCE_PRIORITY_TEXT
};
