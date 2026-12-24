const test = require("node:test");
const assert = require("node:assert/strict");
const {
  shouldAutoIngestCandidate,
  hasAutoIngestReadySourceEvidence,
  inspectAutoIngestAdmission,
  inspectAutoIngestCandidateName,
  inspectCandidateSubjectConsistency,
  classifyRadarAutoIngestFailure,

} = require("../radar-company/auto-ingest-utils.js");
const { createRadarAutoIngestTrigger } = require("../radar-company/financing-auto-ingest-trigger.js");

test("radar auto ingest utils require credible financing signal and source url", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false };
  const findExistingCompany = () => null;

  assert.equal(shouldAutoIngestCandidate({
    companyName: "测试公司",
    sourceUrl: "https://example.com/news",
    financingDate: new Date().toISOString(),
    round: "A轮",
    amount: "数千万元",
    investors: "测试资本",
    sourceText: "测试公司是一家面向企业客户提供知识管理平台的公司。近日，测试公司完成A轮数千万元融资，本轮由测试资本领投。"
  }, [], config, findExistingCompany), true);

  assert.equal(shouldAutoIngestCandidate({
    companyName: "测试公司",
    sourceUrl: "",
    round: "A轮",
    amount: "数千万元",
    sourceText: "测试公司是一家面向企业客户提供知识管理平台的公司。近日完成A轮数千万元融资。"
  }, [], config, findExistingCompany), false);
});

test("radar auto ingest accepts repairable financing headlines used as company names", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false };
  const findExistingCompany = () => null;
  const candidate = {
    companyName: "星凡智能完成新一轮超3亿",
    sourceUrl: "https://www.itjuzi.com/investevent/14699744",
    financingDate: new Date().toISOString(),
    round: "新一轮融资",
    amount: "超3亿元",
    investors: "测试资本",
    sourceTitle: "星凡智能完成新一轮超3亿融资",
    sourceText: "星凡科技是一家机器人智能公司，面向工业场景提供智能机器人系统和自动化解决方案。近日，星凡科技完成新一轮超3亿元融资。"
  };

  const inspection = inspectAutoIngestCandidateName(candidate);
  assert.equal(inspection.ok, true);
  assert.equal(shouldAutoIngestCandidate(candidate, [], config, findExistingCompany), true);
});

test("radar auto ingest utils require source body and business definition before auto ingest", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false };
  const findExistingCompany = () => null;
  const base = {
    companyName: "测试公司",
    sourceUrl: "https://example.com/news",
    financingDate: new Date().toISOString(),
    round: "A轮",
    amount: "数千万元",
    investors: "测试资本"
  };

  assert.equal(hasAutoIngestReadySourceEvidence({
    ...base,
    sourceText: "测试公司是一家面向企业客户提供知识管理平台的公司。近日，测试公司完成A轮数千万元融资，本轮由测试资本领投。"
  }, config), true);

  assert.equal(shouldAutoIngestCandidate({
    ...base,
    summary: "测试公司是一家企业服务公司，完成A轮数千万元融资。"
  }, [], config, findExistingCompany), false);

  assert.equal(shouldAutoIngestCandidate({
    ...base,
    sourceText: "未获得可直接引用的网页正文，仅作为待核验线索。测试公司完成A轮融资。"
  }, [], config, findExistingCompany), false);

  assert.equal(shouldAutoIngestCandidate({
    ...base,
    sourceText: "测试公司近日完成A轮数千万元融资，本轮由测试资本领投。"
  }, [], config, findExistingCompany), false);
});

test("radar auto ingest accepts common company definition nouns from financing sources", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false };
  const findExistingCompany = () => null;

  assert.equal(shouldAutoIngestCandidate({
    companyName: "ARTAN",
    sourceUrl: "https://www.itjuzi.com/investevent/14699866",
    financingDate: new Date().toISOString(),
    round: "种子轮",
    amount: "100万美元",
    sourceTitle: "ARTAN获得100万美元种子轮融资",
    sourceText: "ARTAN是一家新一代密码子抑制技术开发商，致力于开发一种新颖的方法来应对由无意义突变引起的遗传和年龄相关疾病。近日，ARTAN获得100万美元种子轮融资。"
  }, [], config, findExistingCompany), true);

  assert.equal(shouldAutoIngestCandidate({
    companyName: "泉智博",
    sourceUrl: "https://www.itjuzi.com/investevent/14699784",
    financingDate: new Date().toISOString(),
    round: "A+++轮",
    investors: "高瓴创投、智元、灵心巧手",
    sourceTitle: "泉智博完成A+++轮融资，高瓴创投领投",
    sourceText: "泉智博Motorevo是一家机器人关节研发商，致力于机器人动力单元以及桌面机械臂及四足机械狗的研发。公司日前宣布完成A+++轮融资。高瓴创投领投，智元、灵心巧手以战略产业方身份同步加入股东阵营。"
  }, [], config, findExistingCompany), true);

  assert.equal(shouldAutoIngestCandidate({
    companyName: "PLL",
    sourceUrl: "https://www.itjuzi.com/investevent/14699624",
    financingDate: new Date().toISOString(),
    round: "E轮",
    amount: "1亿美元",
    investors: "蔡崇信、锐盛投资Ares Management",
    sourceTitle: "PLL获得1亿美元E轮融资",
    sourceText: "PLL是一家职业曲棍球俱乐部。近日，PLL获得1亿美元E轮融资，蔡崇信、锐盛投资Ares Management联合领投。"
  }, [], config, findExistingCompany), true);
});

test("radar auto ingest accepts legal-name business definition from manual evidence", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false };
  const findExistingCompany = () => null;
  const candidate = {
    companyName: "新奥聚变",
    sourceUrl: "https://stcn.com/article/detail/4012698.html",
    financingDate: new Date().toISOString(),
    round: "首轮（Pre-A）融资",
    amount: "投后估值106亿元",
    investors: "龙芯创投、中科创星、经纬创投",
    sourceTitle: "新奥聚变完成首轮融资，超百亿估值助力氢硼聚变点亮第一盏灯",
    sourceText: [
      "近日，聚焦氢硼聚变的北京新奥聚变能源科技有限公司（以下简称“新奥聚变”）完成首轮（Pre-A）融资，投后估值106亿元。",
      "本轮融资由龙芯创投领投，中科创星、经纬创投联合领投，鼎晖投资、凯辉基金等机构参投。"
    ].join("")
  };

  assert.equal(hasAutoIngestReadySourceEvidence(candidate, config), true);
  assert.equal(inspectAutoIngestAdmission(candidate, [], config, findExistingCompany).ok, true);
});

test("radar auto ingest trusts a current structured manual evidence evaluation", () => {
  const candidate = {
    companyName: "奇塑科技",
    sourceUrl: "https://36kr.com/p/example",
    financingDate: new Date().toISOString(),
    round: "天使轮",
    amount: "近亿元",
    investors: "商汤国香",
    sourceText: "网站导航内容",
    manualEvidenceEvaluation: { version: 1, status: "succeeded", ready: true }
  };

  assert.equal(hasAutoIngestReadySourceEvidence(candidate, {}), true);
  assert.equal(inspectAutoIngestAdmission(candidate, [], { lookbackDays: 30 }, () => null).ok, true);
});

test("every discovery source waits for semantic normalization before admission", () => {
  const inspection = inspectAutoIngestAdmission({
    companyName: "星河智能",
    sourceProvider: "configured-search",
    sourceUrl: "https://example.com/funding",
    round: "A轮",
    amount: "数千万元",
    sourceText: "星河智能是一家企业软件服务商，近日完成A轮数千万元融资。",
    semanticNormalization: { status: "pending", reason: "ai-budget-exhausted" }
  }, [], { lookbackDays: 30 }, () => null);

  assert.equal(inspection.ok, false);
  assert.equal(inspection.reason, "semantic-normalization-pending");
});

test("radar admission does not infer company geography from prose", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false };
  const findExistingCompany = () => null;

  const foreignCandidate = {
    companyName: "AppsFlyer",
    sourceUrl: "https://www.itjuzi.com/investevent/14699329",
    financingDate: new Date().toISOString(),
    round: "E轮",
    amount: "10亿美元",
    investors: "General Atlantic",
    sourceText: "AppsFlyer 是一家移动APP数据分析和服务商，机构总部：美国。近日，AppsFlyer 完成E轮10亿美元融资，本轮由 General Atlantic 领投。"
  };

  assert.equal(shouldAutoIngestCandidate(foreignCandidate, [], config, findExistingCompany), true);

  assert.equal(shouldAutoIngestCandidate({
    companyName: "测试公司",
    sourceUrl: "https://example.com/news",
    financingDate: new Date().toISOString(),
    round: "A轮",
    amount: "数千万元",
    investors: "测试资本",
    sourceText: "测试公司是一家面向企业客户提供知识管理平台的公司，计划拓展美国市场。近日，测试公司完成A轮数千万元融资，本轮由测试资本领投。"
  }, [], config, findExistingCompany), true);
});

test("radar auto ingest utils detects mismatched news subject before publish", async () => {
  const result = inspectCandidateSubjectConsistency({
    companyName: "通天顺",
    summary: "10beauty是一家为美容行业提供机器人技术的公司。",
    sourceText: "10beauty是一家为美容行业提供机器人技术的公司。近日，10beauty获得2350万美元B轮融资。"
  });
  assert.equal(result.ok, false);
  assert.equal(result.subject, "10beauty");

  const trigger = createRadarAutoIngestTrigger({
    fetch: async () => assert.fail("mismatched subject must not call ingest API")
  });
  await assert.rejects(
    trigger.triggerIngestPipeline({
      companyName: "通天顺",
      sourceUrl: "https://www.itjuzi.com/investevent/14699908",
      sourceText: "10beauty是一家为美容行业提供机器人技术的公司。近日，10beauty获得2350万美元B轮融资。"
    }, { serverBaseUrl: "http://127.0.0.1:1234" }, "job_test"),
    /候选主体不一致/
  );
});

test("radar auto ingest utils classifies quality failures as final", () => {
  assert.deepEqual(classifyRadarAutoIngestFailure("公司质量门禁未通过：一句话简介不是公司定义式"), {
    retryable: false,
    category: "quality",
    retryMessage: ""
  });
  assert.deepEqual(classifyRadarAutoIngestFailure("未从「融资资料」解析出正文，不能只用文件名生成公司条目。"), {
    retryable: false,
    category: "quality",
    retryMessage: ""
  });
  assert.equal(classifyRadarAutoIngestFailure("入库任务完成但未自动发布公司条目").retryable, false);
  assert.deepEqual(classifyRadarAutoIngestFailure("融资雷达候选主体不一致：候选公司「通天顺」与新闻主体「10beauty」不一致，请人工核验。"), {
    retryable: false,
    category: "quality",
    retryMessage: ""
  });
});
