const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildCompanySimilarityFeatures,
  rankSimilarCompanies,
  scoreCompanySimilarity
} = require("../company-similarity/company-similarity-score-service.js");

function company(id, title, overrides = {}) {
  return {
    id,
    title,
    type: "公司",
    directoryCategories: [{ level1: "AI 与智能化", level2: "AIGC" }],
    sections: {
      核心业务: "视频生成模型与多模态内容创作工具",
      商业模式: "企业 API 调用与会员订阅"
    },
    companyIntroData: { basicInfo: { 公司阶段: "成长期" } },
    ...overrides
  };
}

test("company similarity score explains industry product business and stage overlap", () => {
  const result = scoreCompanySimilarity(
    company("company_1", "可灵AI"),
    company("company_2", "视频模型公司")
  );

  assert.equal(result.eligible, true);
  assert.ok(result.score > 0.9 && result.score < 1);
  assert.equal(result.rawScorePercent, Math.round(result.score * 100));
  assert.equal(result.scorePercent, result.matchPercent);
  assert.ok(result.matchPercent >= 75);
  assert.equal(result.matchLevel, "strong");
  assert.deepEqual(result.reasons.map((item) => item.dimension), [
    "productLane",
    "industry",
    "product",
    "businessModel",
    "stage"
  ]);
});

test("company similarity separates ranking score from calibrated display match", () => {
  const result = scoreCompanySimilarity(
    company("company_1", "可灵AI", {
      directoryCategories: [
        { level1: "AI 与智能化", level2: "AIGC" },
        { level1: "AI 与智能化", level2: "大模型" }
      ],
      sections: {
        核心业务: "视频生成模型与多模态内容创作工具",
        商业模式: "影视会员订阅"
      },
      companyIntroData: { basicInfo: { 公司阶段: "成长期" } }
    }),
    company("company_2", "同类公司", {
      directoryCategories: [
        { level1: "AI 与智能化", level2: "AIGC" },
        { level1: "AI 与智能化", level2: "大模型" }
      ],
      sections: {
        核心业务: "视频生成模型与内容创作套件",
        商业模式: "影视项目授权"
      },
      companyIntroData: { basicInfo: { 公司阶段: "B轮" } }
    })
  );

  assert.equal(result.rawScorePercent, Math.round(result.score * 100));
  assert.equal(result.matchPercent % 5, 0);
  assert.equal(Object.hasOwn(result, "rawScorePercent"), true);
  assert.equal(Object.hasOwn(result, "matchPercent"), true);
  assert.equal(result.matchLevel, "strong");
});

test("company similarity ignores missing-field placeholder terms in business model", () => {
  const result = scoreCompanySimilarity(
    company("company_1", "目标", {
      sections: { 核心业务: "视频生成模型", 商业模式: "当前来源未找到可确认信息" }
    }),
    company("company_2", "候选", {
      sections: { 核心业务: "视频生成模型", 商业模式: "当前来源未找到可确认信息" }
    })
  );

  assert.equal(result.dimensions.businessModel, 0);
  assert.doesNotMatch(result.reasons.map((item) => item.label).join("；"), /找到|确认|信息/);
});

test("company similarity removes complete no-evidence placeholders before tokenization", () => {
  const features = buildCompanySimilarityFeatures(company("company_1", "目标", {
    sections: {
      核心业务: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      产品与服务: "视频生成模型。当前来源未找到相关可确认信息，需补充材料或人工核验。",
      商业模式: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    }
  }));

  assert.deepEqual(features.businessTerms, []);
  assert.equal(features.productTerms.includes("视频"), true);
  assert.equal(features.productTerms.includes("模型"), true);
  assert.equal(features.productTerms.includes("补充"), false);
  assert.equal(features.productTerms.includes("材料"), false);
  assert.equal(features.productTerms.includes("人工"), false);
});

test("company similarity excludes weak candidates without industry or product overlap", () => {
  const target = company("company_1", "可灵AI");
  const candidates = [
    company("company_2", "视频模型公司"),
    company("company_3", "医药公司", {
      directoryCategories: [{ level1: "医疗健康", level2: "创新药" }],
      sections: { 核心业务: "小分子创新药研发", 商业模式: "药品授权合作" },
      companyIntroData: { basicInfo: { 公司阶段: "临床阶段" } }
    })
  ];

  assert.deepEqual(rankSimilarCompanies(target, candidates).map((item) => item.company.id), ["company_2"]);
});

test("company similarity explanations remove generic company prose terms", () => {
  const result = scoreCompanySimilarity(company("company_1", "目标"), company("company_2", "候选", {
    sections: {
      核心业务: "一家人工智能公司，研发视频生成模型和内容创作工具",
      商业模式: "收入主要来源于企业 API 和会员订阅"
    }
  }));
  const labels = result.reasons.map((item) => item.label).join("；");

  assert.doesNotMatch(labels, /一家|研发|来源|收入|人工智能/);
  assert.match(labels, /视频|生成|模型/);
});

test("company similarity rejects cross-industry candidates even when generic product terms overlap", () => {
  const result = scoreCompanySimilarity(
    company("company_1", "AI公司"),
    company("company_2", "能源公司", {
      directoryCategories: [{ level1: "新能源", level2: "氢能" }],
      sections: {
        核心业务: "视频数据生成模型内容系统",
        商业模式: "企业 API 调用与会员订阅"
      }
    })
  );

  assert.equal(result.eligible, false);
});

test("company similarity rejects a different primary lane without explicit competition evidence", () => {
  const result = scoreCompanySimilarity(
    company("company_1", "视频生成", {
      directoryCategories: [{ level1: "AI 与智能化", level2: "AIGC" }]
    }),
    company("company_2", "视频理解", {
      directoryCategories: [{ level1: "AI 与智能化", level2: "AI 应用" }]
    })
  );

  assert.equal(result.eligible, false);
});

test("company similarity accepts a shared exact lane with strong product evidence across different primary categories", () => {
  const xsky = company("xsky", "星辰天合", {
    directoryCategories: [
      { level1: "AI 与智能化", level2: "AI Infra" },
      { level1: "企业服务", level2: "IT 运维" }
    ],
    sections: {
      投资领域: "AI 与智能化：AI Infra",
      核心业务: "软件定义存储、分布式存储、统一存储与对象存储平台",
      商业模式: "企业软件授权与存储一体机销售"
    }
  });
  const sandstone = company("sandstone", "杉岩数据", {
    directoryCategories: [
      { level1: "AI 与智能化", level2: "数据智能" },
      { level1: "企业服务", level2: "IT 运维" }
    ],
    sections: {
      投资领域: "AI 与智能化：数据智能",
      核心业务: "企业级软件定义存储、分布式存储、统一存储与对象存储产品",
      商业模式: "存储产品销售与渠道合作"
    }
  });

  const result = scoreCompanySimilarity(xsky, sandstone);

  assert.equal(buildCompanySimilarityFeatures(xsky).primaryCategory, "AI 与智能化 / AI Infra");
  assert.equal(buildCompanySimilarityFeatures(sandstone).primaryCategory, "AI 与智能化 / 数据智能");
  assert.equal(result.eligible, true);
  assert.ok(result.reasons.some((reason) => reason.matches.includes("企业服务 / IT 运维")));
  assert.ok(result.reasons.find((reason) => reason.dimension === "product").matches.length >= 4);
});

test("company similarity still rejects a shared exact lane with weak product evidence across different primary categories", () => {
  const target = company("target", "目标", {
    directoryCategories: [
      { level1: "AI 与智能化", level2: "AI Infra" },
      { level1: "企业服务", level2: "IT 运维" }
    ],
    sections: {
      投资领域: "AI 与智能化：AI Infra",
      核心业务: "对象存储备份",
      商业模式: "软件授权"
    }
  });
  const candidate = company("candidate", "候选", {
    directoryCategories: [
      { level1: "企业服务", level2: "数据分析" },
      { level1: "企业服务", level2: "IT 运维" }
    ],
    sections: {
      投资领域: "企业服务：数据分析",
      核心业务: "对象存储备份",
      商业模式: "项目销售"
    }
  });

  const result = scoreCompanySimilarity(target, candidate);

  assert.equal(result.eligible, false);
  assert.ok(result.reasons.find((reason) => reason.dimension === "product").matches.length < 4);
});

test("company similarity rejects a shared category supported only by generic prose", () => {
  const result = scoreCompanySimilarity(
    company("company_1", "AI公司", {
      sections: { 核心业务: "专注系列能力架构解决方案", 商业模式: "销售合作模式" }
    }),
    company("company_2", "误分类公司", {
      sections: { 核心业务: "专注系列能力架构解决方案", 商业模式: "销售合作模式" }
    })
  );

  assert.equal(result.eligible, false);
  assert.equal(result.dimensions.product, 0);
});

test("company similarity corpus weighting ranks rare product terms above ubiquitous terms", () => {
  const target = company("target", "目标", {
    sections: {
      核心业务: "模型算法引擎视频渲染",
      商业模式: "企业订阅授权"
    }
  });
  const common = company("common", "泛词公司", {
    sections: {
      核心业务: "模型算法数据引擎",
      商业模式: "企业订阅服务"
    }
  });
  const specific = company("specific", "视频公司", {
    sections: {
      核心业务: "视频渲染内容工具",
      商业模式: "企业项目授权"
    }
  });
  const fillers = Array.from({ length: 8 }, (_, index) => company(`filler_${index}`, `泛词样本${index}`, {
    sections: {
      核心业务: "模型算法行业引擎",
      商业模式: "企业服务"
    }
  }));

  const ranked = rankSimilarCompanies(target, [common, specific, ...fillers], {
    limit: 10,
    threshold: 0.2
  });

  assert.equal(ranked[0].company.id, "specific");
  assert.equal(ranked.some((item) => item.company.id === "common"), false);
});

test("company similarity does not recommend fintech peers from boilerplate overlap alone", () => {
  const target = company("super", "SuperPlane", {
    directoryCategories: [{ level1: "金融科技", level2: "支付" }],
    sections: {
      投资领域: "金融科技 / 支付",
      核心业务: "酒店和航班优惠预订、返现信用卡、会员订阅、现金预支和日常消费折扣",
      公司定位: "旗下会员计划增长较快，过去八年经历战略转型并获得Fast 500奖项",
      商业模式: "旅行预订佣金、会员费、信用卡交换费和现金预支费用"
    }
  });
  const candidates = [
    company("ant", "蚂蚁国际", {
      directoryCategories: [{ level1: "金融科技", level2: "支付" }],
      sections: {
        投资领域: "金融科技 / 支付",
        核心业务: "跨境支付聚合、商户收单、跨境资金管理和外汇服务",
        公司定位: "旗下业务覆盖全球消费者账户和金融服务",
        商业模式: "交易手续费、商户服务费和外汇管理"
      }
    }),
    company("addi", "Addi", {
      directoryCategories: [{ level1: "金融科技", level2: "支付" }],
      sections: {
        投资领域: "金融科技 / 支付",
        核心业务: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
        公司定位: "过去五年增长较快，入选Fast Company榜单，收入超过1.5亿美元",
        商业模式: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
      }
    })
  ];

  const ranked = rankSimilarCompanies(target, candidates);

  assert.deepEqual(ranked, []);
});

test("company similarity prioritizes explicit video-generation competitors across broad categories", () => {
  const target = company("kling", "可灵AI", {
    directoryCategories: [{ level1: "AI 与智能化", level2: "AI 应用" }],
    sections: {
      核心业务: "多模态视频生成模型，支持文生视频、图生视频和视频编辑",
      商业模式: "会员订阅与企业 API",
      竞争对手: "主要竞争对手包括 Runway、Google Veo 和 Seedance"
    }
  });
  const aishi = company("aishi", "爱诗科技", {
    companyAliases: ["爱诗"],
    directoryCategories: [
      { level1: "AI 与智能化", level2: "AIGC" },
      { level1: "AI 与智能化", level2: "大模型" }
    ],
    sections: {
      核心业务: "PixVerse 提供文生视频、图生视频和视频生视频模型",
      商业模式: "会员订阅与企业 API",
      竞争对手: "文生视频领域主要竞争对手包括快手可灵、Runway"
    }
  });
  const shengshu = company("shengshu", "生数科技", {
    companyAliases: ["生数"],
    directoryCategories: [{ level1: "AI 与智能化", level2: "大模型" }],
    sections: {
      核心业务: "Vidu 多模态视频生成模型，支持文生视频与图生视频",
      商业模式: "MaaS、SaaS 与企业 API",
      竞争对手: "AI视频生成领域竞争对手包括快手旗下可灵和爱诗科技"
    }
  });
  const generic = company("generic", "泛AIGC公司", {
    directoryCategories: [{ level1: "AI 与智能化", level2: "AI 应用" }],
    sections: {
      核心业务: "面向营销团队提供图文内容生成和智能文案工具",
      商业模式: "企业订阅"
    }
  });

  const ranked = rankSimilarCompanies(target, [generic, aishi, shengshu], { limit: 5 });

  assert.deepEqual(ranked.slice(0, 2).map((item) => item.company.id), ["aishi", "shengshu"]);
  assert.ok(ranked[0].matchPercent >= 75);
  assert.ok(ranked[1].matchPercent >= 75);
  assert.equal(ranked[0].reasons[0].dimension, "competition");
});

test("company similarity keeps an explicitly named competitor when its profile is sparse", () => {
  const target = company("target", "目标公司", {
    sections: {
      核心业务: "视频生成模型与多模态内容创作工具",
      商业模式: "会员订阅",
      竞争对手: "主要竞争对手包括稀疏公司。"
    }
  });
  const sparseCompetitor = company("sparse", "稀疏公司", {
    directoryCategories: [],
    sections: { 核心业务: "生成式产品", 商业模式: "" }
  });

  const ranked = rankSimilarCompanies(target, [sparseCompetitor]);

  assert.equal(ranked[0].company.id, "sparse");
  assert.equal(ranked[0].matchPercent, 75);
  assert.equal(ranked[0].competition.targetMentionsCandidate, true);
});

test("company similarity rejects an adopted AI technology category and generic prose overlap", () => {
  const aishi = company("aishi", "爱诗科技", {
    directoryCategories: [
      { level1: "AI 与智能化", level2: "AIGC" },
      { level1: "AI 与智能化", level2: "大模型" }
    ],
    sections: {
      核心业务: "文生视频、图生视频和实时视频模型，服务内容创作者",
      商业模式: "会员订阅与企业 API",
      竞争对手: "主要竞争对手包括可灵AI和Runway"
    },
    companyIntroData: { basicInfo: { 公司阶段: "C轮" } }
  });
  const bambu = company("bambu", "拓竹", {
    directoryCategories: [
      { level1: "先进制造", level2: "3D 打印" },
      { level1: "AI 与智能化", level2: "大模型" }
    ],
    sections: {
      核心业务: "桌面级3D打印机，接入大模型帮助用户生成免费模型，提升创作速度",
      商业模式: "销售3D打印机与耗材，社区模型免费使用"
    },
    companyIntroData: { basicInfo: { 公司阶段: "C轮" } }
  });

  const result = scoreCompanySimilarity(aishi, bambu);

  assert.equal(result.competition.explicit, false);
  assert.equal(result.eligible, false);
  assert.equal(result.dimensions.stage, 1);
  assert.ok(result.matchPercent < 60);
});

test("company similarity stage only breaks ranking ties and does not change percentages", () => {
  const target = company("target", "目标", {
    companyIntroData: { basicInfo: { 公司阶段: "C轮" } }
  });
  const sameStage = company("same", "同阶段", {
    companyIntroData: { basicInfo: { 公司阶段: "C轮" } }
  });
  const differentStage = company("different", "不同阶段", {
    companyIntroData: { basicInfo: { 公司阶段: "A轮" } }
  });

  const sameResult = scoreCompanySimilarity(target, sameStage);
  const differentResult = scoreCompanySimilarity(target, differentStage);
  const ranked = rankSimilarCompanies(target, [differentStage, sameStage]);

  assert.equal(sameResult.score, differentResult.score);
  assert.equal(sameResult.matchPercent, differentResult.matchPercent);
  assert.deepEqual(ranked.map((item) => item.company.id), ["same", "different"]);
});

test("company similarity excludes Xintong Semiconductor from Huixin Laser and ranks GPU peers first", () => {
  const xintong = company("xintong", "芯瞳半导体", {
    directoryCategories: [{ level1: "半导体与硬件", level2: "芯片设计" }],
    sections: {
      核心业务: "自主研发 GPU 与 GPGPU 图形处理器，面向图形渲染和 AI 计算",
      商业模式: "芯片销售与软件生态合作",
      竞争对手: "主要竞争对手包括壁仞科技、摩尔线程、沐曦和景嘉微"
    }
  });
  const huixin = company("huixin", "慧芯激光", {
    directoryCategories: [{ level1: "半导体与硬件", level2: "芯片设计" }],
    sections: {
      核心业务: "研发 VCSEL、DFB 激光器和 EML 光通信芯片",
      商业模式: "芯片销售与客户定制"
    }
  });
  const opticalInterconnect = company("optical", "光联芯科", {
    directoryCategories: [{ level1: "半导体与硬件", level2: "芯片设计" }],
    sections: {
      核心业务: "核心产品为片间光互连硅光芯片与光引擎，用于 GPU 对 GPU 短距互连",
      商业模式: "目标客户主要为国内 GPU 企业，提供光互连芯片及解决方案"
    }
  });
  const gpuPeers = [
    company("biren", "壁仞科技", {
      directoryCategories: [{ level1: "半导体与硬件", level2: "芯片设计" }],
      sections: { 核心业务: "通用 GPU 与 GPGPU 加速芯片", 商业模式: "芯片销售" }
    }),
    company("moore", "摩尔线程", {
      directoryCategories: [{ level1: "半导体与硬件", level2: "芯片设计" }],
      sections: { 核心业务: "全功能 GPU 图形处理器", 商业模式: "芯片销售" }
    }),
    company("meta", "沐曦", {
      directoryCategories: [{ level1: "半导体与硬件", level2: "芯片设计" }],
      sections: { 核心业务: "高性能 GPU 与 AI 计算芯片", 商业模式: "芯片销售" }
    }),
    company("jingjia", "景嘉微", {
      directoryCategories: [{ level1: "半导体与硬件", level2: "芯片设计" }],
      sections: { 核心业务: "自主 GPU 图形处理芯片", 商业模式: "芯片销售" }
    })
  ];

  const falsePositive = scoreCompanySimilarity(xintong, huixin);
  const opticalFalsePositive = scoreCompanySimilarity(xintong, opticalInterconnect);
  const ranked = rankSimilarCompanies(xintong, [huixin, opticalInterconnect, ...gpuPeers], { limit: 6 });

  assert.equal(falsePositive.eligible, false);
  assert.ok(falsePositive.matchPercent <= 55);
  assert.equal(opticalFalsePositive.eligible, false);
  assert.ok(opticalFalsePositive.matchPercent <= 55);
  assert.deepEqual(
    new Set(ranked.map((item) => item.company.id)),
    new Set(["biren", "moore", "meta", "jingjia"])
  );
  assert.equal(ranked.some((item) => item.company.id === "huixin"), false);
  assert.equal(ranked.some((item) => item.company.id === "optical"), false);
  assert.equal(ranked.every((item) => item.reasons.some((reason) => reason.dimension === "competition")), true);
});
