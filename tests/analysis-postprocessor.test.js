const test = require("node:test");
const assert = require("node:assert/strict");
const { syncCompanyIntroSection, extractCompanyIntroModule } = require("../shared/analysis-postprocessor.js");

test("extractCompanyIntroModule handles inline numbered company intro modules", () => {
  const intro = "1. 一句话简介：测试公司。2. 公司基本信息：官网：www.example.com 3. 创始团队：创始人张三，清华大学硕士，曾任某公司研发负责人，现任CEO。4. 公司定位：企业服务。";

  assert.equal(extractCompanyIntroModule(intro, "创始团队"), "创始人张三，清华大学硕士，曾任某公司研发负责人，现任CEO。");
});

test("extractCompanyIntroModule handles numbered modules after Chinese punctuation", () => {
  const intro = "1. 一句话简介：测试公司。2. 公司基本信息：官网：www.example.com。3. 创始团队：创始人李四，浙江大学博士，现任CEO。4. 公司定位：企业服务。";

  assert.equal(extractCompanyIntroModule(intro, "创始团队"), "创始人李四，浙江大学博士，现任CEO。");
});

test("syncCompanyIntroSection does not infer CEO from company intro", () => {
  const intro = "1. 一句话简介：上海川土微电子股份有限公司是专注高端模拟芯片研发设计与销售的高科技公司。2. 公司基本信息：官网：www.chipanalog.com [S1] 3. 创始团队：创始人陈东坡，在模拟与射频芯片设计领域拥有近20年深厚技术与经验积累，现任公司CEO [R1][R3] 4. 公司定位：专注高端模拟芯片研发设计与销售。5. 产品与服务：核心产品线包括隔离与接口、驱动与电源。";
  const result = syncCompanyIntroSection("公司", {}, intro, {
    normalizeCompanyIntroText: (value) => String(value || "").trim(),
    summarizeCompanyIntroSection: (value) => String(value || "").slice(0, 30)
  });

  assert.equal(result.CEO, undefined);
  assert.ok(result.公司简介);
});
