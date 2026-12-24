const assert = require("node:assert/strict");
const test = require("node:test");
const {
  resolvePersonCurrentRoleForCompany,
  resolvePersonCurrentRoleSummary
} = require("../person/person-current-role-summary.js");

test("person current role summary restores structured legacy section values", () => {
  const person = {
    sections: {
      关联公司: "川土微",
      当前任职: "川土微 · CEO、董事长 · 当前任职"
    }
  };

  assert.deepEqual(resolvePersonCurrentRoleSummary(person), {
    currentTitle: "CEO、董事长",
    currentCompanies: ["川土微"]
  });
  assert.deepEqual(resolvePersonCurrentRoleForCompany(person, "川土微"), {
    matched: true,
    role: "CEO、董事长"
  });
});

test("person current role summary does not infer roles from unstructured prose", () => {
  const person = {
    sections: {
      当前任职: "陈东坡是川土微公司的董事长和首席执行官。"
    }
  };

  assert.deepEqual(resolvePersonCurrentRoleSummary(person), {
    currentTitle: "",
    currentCompanies: []
  });
});
