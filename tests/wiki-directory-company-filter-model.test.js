const assert = require("node:assert/strict");
const test = require("node:test");
const { compareCompanyStages, groupCompanyStages } = require("../frontend/wiki-directory-company-filter-model.js");

test("company financing stages follow lifecycle order across real-world variants", () => {
  const stages = [
    "股份有限公司", "Pre-B轮", "战略投资", "A+++轮", "已上市", "临床阶段",
    "天使+轮", "未明确", "种子++轮", "上市申请阶段", "A轮", "Pre-A+轮",
    "成长阶段", "孵化轮", "商业化阶段", "B轮", "B1轮", "战略+轮", "初创", "早期阶段",
    "科创板IPO已受理", "首轮", "新一轮"
  ];

  assert.deepEqual(stages.sort(compareCompanyStages), [
    "孵化轮", "初创", "早期阶段", "种子++轮", "首轮", "天使+轮", "Pre-A+轮", "A轮",
    "A+++轮", "Pre-B轮", "B轮", "B1轮", "成长阶段", "战略+轮", "战略投资",
    "上市申请阶段", "科创板IPO已受理", "已上市", "临床阶段", "商业化阶段",
    "新一轮", "股份有限公司", "未明确"
  ]);
});

test("company financing stages are grouped into early growth late and other", () => {
  const groups = groupCompanyStages([
    "未明确", "已上市", "战略融资", "Pre-IPO轮", "成长期", "B轮", "Pre-B轮",
    "A+++轮", "A轮", "种子轮", "临床阶段", "上市申请阶段"
  ]);

  assert.deepEqual(groups, [
    { key: "early", label: "早期", stages: ["种子轮", "A轮", "A+++轮"] },
    { key: "growth", label: "成长期", stages: ["Pre-B轮", "B轮", "成长期"] },
    { key: "late", label: "后期", stages: ["Pre-IPO轮", "上市申请阶段", "已上市"] },
    { key: "other", label: "其他", stages: ["战略融资", "临床阶段", "未明确"] }
  ]);
});

test("company stage group filters expand to the underlying raw stages", () => {
  let currentUi = { companyDirectoryStageFilters: new Set() };
  const model = require("../frontend/wiki-directory-company-filter-model.js").create({
    getUiState: () => currentUi,
    setUiState: (next) => { currentUi = next; }
  });
  model.groupCompanyStageFilterOptions(["种子轮", "A+++轮", "B轮", "已上市", "未明确"]);

  model.setCompanyStageFilter("__group__:early", true);
  assert.deepEqual(Array.from(currentUi.companyDirectoryStageFilters), ["种子轮", "A+++轮"]);
  model.setCompanyStageFilter("__group__:early", false);
  assert.deepEqual(Array.from(currentUi.companyDirectoryStageFilters), []);
});
