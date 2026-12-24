const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildFieldRequirementPrompt,
  getFieldRequirement
} = require("../quality/wiki-lint-field-requirements.js");

test("field requirements define strict CEO and founder-team evidence rules", () => {
  const ceo = buildFieldRequirementPrompt("sections.CEO");
  const founderTeam = buildFieldRequirementPrompt("sections.创始团队");

  assert.equal(ceo.field, "sections.CEO");
  assert.match(ceo.evidenceRequirement, /CEO|首席执行官/);
  assert(ceo.mustNotContain.some((item) => /法定代表人/.test(item)));

  assert.equal(founderTeam.field, "sections.创始团队");
  assert.match(founderTeam.evidenceRequirement, /创始人|联合创始人|核心团队/);
  assert(founderTeam.mustNotContain.some((item) => /股东/.test(item)));
});

test("unknown field requirements fall back to conservative defaults", () => {
  const requirement = getFieldRequirement("sections.未知字段");

  assert.equal(requirement.field, "sections.未知字段");
  assert.equal(requirement.autoApplyPreference, "review_required");
  assert(requirement.mustNotContain.some((item) => /占位/.test(item)));
});
