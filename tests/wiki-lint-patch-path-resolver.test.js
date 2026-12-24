const test = require("node:test");
const assert = require("node:assert/strict");
const { resolvePatchOperationTarget } = require("../quality/wiki-lint-patch-path-resolver.js");

test("patch path resolver maps summary and ordinary sections", () => {
  assert.deepEqual(resolvePatchOperationTarget({ path: "summary" }), {
    ok: true,
    kind: "entryText",
    path: "summary",
    storagePath: "summary",
    key: "summary"
  });
  assert.deepEqual(resolvePatchOperationTarget({ path: "sections.CEO" }), {
    ok: true,
    kind: "sectionText",
    path: "sections.CEO",
    storagePath: "sections.CEO",
    key: "CEO",
    sectionField: "CEO"
  });
});

test("patch path resolver maps scalar section fields to company basic info storage", () => {
  assert.deepEqual(resolvePatchOperationTarget({ path: "sections.总部/所在地" }), {
    ok: true,
    kind: "basicInfo",
    path: "sections.总部/所在地",
    storagePath: "companyIntroData.basicInfo.总部地址",
    key: "总部地址",
    sectionField: "总部/所在地",
    mirrors: ["companyIntro"]
  });
  assert.equal(resolvePatchOperationTarget({ path: "sections.官网" }).storagePath, "companyIntroData.basicInfo.官网 / 产品链接");
});

test("patch path resolver rejects unsupported paths", () => {
  assert.deepEqual(resolvePatchOperationTarget({ path: "companyIntroData.financing.content" }), {
    ok: false,
    error: "Unsupported patch path: companyIntroData.financing.content"
  });
  assert.deepEqual(resolvePatchOperationTarget({ path: "sections." }), {
    ok: false,
    error: "Invalid section path"
  });
});
