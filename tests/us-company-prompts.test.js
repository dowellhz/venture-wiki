const assert = require("node:assert/strict");
const test = require("node:test");
const { buildUsCompanyRadarCandidateMessages } = require("../us-company/prompts/radar-candidate-prompt.js");
const {
  buildRadarCandidatePageExcerpt
} = require("../us-company/prompts/radar-candidate-page-excerpt.js");
const { buildCandidateGenerationInstructions } = require("../us-company/prompts/ingest-generation-prompt.js");
const {
  buildUsCompanyAiSystemPrompt,
  buildUsCompanyProfileGenerationInstructions
} = require("../us-company/prompts/profile-rebuild-prompt.js");

test("US radar candidate prompt keeps entity and evidence safeguards", () => {
  const messages = buildUsCompanyRadarCandidateMessages({ nameEn: "Acme AI", sourceTitle: "Acme AI raises seed" }, []);
  const system = messages[0].content;
  assert.match(system, /exact company\/brand name/);
  assert.match(system, /financing headline/);
  assert.match(system, /VC\/PE\/investment firm raising its own fund/);
  assert.match(system, /organizations or individual\/angel investors/);
  assert.match(system, /organization\|person\|unknown/);
  assert.match(system, /cumulativeFundingAmount/);
  assert.match(system, /publication date is not a financing date/i);
  assert.doesNotMatch(system, /organization entities only/);
  assert.match(messages[1].content, /Acme AI/);
});

test("US radar candidate page excerpt preserves evidence beyond the leading text", () => {
  const text = [
    "MagicSchool builds an AI platform for schools. ".repeat(55),
    "Our belief that teachers are magic shapes our work. Adeel Khan Founder & CEO.",
    "The company is based in Denver."
  ].join(" ");

  const excerpt = buildRadarCandidatePageExcerpt(text);

  assert.ok(excerpt.length <= 1800);
  assert.match(excerpt, /MagicSchool builds an AI platform/);
  assert.match(excerpt, /Adeel Khan Founder & CEO/);
  assert.match(excerpt, /based in Denver/);
});

test("US ingest prompt keeps field placement and shareholder safeguards", () => {
  const prompt = buildCandidateGenerationInstructions();
  assert.match(prompt, /投资方不是股东/);
  assert.match(prompt, /一句话简介/);
  assert.match(prompt, /财务与经营数据/);
});

test("US profile rebuild prompt keeps low quality safeguards", () => {
  const system = buildUsCompanyAiSystemPrompt();
  const instructions = buildUsCompanyProfileGenerationInstructions();
  assert.match(system, /公司名不是新闻标题/);
  assert.match(system, /弱证据不用强结论/);
  assert.match(instructions, /这家公司做什么/);
  assert.match(instructions, /字段归位/);
});
