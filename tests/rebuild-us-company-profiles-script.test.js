const assert = require("node:assert/strict");
const test = require("node:test");
const {
  parseArgs,
  rebuildCompany,
  selectTargets
} = require("../scripts/rebuild-us-company-profiles.js");

test("US profile rebuild script defaults to dry-run and filters targets", async () => {
  const options = parseArgs(["--ai", "--refresh-sources", "--name", "Lama AI", "--limit", "5"]);
  assert.equal(options.execute, false);
  assert.equal(options.ai, true);
  assert.equal(options.refreshSources, true);
  assert.deepEqual(options.targetSections, []);
  assert.deepEqual(options.names, ["Lama AI"]);
  assert.equal(options.limit, 5);

  const targets = await selectTargets({
    readUsCompanyRecords: async () => [
      { id: "us_lama", title: "Lama AI" },
      { id: "us_appsflyer", title: "AppsFlyer" }
    ]
  }, options);

  assert.deepEqual(targets.map((item) => item.id), ["us_lama"]);
});

test("US profile rebuild AI mode replaces generated fields and preserves omitted existing sections", async () => {
  let storedCompany = null;
  const store = {
    readUsCompanyById: async (companyId) => ({
      id: companyId,
      title: "Lama AI",
      type: "US公司",
      summary: "Lama AI provides an AI-native loan origination platform.",
      sections: {
        商业模式: "commercial lending",
        产品与服务: "platform for SMB and commercial lending",
        技术与能力: "AI-native loan origination platform for SMB and commercial lending"
      },
      sourceMaterials: [{
        sourceTitle: "Lama AI source",
        sourceUrl: "https://example.com/lama",
        text: "Lama AI provides an AI-native loan origination platform for SMB and commercial lending."
      }]
    }),
    readUsCompanySources: async () => [{ id: "source_1", url: "https://example.com/lama" }],
    readUsCompanyVersions: async () => [],
    upsertUsCompanyRecord: async (company) => {
      storedCompany = company;
      return { ok: true, companyId: company.id };
    },
    replaceUsCompanySupport: async () => ({ ok: true }),
    writeEntryRecord: async () => {
      throw new Error("US AI rebuild must not write ordinary entries");
    }
  };
  const aiProfileService = {
    generateUsCompanyProfile: async () => ({
      summary: "Lama AI 是一家面向中小企业和商业贷款机构的 AI 原生贷款发放平台。",
      companyIntro: "Lama AI 通过 AI 原生贷款发放平台，帮助中小企业和商业贷款机构提升贷款流程自动化水平。",
      sections: {
        公司简介: "Lama AI 是一家面向中小企业和商业贷款机构的 AI 原生贷款发放平台。",
        核心业务: "公司提供贷款发放平台，覆盖贷款申请、流程配置和审批自动化等场景。",
        商业模式: "公司面向银行、金融机构和商业贷款服务方提供软件平台，主要通过企业级软件服务形成收入。"
      },
      companyIntroData: {
        businessModel: { content: "公司面向银行、金融机构和商业贷款服务方提供企业级软件平台。" },
        progress: {
          overall: "总体经营情况：公司已进入商业化推进阶段。主营业务进展：主营业务围绕贷款发放自动化平台展开。",
          mainBusiness: "主营业务围绕贷款发放自动化平台展开。"
        }
      },
      formattedSections: {}
    })
  };

  const result = await rebuildCompany(store, { id: "us_lama", title: "Lama AI" }, {
    execute: true,
    ai: true,
    aiProfileService
  });

  assert.equal(result.changed, true);
  assert.equal(storedCompany.sections["商业模式"], "公司面向银行、金融机构和商业贷款服务方提供软件平台，主要通过企业级软件服务形成收入。");
  assert.equal(storedCompany.sections["核心业务"], "公司提供贷款发放平台，覆盖贷款申请、流程配置和审批自动化等场景。");
  assert.equal(storedCompany.sections["产品与服务"], "platform for SMB and commercial lending");
  assert.equal(storedCompany.sections["技术与能力"], "AI-native loan origination platform for SMB and commercial lending");
  assert.equal([
    "公司简介", "公司定位", "投资领域", "CEO", "创始团队", "核心业务", "产品与服务",
    "经营进展", "商业模式", "本轮融资", "融资历史", "财务与经营数据", "风险与问题", "观点",
    "竞争格局与差异化", "技术与产品壁垒"
  ].every((key) => Object.prototype.hasOwnProperty.call(storedCompany.sections, key)), true);
  assert.equal(storedCompany.sections["公司定位"], "Lama AI 是一家面向中小企业和商业贷款机构的 AI 原生贷款发放平台。");
  assert.match(storedCompany.companyIntro, /贷款发放平台/);
  assert.match(storedCompany.companyIntro, /经营进展/);
  assert.match(storedCompany.companyIntro, /总体经营情况/);
  assert.match(storedCompany.companyIntro, /主营业务进展/);
});

test("US targeted investment analysis snapshots first and preserves unrelated sections", async () => {
  const calls = [];
  let storedCompany = null;
  const existing = {
    id: "us_investment",
    title: "Investment AI",
    type: "US公司",
    summary: "Investment AI 是一家企业软件公司。",
    companyIntro: "Investment AI 面向企业提供软件。",
    companyIntroData: { basicInfo: { 公司名称: "Investment AI", CEO: "Alice" } },
    sections: {
      核心业务: "提供企业软件。",
      风险与问题: "客户集中度仍需观察。"
    }
  };
  const store = {
    readUsCompanyById: async () => existing,
    readUsCompanySources: async () => [{ id: "source_1", url: "https://example.com/investment" }],
    readUsCompanyVersions: async () => [],
    recordUsCompanyVersion: async ({ company, source }) => {
      calls.push(["version", company.sections.核心业务, source]);
      return { ok: true, id: "version_before" };
    },
    upsertUsCompanyRecord: async (company) => {
      calls.push(["write", company.sections.竞争格局与差异化]);
      storedCompany = company;
      return { ok: true };
    },
    replaceUsCompanySupport: async () => {
      throw new Error("targeted analysis must not replace all support records");
    }
  };
  const aiProfileService = {
    generateUsCompanyProfile: async ({ context }) => {
      assert.deepEqual(context.targetSections, ["竞争格局与差异化", "技术与产品壁垒"]);
      return {
        sections: {
          竞争格局与差异化: "直接竞品提供本地部署，公司差异在跨云审计能力。[S1]",
          技术与产品壁垒: "专有评测数据持续反馈模型排序，形成数据闭环。[S1]"
        }
      };
    }
  };

  const result = await rebuildCompany(store, existing, {
    execute: true,
    ai: true,
    targetSections: ["竞争格局与差异化", "技术与产品壁垒"],
    aiProfileService
  });

  assert.deepEqual(calls.map((item) => item[0]), ["version", "write"]);
  assert.equal(result.versionId, "version_before");
  assert.deepEqual(result.remainingTargetSections, []);
  assert.equal(storedCompany.sections.核心业务, "提供企业软件。");
  assert.equal(storedCompany.sections.风险与问题, "客户集中度仍需观察。");
  assert.equal(storedCompany.companyIntro, existing.companyIntro);
  assert.deepEqual(storedCompany.companyIntroData, existing.companyIntroData);
});

test("US profile rebuild AI mode replaces stale issue sections and preserves unresolved issues", async () => {
  let storedCompany = null;
  const store = {
    readUsCompanyById: async (companyId) => ({
      id: companyId,
      title: "Tripo AI",
      type: "US公司",
      summary: "Tripo AI 是一家美国创业公司，英文资料显示其业务定位为「Tripo AI Raises $150 Million in Series A3 Financing」，中文表述需由 AI 整理补全。",
      oneLinerZh: "Tripo AI 是一家美国创业公司，英文资料显示其业务定位为「Tripo AI Raises $150 Million in Series A3 Financing」，中文表述需由 AI 整理补全。",
      enrichmentError: "AI 整理判断为非美国公司",
      verificationIssues: ["来源中未提供公司业务描述"],
      fundingFactsVersion: 1,
      fundingClaims: [],
      sections: {
        "US雷达核验问题": "1. AI 整理判断为非美国公司",
        "资料核验问题": "1. 旧资料不足",
        "公司定位": "Tripo AI 是一家美国创业公司，英文资料显示其业务定位为「Tripo AI Raises $150 Million in Series A3 Financing」，中文表述需由 AI 整理补全。",
        "本轮融资": "| 时间 | 轮次 | 金额 |\n| --- | --- | --- |\n| 2026年7月 | A3轮 | 1.5亿美元 |"
      },
      sourceMaterials: [{
        sourceTitle: "Tripo AI source",
        sourceUrl: "https://example.com/tripo",
        text: "Tripo AI builds an AI 3D generation platform and raised $150 million."
      }]
    }),
    readUsCompanySources: async () => [{ id: "source_1", url: "https://example.com/tripo" }],
    readUsCompanyVersions: async () => [],
    upsertUsCompanyRecord: async (company) => {
      storedCompany = company;
      return { ok: true, companyId: company.id };
    },
    replaceUsCompanySupport: async () => ({ ok: true })
  };
  const aiProfileService = {
    generateUsCompanyProfile: async () => ({
      summary: "Tripo AI 是一家提供 AI 3D 内容生成平台的公司。",
      sections: {
        "公司简介": "Tripo AI 是一家提供 AI 3D 内容生成平台的公司。",
        "核心业务": "公司提供从文本或图片生成 3D 内容的工具。"
      },
      companyIntroData: {},
      formattedSections: {}
    })
  };

  const result = await rebuildCompany(store, { id: "us_tripo", title: "Tripo AI" }, {
    execute: true,
    ai: true,
    aiProfileService
  });

  assert.equal(result.changed, true);
  assert.equal(storedCompany.sections["US雷达核验问题"], "1. 来源中未提供公司业务描述");
  assert.equal(storedCompany.sections["资料核验问题"], undefined);
  assert.equal(storedCompany.enrichmentError, "");
  assert.deepEqual(storedCompany.verificationIssues, ["来源中未提供公司业务描述"]);
  assert.equal(storedCompany.sections["公司定位"], "Tripo AI 是一家提供 AI 3D 内容生成平台的公司。");
  assert.doesNotMatch(storedCompany.sections["公司定位"], /中文表述需由 AI 整理补全/);
  assert.equal(storedCompany.sections["本轮融资"], "");
  assert.equal(storedCompany.sections["融资历史"], "");
});

test("US profile rebuild writes only US company stores when executed", async () => {
  const calls = [];
  const store = {
    readUsCompanyById: async (companyId) => ({
      id: companyId,
      title: "Lama AI",
      type: "US公司",
      oneLinerZh: "Lama AI 是一家美国 AI 公司。",
      sourceMaterials: [{
        sourceTitle: "Lama AI source",
        sourceUrl: "https://example.com/lama",
        text: "Lama AI provides an AI agent platform for enterprise workflow automation."
      }]
    }),
    readUsCompanySources: async () => [{ id: "source_1", url: "https://example.com/lama", title: "Lama AI source" }],
    readUsCompanyVersions: async () => [{ id: "version_1", versionNo: 1 }],
    upsertUsCompanyRecord: async (company) => {
      calls.push(["upsertUsCompanyRecord", company.id, Object.keys(company.sections || {}).length]);
      return { ok: true, companyId: company.id };
    },
    replaceUsCompanySupport: async (companyId, sources, versions) => {
      calls.push(["replaceUsCompanySupport", companyId, sources.length, versions.length]);
      return { ok: true };
    },
    writeEntryRecord: async () => {
      throw new Error("US rebuild must not write ordinary entries");
    }
  };

  const result = await rebuildCompany(store, { id: "us_lama", title: "Lama AI" }, { execute: true });

  assert.equal(result.changed, true);
  assert.deepEqual(calls.map((item) => item[0]), ["upsertUsCompanyRecord", "replaceUsCompanySupport"]);
  assert.ok(result.after.sections > result.before.sections);
});

test("US profile rebuild emits final section trace after builder fills derived sections", async () => {
  const config = { WIKI_INGEST_SECTION_TRACE: "1", WIKI_INGEST_SECTION_TRACE_TITLE: "Trace AI" };
  const auditEvents = [];
  const store = {
    readUsCompanyById: async (companyId) => ({
      id: companyId,
      title: "Trace AI",
      type: "US公司",
      oneLinerZh: "Trace AI 是一家企业 AI 工作流自动化公司。",
      sourceMaterials: [{
        sourceTitle: "Trace AI source",
        sourceUrl: "https://example.com/trace",
        text: "Trace AI provides enterprise AI workflow automation."
      }]
    }),
    readUsCompanySources: async () => [],
    readUsCompanyVersions: async () => [],
    upsertUsCompanyRecord: async () => ({ ok: true }),
    replaceUsCompanySupport: async () => ({ ok: true })
  };
  const aiProfileService = {
    generateUsCompanyProfile: async () => ({
      summary: "Trace AI 是一家企业 AI 工作流自动化公司。",
      sections: {
        公司简介: "Trace AI 是一家企业 AI 工作流自动化公司。",
        核心业务: "公司提供企业 AI 工作流自动化平台。"
      },
      companyIntroData: {},
      formattedSections: {}
    })
  };

  await rebuildCompany(store, { id: "us_trace_ai", title: "Trace AI" }, {
    readRuntimeEnv: key => config[key],
    execute: true,
    ai: true,
    aiProfileService,
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail })
  });

  const finalTrace = auditEvents.find((event) => event.type === "us_company.section_trace" && event.detail.stage === "profile-built");
  assert.ok(finalTrace);
  assert.equal(finalTrace.detail.sections["公司定位"].length > 0, true);
  assert.equal(finalTrace.detail.sections["核心业务"].length > 0, true);
  assert.equal(finalTrace.detail.sections["产品与服务"].length, 0);
});

test("US profile rebuild preserves richer existing evidence and sections", async () => {
  let storedCompany = null;
  const richEvidence = Array.from({ length: 3 }, (_, index) => ({
    fieldKey: `field_${index}`,
    fieldLabel: `字段 ${index}`,
    valuePreview: `value ${index}`,
    status: "verified"
  }));
  const store = {
    readUsCompanyById: async (companyId) => ({
      id: companyId,
      title: "AppsFlyer",
      type: "US公司",
      sections: {
        公司简介: "AppsFlyer 是营销衡量平台。",
        核心业务: "提供归因、衡量和分析工具。"
      },
      companyIntroData: {
        basicInfo: {
          公司名称: "AppsFlyer",
          CEO: "Oren Kaniel"
        }
      },
      fieldEvidence: richEvidence,
      sourceMaterials: [{
        sourceTitle: "AppsFlyer source",
        sourceUrl: "https://example.com/appsflyer",
        text: "AppsFlyer provides marketing measurement and attribution software."
      }]
    }),
    readUsCompanySources: async () => [{ id: "source_1", url: "https://example.com/appsflyer" }],
    readUsCompanyVersions: async () => [],
    upsertUsCompanyRecord: async (company) => {
      storedCompany = company;
      return { ok: true, companyId: company.id };
    },
    replaceUsCompanySupport: async () => ({ ok: true })
  };

  const result = await rebuildCompany(store, { id: "us_appsflyer", title: "AppsFlyer" }, { execute: true });

  assert.equal(result.changed, true);
  assert.equal(storedCompany.sections["核心业务"], "提供归因、衡量和分析工具。");
  assert.equal(storedCompany.companyIntroData.basicInfo.CEO, "Oren Kaniel");
  assert.ok(storedCompany.fieldEvidence.length >= 3);
  assert.ok(storedCompany.fieldEvidence.some((item) => item.fieldLabel === "公司介绍"));
  assert.equal(storedCompany.fieldEvidence.some((item) => item.fieldLabel === "引用源"), false);
});
