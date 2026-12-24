const test = require("node:test");
const assert = require("node:assert/strict");
const { computeDraftQuality: computeQuality, hasCeoStructure } = require("../quality/draft-quality-service.js");
const { createCompanyDraftQualityPolicy } = require("../company/public.js");
const companyQualityPolicy = createCompanyDraftQualityPolicy();
const computeDraftQuality = (input) => computeQuality({ ...input, companyQualityPolicy });

test("computeDraftQuality blocks incomplete timed-out company generation", () => {
  const quality = computeDraftQuality({
    draft: {
      type: "公司",
      title: "Acme",
      summary: "Acme 提供企业软件服务。",
      companyIntro: "Acme 提供企业软件服务，并面向企业客户提供知识管理产品。",
      companyIntroData: {},
      sections: { 公司简介: "Acme 提供企业软件服务。" },
      generationState: { status: "incomplete", timeoutFailures: 2 }
    },
    sources: [{ parsedText: "Acme 提供企业软件服务，并面向企业客户提供知识管理产品。".repeat(3) }]
  });

  assert.equal(quality.status, "blocked");
  assert.equal(quality.findings.some((finding) => (
    finding.category === "company_generation_incomplete" && finding.severity === "error"
  )), true);
});

test("computeDraftQuality keeps isolated model timeouts as non-blocking warnings", () => {
  const quality = computeDraftQuality({
    draft: {
      type: "公司",
      title: "Acme",
      summary: "Acme 提供企业软件服务。",
      companyIntro: "Acme 提供企业软件服务，并面向企业客户提供知识管理产品。",
      companyIntroData: {},
      sections: { 公司简介: "Acme 提供企业软件服务。" },
      generationState: { status: "degraded", timeoutFailures: 1 }
    },
    sources: [{ parsedText: "Acme 提供企业软件服务，并面向企业客户提供知识管理产品。".repeat(3) }]
  });

  assert.equal(quality.findings.some((finding) => (
    finding.category === "company_generation_incomplete"
  )), false);
  assert.equal(quality.findings.some((finding) => (
    finding.category === "company_generation_degraded" && finding.severity === "warn"
  )), true);
});

test("computeDraftQuality lets radar content gates decide after model circuit opens", () => {
  const quality = computeDraftQuality({
    qualityProfile: "financing_radar",
    draft: {
      type: "公司",
      title: "Acme",
      summary: "Acme 提供企业软件服务。",
      companyIntro: "Acme 提供企业软件服务，并面向企业客户提供知识管理、数据治理和流程自动化产品。".repeat(3),
      companyIntroData: {},
      sections: { 公司简介: "Acme 提供企业软件服务。" },
      fieldEvidence: [{
        fieldLabel: "公司简介",
        status: "verified",
        sources: [{ sourceId: "src1", sourceTrust: "official" }]
      }],
      generationState: {
        status: "incomplete",
        circuitOpen: true,
        budgetExceeded: false,
        timeoutFailures: 3
      }
    },
    sources: [{ id: "src1", parsedText: "Acme 提供企业软件服务，并面向企业客户提供知识管理产品。".repeat(3) }]
  });

  assert.equal(quality.findings.some((finding) => (
    finding.category === "company_generation_incomplete"
  )), false);
  assert.equal(quality.findings.some((finding) => (
    finding.category === "company_generation_degraded" && finding.severity === "warn"
  )), true);
});

test("computeDraftQuality blocks a financing radar draft when both financing sections are empty", () => {
  const quality = computeDraftQuality({
    qualityProfile: "financing_radar",
    draft: {
      type: "公司",
      title: "昉擎科技",
      summary: "昉擎科技是一家AI芯片公司。",
      companyIntro: "昉擎科技是一家聚焦AI计算系统研发的企业，面向大模型训练和推理提供计算产品。".repeat(3),
      sections: { 公司简介: "昉擎科技是一家AI芯片公司。", 本轮融资: "", 融资历史: "" },
      fieldEvidence: [{
        fieldLabel: "公司简介",
        status: "verified",
        sources: [{ sourceId: "src1", sourceTrust: "media_database" }]
      }]
    },
    sources: [{ id: "src1", parsedText: "昉擎科技完成A1轮融资，本轮由徐汇资本参与投资。".repeat(5) }]
  });

  assert.equal(quality.status, "blocked");
  assert.equal(quality.findings.some((finding) => (
    finding.category === "financing_radar_financing_missing" && finding.severity === "error"
  )), true);
});

test("computeDraftQuality flags source dumps and dirty source text", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "基流科技",
      type: "公司",
      summary: "基流科技是一家 AI 算力公司。",
      companyIntro: "[S1] 基流科技 官网升级维护公告 系统升级中 [S2] 21世纪经济报道记者 孙燕 递表港交所。",
      sections: { CEO: "胡效赫，董事长兼CEO。" },
      sourceIds: ["src1"]
    },
    sources: [{
      id: "src1",
      title: "网页",
      parsedText: "首页 新闻 体育 财经 新浪首页 %E6%B5%8B%E8%AF%95%E5%85%AC%E5%8F%B8 正文。"
    }],
    minParsedTextLength: 10
  });

  assert.equal(quality.status, "blocked");
  assert.ok(quality.score < 100);
  assert.ok(quality.findings.some((finding) => finding.category === "dirty_source_text"));
  assert.ok(quality.findings.some((finding) => finding.category === "company_intro_source_dump"));
  assert.ok(quality.findings.some((finding) => finding.category === "thin_ceo_profile"));
});

test("computeDraftQuality blocks transaction terms in company intro", () => {
  const quality = computeDraftQuality({
    draft: {
      type: "公司",
      companyIntro: "受让 pre-A轮 老股 715.3w RMB。## [Key Terms] 主要条款：反稀释、优先认购权、老股权利。",
      sections: {
        CEO: "陈东坡，浙江大学博士，曾任上海交通大学副教授，现任董事长兼CEO。"
      }
    },
    sources: [{ title: "memo.pdf", parsedText: "川土微是一家专注模拟芯片研发设计与销售的公司。" }]
  });

  assert.equal(quality.status, "blocked");
  assert.ok(quality.findings.some((finding) => finding.category === "company_intro_source_dump"));
});

test("computeDraftQuality blocks no-evidence placeholder sources", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "杉岩数据",
      type: "公司",
      summary: "公司名称：杉岩数据 系统已找到候选 URL，但未获得可直接引用的网页正文。",
      companyIntro: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      sections: {
        CEO: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
      }
    },
    sources: [{
      id: "src1",
      title: "杉岩数据 空白入库",
      parsedText: "公司名称：杉岩数据 系统已找到候选 URL，但未获得可直接引用的网页正文。请只生成待补充的条目框架，各栏目写“当前来源未找到相关可确认信息，需补充材料或人工核验。”。"
    }],
    minParsedTextLength: 10
  });

  assert.equal(quality.status, "blocked");
  assert.ok(quality.findings.some((finding) => finding.category === "no_evidence_placeholder_source"));
  assert.ok(quality.findings.some((finding) => finding.category === "missing_info_placeholder"));
});

test("computeDraftQuality blocks search-summary-only evidence from auto publishing", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "测试公司",
      type: "公司",
      summary: "测试公司是一家企业软件公司。",
      companyIntro: "测试公司是一家企业软件公司，面向企业客户提供数据平台。",
      sections: {
        CEO: "张三，创始人兼CEO，曾任某云厂商负责人。"
      }
    },
    sources: [{
      id: "src1",
      title: "测试公司 搜索摘要",
      parsedText: "以下是搜索引擎返回的标题、URL 和摘要片段，仅作为待核验线索。可以用于生成待更新内容，但不得当作已发布事实；发布更新前需要人工打开 URL 核验或补充可解析材料。"
    }],
    minParsedTextLength: 10
  });

  assert.equal(quality.status, "blocked");
  assert.ok(quality.findings.some((finding) => finding.category === "no_evidence_placeholder_source"));
});

test("computeDraftQuality does not fatal-block placeholder text when usable public pages exist", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "阶跃星辰",
      type: "公司",
      summary: "阶跃星辰是一家自研通用大模型技术公司。",
      companyIntro: "阶跃星辰是一家自研通用大模型技术公司。",
      sections: {
        CEO: "姜大昕，创始人兼CEO，前微软全球副总裁、微软亚洲互联网工程院首席科学家。"
      }
    },
    sources: [{
      id: "src1",
      title: "阶跃星辰 空白入库",
      parsedText: "公司名称：阶跃星辰 系统已找到候选 URL，但未获得可直接引用的网页正文。请只生成待补充的条目框架。",
      publicPages: [{
        title: "阶跃星辰完成数亿美元B轮融资",
        rawText: "阶跃星辰已于近日完成B轮融资，总融资金额达数亿美元。此次融资有上海国有资本投资有限公司、腾讯投资、五源资本、启明创投等多家参与。"
      }]
    }],
    minParsedTextLength: 20
  });

  assert.equal(quality.findings.some((finding) => finding.category === "no_evidence_placeholder_source"), false);
  assert.equal(quality.findings.some((finding) => finding.category === "thin_ceo_profile"), false);
});

test("computeDraftQuality does not fatal-block mixed usable source text with no-evidence note", () => {
  const quality = computeDraftQuality({
    draft: {
      title: "启航氢能",
      type: "公司",
      summary: "启航氢能是一家电氢耦合装备研发生产商。",
      companyIntro: "启航氢能专注于电氢耦合技术及应用场景的装备研发、生产与销售。",
      sections: {
        CEO: "郑南峰院士、方晓亮院长牵头搭建嘉庚创新实验室氢能板块。",
        融资历史: "2026年7月，启航氢能完成A轮融资，厦门高新投领投。"
      }
    },
    sources: [{
      id: "src1",
      title: "启航氢能 融资雷达",
      parsedText: [
        "启航氢能专注于电氢耦合技术及应用场景的装备研发、生产与销售。",
        "近日，启航氢能完成A轮融资，本轮由厦门高新投领投。",
        "公司名称：启航氢能 系统已找到候选 URL，但未获得可直接引用的网页正文。请只生成待补充的条目框架，各栏目写“当前来源未找到相关可确认信息，需补充材料或人工核验。”。"
      ].join(" ")
    }],
    minParsedTextLength: 20,
    qualityProfile: "financing_radar"
  });

  assert.equal(quality.findings.some((finding) => finding.category === "no_evidence_placeholder_source"), false);
});

test("hasCeoStructure requires name plus education or career evidence", () => {
  assert.equal(hasCeoStructure("王潜，创始人兼CEO，本硕毕业于清华大学，曾在机器人实验室从事机器人学习研究。"), true);
  assert.equal(hasCeoStructure("姜大昕，创始人兼CEO，前微软全球副总裁、微软亚洲互联网工程院首席科学家。"), true);
  assert.equal(hasCeoStructure("拥有芯片研发设计经验20年以上，现任公司董事长兼CEO。"), false);
});

test("computeDraftQuality accepts expanded structured company intro", () => {
  const companyIntro = [
    "1. 一句话简介",
    "一句话简介：测试公司是一家企业知识库公司。",
    "",
    "2. 公司基本信息",
    "公司名称：测试公司；成立时间：2024年。",
    "",
    "3. 创始团队",
    "创始人背景：张三，创始人兼CEO，毕业于清华大学，曾任某云厂商负责人。",
    "",
    "5. 产品与服务",
    "核心产品：企业知识库和数据平台。"
  ].join("\n");
  const quality = computeDraftQuality({
    draft: {
      title: "测试公司",
      type: "公司",
      summary: "测试公司是一家企业知识库公司。",
      companyIntro,
      sections: {
        公司简介: "测试公司是一家企业知识库公司。",
        CEO: "张三，创始人兼CEO，毕业于清华大学，曾任某云厂商负责人。"
      }
    },
    sources: [{ id: "src1", title: "测试来源", parsedText: "测试公司是一家企业知识库公司，创始人张三毕业于清华大学。" }],
    minParsedTextLength: 10
  });

  assert.equal(quality.findings.some((finding) => finding.category === "company_intro_label_prefix"), false);
  assert.equal(quality.findings.some((finding) => finding.category === "company_intro_inline_headings"), false);
  assert.equal(quality.findings.some((finding) => finding.category === "repeated_text"), false);
});

test("computeDraftQuality sends conflicting field evidence to review without blocking", () => {
  const companyIntro = [
    "1. 一句话简介",
    "测试公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。",
    "",
    "2. 公司基本信息",
    "公司名称：测试公司；成立时间：2024年；总部地址：上海。",
    "",
    "3. 创始团队",
    "创始人兼CEO张三毕业于清华大学，曾任某云厂商知识平台负责人。",
    "",
    "5. 产品与服务",
    "核心产品包括企业知识库、资料入库流水线和行业研究工作台，服务企业内部研究、投融资和战略分析场景。"
  ].join("\n");
  const quality = computeDraftQuality({
    draft: {
      title: "测试公司",
      type: "公司",
      summary: "测试公司是一家企业知识库公司。",
      companyIntro,
      companyIntroData: {
        oneLine: {
          content: "测试公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。"
        },
        basicInfo: {
          公司名称: "测试公司",
          CEO: "张三",
          成立时间: "2024年",
          总部地址: "上海",
          所属行业: "企业知识库"
        },
        foundingTeam: {
          content: "创始人兼CEO张三毕业于清华大学，曾任某云厂商知识平台负责人。"
        },
        products: {
          content: "核心产品包括企业知识库、资料入库流水线和行业研究工作台。"
        }
      },
      sections: {
        CEO: "张三，创始人兼CEO，毕业于清华大学，曾任某云厂商负责人。"
      },
      fieldEvidence: [{
        fieldLabel: "融资历史",
        status: "conflict",
        conflicts: [{ kind: "round", values: ["A轮", "B轮"] }]
      }]
    },
    sources: [{ id: "src1", title: "测试来源", parsedText: `${companyIntro}\n测试公司是一家企业知识库公司，创始人张三毕业于清华大学。` }],
    minParsedTextLength: 10
  });

  assert.equal(quality.status, "review");
  assert.ok(quality.findings.some((finding) => finding.category === "company_evidence_conflict"));
});

test("computeDraftQuality sends weak material field evidence to review without blocking", () => {
  const companyIntro = [
    "1. 一句话简介",
    "测试公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。",
    "",
    "2. 公司基本信息",
    "公司名称：测试公司；成立时间：2024年；总部地址：上海。",
    "",
    "3. 创始团队",
    "创始人兼CEO张三毕业于清华大学，曾任某云厂商知识平台负责人。",
    "",
    "5. 产品与服务",
    "核心产品包括企业知识库、资料入库流水线和行业研究工作台，服务企业内部研究、投融资和战略分析场景。"
  ].join("\n");
  const quality = computeDraftQuality({
    draft: {
      title: "测试公司",
      type: "公司",
      summary: "测试公司是一家企业知识库公司。",
      companyIntro,
      companyIntroData: {
        oneLine: {
          content: "测试公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。"
        },
        basicInfo: {
          公司名称: "测试公司",
          CEO: "张三",
          成立时间: "2024年",
          总部地址: "上海",
          所属行业: "企业知识库"
        },
        foundingTeam: {
          content: "创始人兼CEO张三毕业于清华大学，曾任某云厂商知识平台负责人。"
        },
        products: {
          content: "核心产品包括企业知识库、资料入库流水线和行业研究工作台。"
        }
      },
      sections: {
        CEO: "张三，创始人兼CEO，毕业于清华大学，曾任某云厂商负责人。"
      },
      fieldEvidence: [{
        fieldLabel: "CEO",
        status: "weak"
      }]
    },
    sources: [{ id: "src1", title: "测试来源", parsedText: `${companyIntro}\n测试公司是一家企业知识库公司，创始人张三毕业于清华大学。` }],
    minParsedTextLength: 10
  });

  assert.equal(quality.status, "review");
  assert.ok(quality.findings.some((finding) => finding.category === "material_evidence_weak"));
});

test("computeDraftQuality caps repeated category penalties", () => {
  const dirtyText = [
    "首页 新闻 体育 财经 新浪首页",
    "%E6%B5%8B%E8%AF%95%E5%85%AC%E5%8F%B8",
    "source=pc_sina&utm_source=test&session=abc",
    "首页 新闻 产品 登录 注册 财经 体育 娱乐 科技 博客 图片 专栏 更多 收藏 邮箱 导航 ".repeat(4),
    "正文足够长，避免来源正文不足被一并计入。"
  ].join("\n");
  const quality = computeDraftQuality({
    draft: {
      title: "测试条目",
      type: "行业",
      summary: "测试条目用于验证同类质量问题的扣分封顶。"
    },
    sources: Array.from({ length: 4 }, (_, index) => ({
      id: `src${index}`,
      title: `脏来源${index}`,
      parsedText: dirtyText
    })),
    minParsedTextLength: 10
  });

  assert.equal(quality.status, "ready");
  assert.equal(quality.findings.filter((finding) => finding.category === "dirty_source_text").length, 4);
  assert.equal(quality.score, 76);
});

test("source-level evidence remains usable when an optional field is undisclosed", () => {
  for (const note of ["未披露投资方", "暂无收入数据", "创始人教育经历不详", "产品价格需人工核验"]) {
    for (const location of ["parsedText", "rawText", "rawMarkdown"]) {
      const body = `测试公司是一家企业软件公司，面向企业客户提供知识管理、资料检索和研究工具。公司成立于2024年，总部位于上海，采用软件订阅模式。2026年9月29日完成A轮融资，金额1000万元。${note}。`;
      const source = location === "parsedText" ? { parsedText: body } : { publicPages: [{ [location]: body }] };
      const quality = computeDraftQuality({ draft: { type: "公司", title: "测试公司", summary: "测试公司是一家企业软件公司。", companyIntro: body }, sources: [source] });
      assert.equal(quality.findings.some(item => item.category === "no_evidence_placeholder_source"), false, `${location}: ${note}`);
      assert.equal(quality.findings.some(item => item.category === "source_without_body"), false);
      assert.ok(quality.findings.some(item => item.category === "missing_info_placeholder"), "field-level warning remains visible");
    }
  }
});

test("source-level evidence still rejects empty bodies and complete placeholder documents", () => {
  for (const body of ["", "未披露。", "暂无相关信息。", "当前来源未找到相关可确认信息，需补充材料或人工核验。", "未披露。\n暂无相关信息。\n待人工确认。", "以下是搜索引擎返回的标题、URL 和摘要片段，仅作为待核验线索。不得当作已发布事实。"] ) {
    const quality = computeDraftQuality({ draft: { type: "公司", title: "测试公司", summary: "测试公司是一家企业软件公司。" }, sources: [{ parsedText: body }], minParsedTextLength: 10 });
    assert.ok(quality.findings.some(item => ["source_without_body", "no_evidence_placeholder_source"].includes(item.category)), body || "empty");
  }
});
