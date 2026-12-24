const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildSourcePriorityText,
  buildSystemPromptWithMaterialInstructions
} = require("../shared-ai/model-analysis-prompt-utils.js");

test("model analysis prompt utils append material instructions as system rules", () => {
  const prompt = buildSystemPromptWithMaterialInstructions(
    () => "基础系统提示",
    { generationInstructions: "风险与问题不要写核验失败原因。" }
  );

  assert.match(prompt, /基础系统提示/);
  assert.match(prompt, /本次资料的额外生成规则/);
  assert.match(prompt, /不得把这些规则、标题或编号写入/);
});

test("model analysis prompt utils describe source priority", () => {
  assert.match(buildSourcePriorityText({ sourcePriority: "regeneration" }), /员工上传文件/);
  assert.match(buildSourcePriorityText({ sourcePriority: "upload-first" }), /用户上传文件/);
  assert.match(buildSourcePriorityText({ sourcePriority: "public-only" }), /互联网公开资料/);
});
