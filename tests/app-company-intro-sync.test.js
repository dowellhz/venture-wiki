const test = require("node:test");
const assert = require("node:assert/strict");

const introSync = require("../frontend/app-company-intro-sync.js");

test("app company intro sync updates company intro section only for companies", () => {
  assert.deepEqual(
    introSync.syncCompanyIntroSection("公司", { 其他: "保留" }, "公司简介正文"),
    { 其他: "保留", 公司简介: "公司简介正文" }
  );
  assert.deepEqual(
    introSync.syncCompanyIntroSection("人物", { 其他: "保留" }, "人物简介"),
    { 其他: "保留" }
  );
});

test("app company intro sync summarizes long intro and preserves normalized citations", () => {
  const longIntro = `${"这是很长的公司介绍，".repeat(40)} [R1] [S2] [R1] [S3] [S4]`;
  const summary = introSync.summarizeCompanyIntroSection(longIntro);

  assert.ok(summary.length <= 305);
  assert.match(summary, /。\s\[S1] \[S2] \[S3]$/);
  assert.doesNotMatch(summary, /\[R1]/);
});

test("app company intro sync citation helpers normalize display markers", () => {
  assert.deepEqual(introSync.extractDisplaySourceCitations("[R1] [S2] [R1]"), ["[S1]", "[S2]"]);
  assert.equal(introSync.stripDisplaySourceCitations("正文 [R1] 继续 [S2]"), "正文 继续 ");
});
