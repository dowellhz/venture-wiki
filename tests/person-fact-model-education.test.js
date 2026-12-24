const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../person/model/person-fact-model.js");

test("person fact model can skip regex-like natural education extraction for public crawl", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const result = model.extractCandidateFactsFromText({
    personId: "person_1",
    text: [
      "她拥有加州大学圣地亚哥分校化学本科。",
      "Carnegie Mellon University · Master · Computer Science"
    ].join("\n"),
    source: { sourceType: "media", sourceName: "公开资料", url: "https://example.com/profile/test" },
    allowNaturalFactExtraction: false
  });

  const educationFacts = result.facts.filter((fact) => fact.factType === "education");
  assert.equal(educationFacts.length, 1);
  assert.equal(educationFacts[0].normalizedValue.school, "Carnegie Mellon University");
  assert.equal(educationFacts.some((fact) => /她拥有/.test(fact.normalizedValue.school || "")), false);
});

test("person fact model does not regex-extract narrative multi-school education", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const result = model.extractCandidateFactsFromText({
    personId: "person_1",
    text: "2006年至2013年先后在重庆邮电大学、中国科学院大学和香港中文大学完成本科、硕士及博士阶段的学习。",
    source: { sourceType: "media", sourceName: "公开资料", url: "https://example.com/profile/test" },
    allowNaturalFactExtraction: true
  });

  assert.equal(result.facts.some((fact) => fact.factType === "education"), false);
});

test("person fact model hides malformed education facts created by old regex logic", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix) => `${prefix}_1`
  });

  const sections = model.buildSectionsFromFacts({
    id: "person_1",
    type: "人物",
    title: "卢策吾",
    summary: "卢策吾现任逐际动力首席科学家。",
    personFacts: [
      model.buildFact({
        personId: "person_1",
        factType: "education",
        status: "accepted",
        value: { school: "年先后在重庆邮电大学", degree: "本科", field: "、中国科学院大学和香港中文大学完成" }
      })
    ],
    sections: {}
  });

  assert.equal(sections.教育经历, "待补充");
});

test("person fact model hides academic title text misclassified as education", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix) => `${prefix}_1`
  });

  const sections = model.buildSectionsFromFacts({
    id: "person_wang",
    type: "人物",
    title: "王亚平",
    summary: "王亚平现任英钠新能源创始人。",
    personFacts: [
      model.buildFact({
        personId: "person_wang",
        factType: "education",
        status: "accepted",
        value: { school: "王亚平博士是江苏大学", degree: "硕士", field: "副教授、" }
      })
    ],
    sections: {}
  });

  assert.equal(sections.教育经历, "待补充");
});

test("person fact model hides year-from fragments misclassified as education school", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix) => `${prefix}_1`
  });

  const sections = model.buildSectionsFromFacts({
    id: "person_yuan",
    type: "人物",
    title: "袁进辉",
    personFacts: [
      model.buildFact({
        personId: "person_yuan",
        factType: "education",
        status: "accepted",
        value: { school: "年从清华大学", degree: "博士", field: "计算机系工学" }
      })
    ],
    sections: {}
  });

  assert.equal(sections.教育经历, "待补充");
});
