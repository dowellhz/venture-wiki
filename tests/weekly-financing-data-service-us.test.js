const test = require("node:test");
const assert = require("node:assert/strict");

const {
  collectWeeklyFinancingEvents,

} = require("../weekly-financing/weekly-financing-data-service.js");

test("collectWeeklyFinancingEvents normalizes CN and US radar candidates", () => {
  const events = collectWeeklyFinancingEvents({
    financingRadar: {
      candidates: [{
        id: "cn_1",
        companyName: "可立点科技",
        financingDate: "2026-07-02",
        round: "战略融资",
        amount: "未披露",
        investors: "力合科创、江苏中科智能院",
        industry: "机器人",
        summary: "面向银发经济的具身智能机器人公司。",
        sourceUrl: "https://example.cn/news",
        status: "已生成",
        autoIngestStatus: "succeeded",
        publishedEntryId: "entry_cn_1"
      }]
    },
    usCompanyRadar: {
      candidates: [{
        id: "us_1",
        nameEn: "Example AI",
        discoveredAt: "2026-07-01T12:00:00.000Z",
        fundingRound: "Series A",
        fundingAmount: "$20M",
        investors: ["Alpha Ventures"],
        industry: "AI infrastructure",
        summary: "Builds deployment tooling for AI agents.",
        sourceUrl: "https://example.com/funding",
        status: "published"
      }]
    }
  }, { from: "2026-06-26", to: "2026-07-02" });

  assert.equal(events.length, 2);
  assert.equal(events.find((event) => event.region === "CN").companyName, "可立点科技");
  assert.deepEqual(events.find((event) => event.region === "CN").investors, ["力合科创", "江苏中科智能院"]);
  assert.equal(events.find((event) => event.region === "OVERSEAS").companyName, "Example AI");
  assert.equal(events.every((event) => event.evidenceLevel !== "pending"), true);
});

test("collectWeeklyFinancingEvents routes foreign radar-origin entries to overseas", () => {
  const input = {
    entries: [{
      id: "entry_foreign",
      type: "公司",
      title: "Twelve Labs",
      status: "已发布",
      createdAt: "2026-07-02T07:56:47.754Z",
      sourceIds: ["src_foreign"],
      summary: "Twelve Labs builds video understanding models.",
      companyIntroData: {
        financing: {
          rounds: [{
            date: "2026年7月",
            round: "B轮",
            amount: "1亿美元",
            investors: "测试资本"
          }]
        }
      }
    }, {
      id: "entry_foreign_no_currency",
      type: "公司",
      title: "Wultra",
      status: "已发布",
      createdAt: "2026-07-02T07:56:47.754Z",
      sourceIds: ["src_foreign_no_currency"],
      summary: "Wultra builds security software.",
      companyIntroData: {
        financing: {
          rounds: [{
            date: "2026年7月",
            round: "天使轮",
            amount: "",
            investors: "测试资本"
          }]
        }
      }
    }],
    sources: [{
      id: "src_foreign",
      title: "Twelve Labs 融资雷达 2026-07-02",
      channel: "融资雷达 + 互联网自动补全"
    }, {
      id: "src_foreign_no_currency",
      title: "Wultra 融资雷达 2026-07-02",
      channel: "融资雷达 + 互联网自动补全"
    }]
  };
  const overseasEvents = collectWeeklyFinancingEvents(input, {
    from: "2026-06-26",
    to: "2026-07-02",
    region: "us"
  });
  const cnEvents = collectWeeklyFinancingEvents(input, {
    from: "2026-06-26",
    to: "2026-07-02",
    region: "cn"
  });

  assert.deepEqual(overseasEvents.map((event) => event.companyName).sort(), ["Twelve Labs", "Wultra"]);
  assert.equal(overseasEvents.every((event) => event.region === "OVERSEAS"), true);
  assert.deepEqual(cnEvents, []);
});

test("collectWeeklyFinancingEvents excludes manually added US radar candidates", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanyRadar: {
      candidates: [{
        id: "manual_1",
        nameEn: "Manual AI",
        fundingDate: "2026-07-01",
        fundingRound: "Series A",
        fundingAmount: "$20M",
        investors: ["Manual Ventures"],
        sourceUrl: "us-company-radar://manual/manual-ai",
        sourceType: "manual",
        discoverySource: "manual",
        candidateKey: "manual:manualai",
        status: "published_new"
      }, {
        id: "scan_1",
        nameEn: "Scanned AI",
        fundingDate: "2026-07-01",
        fundingRound: "Series A",
        fundingAmount: "$30M",
        investors: ["Radar Ventures"],
        sourceUrl: "https://example.com/scanned-ai-raises",
        sourceType: "funding_news",
        status: "published_new",
        publishedUsCompanyId: "us_scanned"
      }]
    }
  }, { from: "2026-06-26", to: "2026-07-02", region: "us" });

  assert.deepEqual(events.map((event) => event.companyName), ["Scanned AI"]);
});

test("collectWeeklyFinancingEvents excludes foreign-looking CN radar candidates without China evidence", () => {
  const events = collectWeeklyFinancingEvents({
    financingRadar: {
      candidates: [{
        id: "flare_like",
        companyName: "Flare Therapeutics",
        financingDate: "2026-07-02",
        round: "C轮",
        amount: "8500万美元",
        investors: ["Eventide Asset Management", "Lilly Ventures"],
        industry: "临床阶段生物技术研发商",
        summary: "Flare Therapeutics是一家临床阶段生物技术研发商，近日获得8500万美元C轮融资。",
        sourceUrl: "https://www.itjuzi.com/investevent/14699746",
        autoIngestStatus: "succeeded",
        publishedEntryId: "entry_flare"
      }, {
        id: "china_brand",
        companyName: "MiniMax",
        financingDate: "2026-07-02",
        round: "战略融资",
        amount: "未披露",
        summary: "MiniMax 是位于上海的人工智能创业公司。",
        sourceUrl: "https://www.itjuzi.com/investevent/14699000",
        autoIngestStatus: "succeeded",
        publishedEntryId: "entry_minimax"
      }]
    }
  }, { from: "2026-06-26", to: "2026-07-02" });

  assert.equal(events.length, 1);
  assert.equal(events[0].companyName, "MiniMax");
  assert.equal(events[0].region, "CN");
});

test("collectWeeklyFinancingEvents routes CN radar candidates with explicit US evidence to overseas", () => {
  const input = {
    financingRadar: {
      candidates: [{
        id: "us_from_cn",
        companyName: "Example Robotics",
        financingDate: "2026-07-02",
        round: "A轮",
        amount: "3000万美元",
        summary: "Example Robotics 是一家总部位于美国加州的机器人公司。",
        sourceUrl: "https://www.itjuzi.com/investevent/14699001",
        autoIngestStatus: "succeeded",
        publishedEntryId: "entry_example_robotics"
      }]
    }
  };
  const overseasEvents = collectWeeklyFinancingEvents(input, {
    from: "2026-06-26",
    to: "2026-07-02",
    region: "us"
  });
  const cnEvents = collectWeeklyFinancingEvents(input, {
    from: "2026-06-26",
    to: "2026-07-02",
    region: "cn"
  });

  assert.equal(overseasEvents.length, 1);
  assert.equal(overseasEvents[0].companyName, "Example Robotics");
  assert.equal(overseasEvents[0].region, "OVERSEAS");
  assert.equal(overseasEvents[0].sourceRegion, "CN");
  assert.equal(overseasEvents[0].regionResolution.countryCode, "US");
  assert.deepEqual(cnEvents, []);
});

test("collectWeeklyFinancingEvents includes persisted overseas company entries in overseas digest", () => {
  const events = collectWeeklyFinancingEvents({
    entries: [{
      id: "entry_appsflyer",
      type: "公司",
      title: "AppsFlyer",
      status: "已发布",
      companyRegion: "OVERSEAS",
      companyRegionDetails: {
        countryCode: "US",
        countryName: "海外",
        confidence: "high",
        evidence: "San Francisco"
      },
      createdAt: "2026-07-03T00:00:00.000Z",
      updatedAt: "2026-07-03T00:00:00.000Z",
      sourceIds: ["src_appsflyer"],
      summary: "AppsFlyer is a San Francisco based marketing analytics company.",
      companyIntroData: {
        basicInfo: {
          总部地址: "San Francisco, United States"
        },
        financing: {
          rounds: [{
            date: "2026-07-03",
            round: "E轮",
            amount: "10亿美元",
            investors: "Growth Fund"
          }]
        }
      }
    }],
    sources: [{
      id: "src_appsflyer",
      title: "AppsFlyer 融资雷达 2026-07-03",
      channel: "融资雷达 + 互联网自动补全",
      url: "https://example.com/appsflyer"
    }]
  }, { from: "2026-06-28", to: "2026-07-04", region: "us" });

  assert.equal(events.length, 1);
  assert.equal(events[0].companyName, "AppsFlyer");
  assert.equal(events[0].region, "OVERSEAS");
  assert.equal(events[0].sourceRegion, "OVERSEAS");
  assert.equal(events[0].regionResolution.reason, "公司持久化地区字段");
});

test("collectWeeklyFinancingEvents treats domestic-radar Singapore entries as CN report companies", () => {
  const input = {
    entries: [{
      id: "entry_polarisqb",
      type: "公司",
      title: "北极智源",
      status: "已发布",
      companyRegion: "OVERSEAS",
      companyRegionDetails: {
        countryCode: "SG",
        countryName: "新加坡",
        confidence: "high",
        evidence: "新加坡",
        classifierVersion: 1
      },
      createdAt: "2026-08-09T00:00:00.000Z",
      sourceIds: ["src_polarisqb"],
      companyIntroData: {
        basicInfo: { 总部地址: "新加坡" },
        financing: {
          rounds: [{
            date: "2026-08-09",
            round: "天使轮",
            amount: "未披露",
            investors: "锡创投旗下新加坡天使基金"
          }]
        }
      }
    }],
    sources: [{
      id: "src_polarisqb",
      title: "北极智源 融资雷达 2026-08-09",
      channel: "融资雷达 + 互联网自动补全",
      url: "https://www.itjuzi.com/investevent/14700000"
    }]
  };

  const cnEvents = collectWeeklyFinancingEvents(input, {
    from: "2026-08-03",
    to: "2026-08-09",
    region: "cn"
  });
  const overseasEvents = collectWeeklyFinancingEvents(input, {
    from: "2026-08-03",
    to: "2026-08-09",
    region: "overseas"
  });

  assert.equal(cnEvents.length, 1);
  assert.equal(cnEvents[0].companyName, "北极智源");
  assert.equal(cnEvents[0].region, "CN");
  assert.equal(cnEvents[0].regionResolution.reportPolicy, "domestic_radar_singapore");
  assert.equal(cnEvents[0].regionResolution.legalCountryCode, "SG");
  assert.deepEqual(overseasEvents, []);
});

test("collectWeeklyFinancingEvents refreshes stale automatic award-location classifications", () => {
  const input = {
    entries: [{
      id: "entry_shuye",
      type: "公司",
      title: "术也科技",
      status: "已发布",
      companyRegion: "OVERSEAS",
      companyRegionDetails: {
        countryCode: "GB",
        countryName: "英国",
        confidence: "medium",
        evidence: "伦敦设计金奖三大国际工业设计奖项； 公司",
        classifierVersion: 1
      },
      createdAt: "2026-08-04T00:00:00.000Z",
      sourceIds: ["src_shuye"],
      sections: {
        公司定位: "术也科技@Pette系列智能移液器已获得德国红点奖、伦敦设计金奖三大国际工业设计奖项；公司累计拥有85项以上知识产权。"
      },
      companyIntroData: {
        financing: {
          rounds: [{
            date: "2026-08-04",
            round: "A轮",
            amount: "未披露",
            investors: "太朴生命科学投资、万原点基金"
          }]
        }
      }
    }],
    sources: [{
      id: "src_shuye",
      title: "术也科技 融资雷达 2026-08-04",
      channel: "融资雷达 + 互联网自动补全"
    }]
  };

  const cnEvents = collectWeeklyFinancingEvents(input, {
    from: "2026-08-03",
    to: "2026-08-09",
    region: "cn"
  });
  const overseasEvents = collectWeeklyFinancingEvents(input, {
    from: "2026-08-03",
    to: "2026-08-09",
    region: "overseas"
  });

  assert.equal(cnEvents.length, 1);
  assert.equal(cnEvents[0].companyName, "术也科技");
  assert.equal(cnEvents[0].region, "CN");
  assert.deepEqual(overseasEvents, []);
});

test("collectWeeklyFinancingEvents keeps overseas-radar Singapore candidates overseas", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanyRadar: {
      candidates: [{
        id: "sg_overseas_radar",
        nameEn: "Singapore Cloud",
        headquarters: "Singapore",
        fundingDate: "2026-08-09",
        fundingRound: "Series A",
        fundingAmount: "$20M",
        investors: ["Global Ventures"],
        sourceUrl: "https://example.com/singapore-cloud-funding",
        sourceType: "funding_news",
        status: "published_new",
        publishedUsCompanyId: "us_singapore_cloud"
      }]
    }
  }, {
    from: "2026-08-03",
    to: "2026-08-09",
    region: "overseas"
  });

  assert.equal(events.length, 1);
  assert.equal(events[0].region, "OVERSEAS");
  assert.equal(events[0].companyName, "Singapore Cloud");
});

test("collectWeeklyFinancingEvents excludes CN and UNKNOWN company entries from overseas digest", () => {
  const company = (id, companyRegion) => ({
    id,
    type: "公司",
    title: id,
    status: "已发布",
    companyRegion,
    createdAt: "2026-07-03T00:00:00.000Z",
    companyIntroData: {
      financing: {
        rounds: [{
          date: "2026-07-03",
          round: "A轮",
          amount: "1000万美元",
          investors: "Test Capital"
        }]
      }
    }
  });
  const events = collectWeeklyFinancingEvents({
    entries: [company("China Co", "CN"), company("Unknown Co", "UNKNOWN")]
  }, { from: "2026-06-28", to: "2026-07-04", region: "us" });

  assert.deepEqual(events, []);
});

test("collectWeeklyFinancingEvents backfills US digest only from non-manual US company records", () => {
  const events = collectWeeklyFinancingEvents({
    entries: [{
      id: "entry_appsflyer",
      type: "公司",
      title: "AppsFlyer",
      status: "已发布",
      createdAt: "2026-07-03T00:00:00.000Z",
      companyIntroData: {
        financing: {
          rounds: [{
            date: "2026-07-03",
            round: "E轮",
            amount: "10亿美元",
            investors: "Growth Fund"
          }]
        }
      }
    }],
    usCompanies: [{
      id: "us_manual_anthropic",
      type: "US公司",
      title: "Anthropic",
      status: "已发布",
      sourceType: "manual",
      discoverySource: "manual",
      candidateKey: "manual:anthropic",
      sourceUrl: "us-company-radar://manual/anthropic",
      createdAt: "2026-07-04T00:00:00.000Z",
      updatedAt: "2026-07-04T00:00:00.000Z",
      formattedSections: {
        本轮融资: {
          kind: "financingData",
          section: "本轮融资",
          rounds: [{
            date: "2026-05-28",
            round: "H轮",
            amount: "$65B",
            investors: "Altimeter Capital"
          }]
        }
      }
    }, {
      id: "us_orderful",
      type: "US公司",
      title: "Orderful",
      status: "已发布",
      sourceType: "funding_news",
      candidateId: "us_orderful_candidate",
      sourceUrl: "https://example.com/orderful-raises",
      createdAt: "2026-07-04T00:00:00.000Z",
      updatedAt: "2026-07-04T00:00:00.000Z",
      formattedSections: {
        本轮融资: {
          kind: "financingData",
          section: "本轮融资",
          rounds: [{
            date: "2026-06-30",
            round: "C轮",
            amount: "$35M",
            investors: "KDT"
          }]
        }
      }
    }]
  }, { from: "2026-06-28", to: "2026-07-04", region: "us", minCompanies: 2, includeManualBackfill: true });

  assert.deepEqual(events.map((event) => event.companyName), ["Orderful"]);
  assert.equal(events[0].isBackfill, true);
  assert.equal(events[0].entryId, "us_orderful");
});
