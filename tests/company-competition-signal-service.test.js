"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  detectCompanyCompetitionSignal
} = require("../company-similarity/company-competition-signal-service.js");

test("competition signal matches a Chinese AI brand mentioned with a parent-company prefix", () => {
  const result = detectCompanyCompetitionSignal({
    title: "可灵AI",
    sections: { 竞争对手: "主要竞争对手包括 Runway 和 Google Veo。" }
  }, {
    title: "爱诗科技",
    companyAliases: ["爱诗"],
    sections: { 竞争对手: "文生视频领域主要竞争对手包括快手可灵、Runway。" }
  });

  assert.equal(result.explicit, true);
  assert.equal(result.candidateMentionsTarget, true);
  assert.equal(result.strength, 0.8);
  assert.ok(result.matchedAliases.includes("可灵"));
});

test("competition signal recognizes reciprocal competitor evidence", () => {
  const result = detectCompanyCompetitionSignal({
    title: "甲科技",
    sections: { 竞争对手: "主要竞争对手为乙科技。" }
  }, {
    title: "乙科技",
    sections: { 竞争对手: "与甲科技正面竞争。" }
  });

  assert.equal(result.explicit, true);
  assert.equal(result.mutual, true);
  assert.equal(result.strength, 1);
});

test("competition signal ignores ordinary core-business mentions", () => {
  const result = detectCompanyCompetitionSignal({
    title: "可灵AI",
    sections: { 核心业务: "服务视频创作者。" }
  }, {
    title: "爱诗科技",
    sections: { 核心业务: "与可灵AI同属视频生成领域。" }
  });

  assert.equal(result.explicit, false);
});
