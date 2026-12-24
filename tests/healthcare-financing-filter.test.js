"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  isHealthcareFinancingEvent,
  resolveHealthcareCategoryLabel
} = require("../financing-analysis/healthcare-financing-filter.js");

test("healthcare filter prefers accepted directory categories and ignores rejected medical labels", () => {
  const environmental = {
    industry: "其他 / 环境检测",
    summary: "Biota provides PFAS environmental diagnostics and testing.",
    topicEvidence: {
      investmentField: "其他 / 环境检测",
      directoryClassification: {
        categories: [{ level1: "其他", level2: "环境检测" }],
        rejected: [{ level1: "医疗健康", level2: "医疗器械" }]
      }
    }
  };
  const medical = {
    industry: "AI / 软件",
    summary: "Builds clinical workflow software.",
    topicEvidence: {
      investmentField: "医疗健康 / AI 医疗",
      directoryClassification: {
        categories: [{ level1: "医疗健康", level2: "AI 医疗" }]
      }
    }
  };

  assert.equal(isHealthcareFinancingEvent(environmental), false);
  assert.equal(resolveHealthcareCategoryLabel(environmental), "");
  assert.equal(isHealthcareFinancingEvent(medical), true);
  assert.equal(resolveHealthcareCategoryLabel(medical), "医疗健康 / AI 医疗");
  assert.equal(isHealthcareFinancingEvent({
    industry: "合成生物",
    topicEvidence: {
      investmentField: "先进制造 / 生物制造",
      directoryClassification: { categories: [{ level1: "先进制造", level2: "生物制造" }] }
    }
  }), false);
});

test("healthcare filter does not override a non-medical system category with narrative keywords", () => {
  const healthcareSaas = {
    industry: "企业服务 / SaaS",
    summary: "面向医院集团的临床工作流平台，帮助医护团队完成患者随访。",
    topicEvidence: {
      investmentField: "企业服务 / SaaS",
      directoryClassification: { categories: [{ level1: "企业服务", level2: "SaaS" }] }
    }
  };

  assert.equal(isHealthcareFinancingEvent(healthcareSaas), false);
  assert.equal(resolveHealthcareCategoryLabel(healthcareSaas), "");
});

test("healthcare category labels remove source suffix pollution", () => {
  assert.equal(
    resolveHealthcareCategoryLabel({
      topicEvidence: { investmentField: "医疗健康 / 生命科学   US US雷达" }
    }),
    "医疗健康 / 生命科学"
  );
});

test("healthcare filter keeps strong medical fallback evidence without treating industrial bio or diagnostics as medical", () => {
  assert.equal(isHealthcareFinancingEvent({ industry: "医疗器械", summary: "研发医院手术设备" }), true);
  assert.equal(isHealthcareFinancingEvent({ industry: "Biotech", summary: "Develops therapeutics" }), true);
  assert.equal(isHealthcareFinancingEvent({ industry: "新材料", summary: "使用生物酶法再生废弃 PET 塑料" }), false);
  assert.equal(isHealthcareFinancingEvent({ industry: "环境检测", summary: "PFAS environmental diagnostics and testing" }), false);
});
