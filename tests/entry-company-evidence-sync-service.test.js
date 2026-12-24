"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEntryCompanyEvidenceSyncService
} = require("../entry/entry-company-evidence-sync-service.js");
const {
  createCompanyEvidenceService
} = require("../company/evidence/company-evidence-service.js");
const {
  createCitationEvidenceService
} = require("../quality/citation-evidence-service.js");

test("published company evidence is rebuilt from final sanitized content", () => {
  const polluted = "57% 高管 执行董事 李金成 监事 历史股东 融资次数 1 专利数量 3";
  const cleanIntro = "无锡菲欧科技有限公司是一家研发生产压力传感器的高新技术制造公司。";
  const entry = {
    id: "entry_feiou",
    title: "菲欧科技",
    type: "公司",
    summary: cleanIntro,
    companyIntro: `1. 一句话简介\n${cleanIntro}`,
    companyIntroData: {
      oneLine: { content: cleanIntro },
      basicInfo: { 公司名称: "菲欧科技" }
    },
    sections: {
      公司简介: cleanIntro,
      投资领域: "半导体与硬件：传感器",
      产品与服务: "公司研发生产压力传感器。"
    },
    fieldEvidence: [{
      fieldKey: "sections.公司简介",
      valuePreview: `${polluted} ${cleanIntro}`
    }],
    citations: {
      c1: { target: "sections.公司简介", claim: `${polluted} ${cleanIntro}` }
    }
  };
  const sources = [{
    id: "source_innohere",
    title: "菲欧科技公司简介",
    url: "https://www.innohere.com/ir/132191/dynamics.html",
    parsedText: `${cleanIntro} 公司研发生产压力传感器。`
  }, {
    id: "src_current_1",
    title: "菲欧科技 当前正文快照",
    parsedText: `${polluted} ${cleanIntro}`
  }];
  const service = createEntryCompanyEvidenceSyncService({
    companyEvidenceService: createCompanyEvidenceService(),
    citationEvidenceService: createCitationEvidenceService(),
    companyProfileV2Options: { mode: "write" }
  });

  service.synchronizePublishedCompanyEvidence({ entry, sources });

  const introEvidence = entry.fieldEvidence.find((item) => item.fieldKey === "sections.公司简介");
  assert.equal(introEvidence.valuePreview, cleanIntro);
  assert.doesNotMatch(JSON.stringify(entry.fieldEvidence), /历史股东|融资次数|专利数量/);
  assert.doesNotMatch(JSON.stringify(entry.citations), /历史股东|融资次数|专利数量/);
  assert.ok(entry.companyProfile);
  assert.ok(entry.companyProfileQuality);
});
