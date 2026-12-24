const test = require("node:test");
const assert = require("node:assert/strict");
const {
  COMPANY_PROFILE_CODES,
  normalizeCompanyProfileEntry
} = require("../company/company-profile-legacy-normalizer.js");

test("company profile legacy normalizer repairs basic info and aliases", () => {
  const result = normalizeCompanyProfileEntry({
    id: "entry1",
    type: "公司",
    title: "测试科技有限公司",
    companyIntroData: {},
    companyAliases: "测试科技, 测试",
    aliases: "TestTech"
  });

  assert.equal(result.value.companyIntroData.basicInfo.公司名称, "测试科技有限公司");
  assert.equal(result.value.companyAliases.includes("测试科技"), true);
  assert.equal(result.value.companyAliases.includes("测试"), true);
  assert.deepEqual(result.value.aliases, ["TestTech"]);
  assert.equal(result.repairs.some((repair) => repair.code === COMPANY_PROFILE_CODES.BASIC_INFO_CONTAINER_MISSING), true);
  assert.equal(result.repairs.some((repair) => repair.code === COMPANY_PROFILE_CODES.BASIC_INFO_COMPANY_NAME_MISSING), true);
  assert.equal(result.repairs.some((repair) => repair.code === COMPANY_PROFILE_CODES.COMPANY_ALIASES_INVALID), true);
});

test("company profile legacy normalizer blocks invalid intro data", () => {
  const result = normalizeCompanyProfileEntry({
    type: "公司",
    title: "测试公司",
    companyIntroData: "bad",
    companyAliases: []
  });

  assert.equal(result.issues[0].code, COMPANY_PROFILE_CODES.INTRO_DATA_INVALID);
  assert.equal(result.issues[0].severity, "blocking");
});

test("company profile legacy normalizer does not generate aliases from prose", () => {
  const result = normalizeCompanyProfileEntry({
    type: "公司",
    title: "地平线智能",
    summary: "地平线是国内智能驾驶领域的头部企业。",
    sections: {
      公司简介: "地平线是国内智能驾驶领域的头部企业。"
    },
    companyIntroData: {
      basicInfo: {
        公司名称: "地平线智能"
      }
    },
    companyAliases: ["地平线", "Horizon Robotics"]
  });

  assert.deepEqual(result.patch, {});
  assert.equal(result.repairs.length, 0);
});

test("company profile legacy normalizer ignores non-company entries", () => {
  const entry = { type: "人物", title: "张三" };
  const result = normalizeCompanyProfileEntry(entry);

  assert.equal(result.value, entry);
  assert.deepEqual(result.patch, {});
});

test("company profile legacy normalizer persists refreshed company-name evidence", () => {
  const fieldEvidence = [{ fieldLabel: "公司名称", status: "weak", sources: [] }];
  const refreshedFieldEvidence = [{ fieldLabel: "公司名称", status: "verified", sources: [{ sourceId: "source_1" }] }];

  const result = normalizeCompanyProfileEntry({
    id: "entry1",
    type: "公司",
    title: "测试科技",
    companyIntroData: { basicInfo: { 公司名称: "测试科技" } },
    companyAliases: [],
    fieldEvidence
  }, { refreshedFieldEvidence });

  assert.deepEqual(result.patch.fieldEvidence, refreshedFieldEvidence);
  assert.equal(result.repairs.some((repair) => repair.code === COMPANY_PROFILE_CODES.COMPANY_NAME_EVIDENCE_STALE), true);
});
