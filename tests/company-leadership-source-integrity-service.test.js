"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  sanitizeUnsupportedLeadershipRoles
} = require("../company/quality/company-leadership-source-integrity-service.js");

test("legal representative and general manager evidence cannot be promoted to CEO or founder", () => {
  const entry = {
    id: "entry_source_role",
    title: "源品生物",
    type: "公司",
    companyIntroData: {
      basicInfo: { CEO: "胡波" },
      foundingTeam: { content: "胡波，法定代表人" }
    },
    sections: {
      CEO: "胡波",
      创始团队: "胡波，法定代表人",
      核心业务: "细胞治疗药物研发"
    }
  };
  const source = {
    id: "source_company",
    parsedText: "法定代表人 胡波。胡波为公司执行董事兼总经理。"
  };

  const result = sanitizeUnsupportedLeadershipRoles(entry, [source]);

  assert.equal(result.changed, true);
  assert.equal(result.entry.sections.CEO, "");
  assert.equal(result.entry.sections.创始团队, "");
  assert.equal(result.entry.companyIntroData.basicInfo.CEO, "");
  assert.equal(result.entry.companyIntroData.foundingTeam.content, "");
  assert.equal(result.entry.sections.核心业务, "细胞治疗药物研发");
});

test("explicit CEO and founder evidence retains leadership fields", () => {
  const entry = {
    title: "测试公司",
    type: "公司",
    companyIntroData: {
      basicInfo: { CEO: "张三" },
      foundingTeam: { content: "张三，创始人" }
    },
    sections: {
      CEO: "张三",
      创始团队: "张三，创始人"
    }
  };
  const source = {
    id: "source_company",
    parsedText: "张三为测试公司创始人兼CEO，负责产品战略。"
  };

  const result = sanitizeUnsupportedLeadershipRoles(entry, [source]);

  assert.equal(result.changed, false);
  assert.equal(result.entry.sections.CEO, "张三");
  assert.equal(result.entry.sections.创始团队, "张三，创始人");
});

test("negated founder disclosure near a general manager does not validate founder identity", () => {
  const entry = {
    title: "辰显光电",
    type: "公司",
    companyIntroData: {
      foundingTeam: {
        content: "黄秀颀（总经理）为核心团队负责人，具体创始人信息未公开。"
      }
    },
    sections: {
      创始团队: "黄秀颀（总经理）为核心团队负责人，具体创始人信息未公开。"
    }
  };
  const source = {
    id: "source_company",
    parsedText: "黄秀颀担任公司总经理，创始人信息未公开。"
  };

  const result = sanitizeUnsupportedLeadershipRoles(entry, [source]);

  assert.equal(result.changed, true);
  assert.equal(result.entry.sections.创始团队, "");
  assert.equal(result.entry.companyIntroData.foundingTeam.content, "");
});

test("explicit founder evidence replaces a contradictory unavailable placeholder", () => {
  const contradictory = "黄秀颀（总经理）为公司核心团队负责人，具体创始人及联合创始人信息未在公开资料中明确。";
  const explicitStatement = "黄秀颀，辰显光电创始人兼总经理，中国科学院半导体研究所博士";
  const entry = {
    title: "辰显光电",
    type: "公司",
    companyIntroData: {
      foundingTeam: { content: contradictory }
    },
    sections: { 创始团队: contradictory }
  };
  const result = sanitizeUnsupportedLeadershipRoles(entry, [{
    id: "source_company",
    publicPages: [{
      url: "https://example.test/company",
      rawMarkdown: `核心团队\n\n职位：创始人兼总经理\n\n${explicitStatement}。`
    }]
  }]);

  assert.equal(result.changed, true);
  assert.equal(result.entry.sections.创始团队, explicitStatement);
  assert.equal(result.entry.companyIntroData.foundingTeam.content, explicitStatement);
  assert.match(result.changes[0].reason, /明确职务/);
});

test("founder or general manager evidence cannot remain in basic CEO metadata", () => {
  const entry = {
    title: "辰显光电",
    type: "公司",
    companyIntroData: {
      basicInfo: { CEO: "黄秀颀" },
      foundingTeam: { content: "黄秀颀，辰显光电创始人兼总经理" }
    },
    sections: {
      CEO: "",
      创始团队: "黄秀颀，辰显光电创始人兼总经理"
    }
  };
  const result = sanitizeUnsupportedLeadershipRoles(entry, [{
    id: "source_company",
    parsedText: "黄秀颀，辰显光电创始人兼总经理。"
  }]);

  assert.equal(result.changed, true);
  assert.equal(result.entry.sections.创始团队, entry.sections.创始团队);
  assert.equal(result.entry.companyIntroData.basicInfo.CEO, "");
  assert.match(result.changes[0].reason, /CEO 身份未/);
});

test("current snapshot cannot validate leadership roles", () => {
  const entry = {
    title: "测试公司",
    type: "公司",
    sections: { CEO: "张三" }
  };
  const result = sanitizeUnsupportedLeadershipRoles(entry, [{
    id: "src_current_1",
    title: "测试公司 当前正文快照",
    parsedText: "张三为公司CEO。"
  }, {
    id: "source_registry",
    parsedText: "法定代表人：张三。"
  }]);

  assert.equal(result.entry.sections.CEO, "");
});

test("historical entries without auditable source identity keep leadership fields", () => {
  const entry = {
    title: "测试公司",
    type: "公司",
    sections: { CEO: "张三" }
  };

  const result = sanitizeUnsupportedLeadershipRoles(entry, [{
    parsedText: "法定代表人：张三。"
  }]);

  assert.equal(result.changed, false);
  assert.equal(result.entry.sections.CEO, "张三");
});
