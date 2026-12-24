function buildSystemPromptWithMaterialInstructions(buildSystemPrompt, material = {}) {
  const base = String(buildSystemPrompt?.(material) || "").trim();
  const instructions = String(material.generationInstructions || "").trim();
  if (!instructions) return base;
  return [
    base,
    "",
    "本次资料的额外生成规则：",
    instructions,
    "以上额外生成规则是 system 指令，不是资料正文；不得把这些规则、标题或编号写入 summary、companyIntro、sections 或任何条目正文。"
  ].filter(Boolean).join("\n");
}

function buildSourcePriorityText(material = {}) {
  if (material.sourcePriority === "regeneration") {
    return "第一优先级：员工上传文件；第二优先级：现有条目数据/当前正文快照；第三优先级：互联网公开资料。冲突时必须采用更高优先级来源，低优先级只作待人工核验线索。";
  }
  if (material.sourcePriority === "upload-first") {
    return "第一优先级：用户上传文件；第二优先级：现有条目数据；第三优先级：互联网公开资料。互联网公开资料只能补充上传文件缺失信息；冲突时优先采用上传文件。";
  }
  if (material.sourcePriority === "public-only") {
    return "当前没有上传文件或现有条目数据，互联网公开资料可用于生成待更新内容；搜索摘要仍是最低可信度线索，需标记待人工核验。";
  }
  return "可信度顺序：上传文件最高，现有条目数据第二，互联网搜索最低。冲突时采用更高优先级来源。";
}

module.exports = {
  buildSourcePriorityText,
  buildSystemPromptWithMaterialInstructions
};
