const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/entry-action-person-promotion.js");

test("entry action person promotion builds formal person draft from seeded entry", () => {
  const promotion = create({
    entryStates: { DRAFT: "草稿" },
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix) => `${prefix}_1`
  });

  const entry = promotion.buildFormalPersonEntry({
    title: "张三",
    type: "人物",
    status: "seeded",
    summary: "张三现任蓝海智能 CEO。",
    tags: ["人物", "seeded"],
    personProfile: {
      dataStatus: "seeded",
      currentCompanies: ["蓝海智能"],
      currentTitle: "CEO"
    }
  });

  assert.equal(entry.status, "草稿");
  assert.equal(entry.personProfile.dataStatus, "enriched");
  assert.equal(entry.companyIntro, "");
  assert.deepEqual(entry.tags, ["人物", "正式人物", "待完善"]);
  assert.equal(entry.sections.当前身份, "张三现任蓝海智能 CEO。");
});
