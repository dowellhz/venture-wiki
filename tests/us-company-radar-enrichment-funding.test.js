const test = require("node:test");
const assert = require("node:assert/strict");
const { extractCompanyNameFromFundingTitle, extractFundingAmount, extractFundingRound, extractInvestors, looksLikeFundingItem, mergeCandidates } = require("../us-company/candidate-utils.js");
const { createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");
const { mergeFundingEvents } = require("../us-company/enrichment/funding-event-builder.js");
const { buildUsCompanyEnrichmentQueries } = require("../us-company/search-query-builder.js");


test("US radar funding title extraction avoids headline descriptors", () => {
  assert.equal(
    extractCompanyNameFromFundingTitle("Software testing startup Arato gets $10M to stop businesses deploying AI systems blind"),
    "Arato"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("AppsFlyer Reportedly Lands $1B At $2.7B Valuation To Help Companies Track Digital Ads"),
    "AppsFlyer"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Threat hunting startup Nebulock Inc. revealed today that it has raised $25 million in new funding"),
    "Nebulock"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Robotaxis drive miles just to get cleaned and charged; this new startup wants to fix that. Aseon Labs, which came out of Y Combinator's 2026 spring cohort, has raised $10 million from Crane Venture Partners and others."),
    "Aseon Labs"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("General Intuition's $2.3B bet that video games can train AI agents for the real world"),
    "General Intuition"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Smart glasses maker Even Realities hits $1B valuation with $150M funding led by Meituan, Tencent"),
    "Even Realities"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Chamath Palihapitiya raises $135M Series A for his AI coding startup, takes CEO role"),
    ""
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Sector Snapshot: Robotics Startups On Fire As Venture Funding Surges To Record Numbers In 2026"),
    ""
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Valor Equity Partners looks to raise a $2.5B Fund VII, per Bloomberg"),
    ""
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Anthropic Backer Menlo Ventures Raises $3B In New Funds To Back AI Startups Across Stages"),
    ""
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("The Week’s 10 Biggest Funding Rounds: World-Model Startup Odyssey Leads With $310M In Slower Week For Large Deals. 1. Odyssey, $310M, artificial intelligence: Menlo Park, California-based Odyssey raised $310 million at a $1.45 billion valuation in a Series B round led by Natural Capital."),
    "Odyssey"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Humans&, a 'human-centric' AI startup founded by Anthropic, xAI, Google alums, raised $480M seed round | TechCrunch"),
    "Humans&"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Largest robotics Series A ever raised in Europe: How THEKER pulled CRV, Samsung, and LVMH to Barcelona with $85M"),
    "THEKER"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Largest robotics Series A ever raised in Europe"),
    ""
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("BeeX nabs US$7.7 million Series A to scale offshore robotics"),
    "BeeX"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("TaiSan emerges from stealth with £4.65M to commercialize sodium-ion batteries"),
    "TaiSan"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Bespoke Labs picks up $40M to build AI evaluation infrastructure"),
    "Bespoke Labs"
  );
  assert.equal(
    extractCompanyNameFromFundingTitle("Fal scores $140M Series D led by Meritech"),
    "Fal"
  );
  assert.equal(extractFundingAmount("AppsFlyer Reportedly Lands $1B At $2.7B Valuation"), "$1B");
  assert.equal(extractFundingAmount("Smart glasses maker Even Realities hits $1B valuation with $150M funding led by Meituan, Tencent"), "$150M");
  assert.equal(extractFundingAmount("BeeX nabs US$7.7 million Series A to scale offshore robotics"), "US$7.7 million");
  assert.equal(extractFundingAmount("TaiSan emerges from stealth with £4.65M to commercialize sodium-ion batteries"), "£4.65M");
  assert.equal(extractInvestors("HaloBraid raises $7M from Seven Seven Six to end the six-hour hair salon appointment"), "Seven Seven Six");
  assert.equal(extractInvestors("Straiker lands $64M to defend enterprise AI agents from attack"), "");
  assert.equal(looksLikeFundingItem({ title: "BeeX nabs US$7.7 million Series A to scale offshore robotics" }), true);
});

test("US radar funding round extraction ignores venture firm names", () => {
  assert.equal(extractFundingRound("Aseon Labs has raised $10 million from Crane Venture Partners and others."), "");
  assert.equal(extractFundingRound("Acme AI raises $12M seed round led by Example Ventures"), "seed");
  assert.equal(extractFundingRound("Omen AI raised a $31 million Series A"), "Series A");
});

test("mergeCandidates combines same company funding event across different sources", () => {
  const techcrunch = {
    id: "tc",
    nameEn: "Omen",
    sourceUrl: "https://techcrunch.com/omen-ai",
    status: "discovered",
    fundingAmount: "$31 million",
    fundingRound: "Series A",
    sourcePublishedAt: "2026-06-29T00:00:00.000Z"
  };
  const siliconangle = {
    id: "sa",
    nameEn: "Omen AI",
    sourceUrl: "https://siliconangle.com/omen-ai",
    status: "discovered",
    fundingAmount: "$31M",
    fundingRound: "Series A",
    sourcePublishedAt: "2026-06-30T00:00:00.000Z"
  };

  const merged = mergeCandidates([siliconangle], [techcrunch], 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "tc");
  assert.deepEqual(merged[0].sourceUrls.sort(), [
    "https://siliconangle.com/omen-ai",
    "https://techcrunch.com/omen-ai"
  ]);
  assert.equal(merged[0].nameEn, "Omen AI");
});

test("US funding event merge dedupes equivalent amount and URL variants", () => {
  const merged = mergeFundingEvents([
    {
      date: "2026-06-23",
      round: "Series C",
      amount: "$35,000,000",
      investors: "Koch Disruptive Technologies, NewRoad Capital",
      sourceUrl: "https://siliconangle.com/orderful/"
    }
  ], [
    {
      date: "2026-06-23T23:07:20.000Z",
      round: "Series C",
      amount: "$35M",
      investors: "Koch Disruptive Technologies, NewRoad Capital",
      sourceUrl: "https://siliconangle.com/orderful"
    }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].amount, "$35M");
});

test("US funding event merge prefers AI-supported round over manual discovery date duplicate", () => {
  const merged = mergeFundingEvents([
    {
      date: "2026-07-03T23:38:33.830Z",
      round: "Series H",
      amount: "$65B",
      investors: "Altimeter Capital, Dragoneer",
      sourceUrl: "us-company-radar://manual/anthropic",
      sourceTitle: "Manual US radar company: Anthropic"
    }
  ], [
    {
      date: "2026-05-28",
      round: "Series H",
      amount: "$65 billion",
      investors: "Altimeter Capital, Dragoneer",
      sourceUrl: "https://www.anthropic.com/news/series-h"
    }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].date, "2026-05-28");
  assert.equal(merged[0].sourceUrl, "https://www.anthropic.com/news/series-h");
});

test("US funding event merge drops stale same-source amount event when a fuller event exists", () => {
  const merged = mergeFundingEvents([
    {
      date: "",
      round: "",
      amount: "$150M",
      investors: "Meituan, Tencent",
      valuation: "$1B",
      sourceUrl: "https://techcrunch.com/even-realities"
    }
  ], [
    {
      date: "2026-07-06",
      round: "Pre-Series B",
      amount: "$150M",
      investors: "Meituan, Tencent",
      sourceUrl: "https://techcrunch.com/even-realities/"
    }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].round, "Pre-Series B");
  assert.equal(merged[0].date, "2026-07-06");
});

test("US enrichment queries include academic founder background terms", () => {
  const queries = buildUsCompanyEnrichmentQueries({
    nameEn: "Skild AI",
    founders: ["Deepak Pathak", "Abhinav Gupta"]
  });
  const named = queries.find((query) => query.key === "founder_profiles_named");
  assert.ok(named);
  assert.match(named.query, /university professor researcher academic robotics AI lab/);
});

test("US enrichment does not downgrade current funding round when AI finds an older round", async () => {
  const pages = [
    {
      url: "https://finance.yahoo.com/news/skild-ai-series-c",
      title: "Skild AI raises Series C",
      rawText: "Skild AI raised a Series C round with SoftBank and NVentures."
    },
    {
      url: "https://example.com/skild-series-a",
      title: "Skild AI Series A background",
      rawText: "Skild AI raised a $300M Series A round in 2024 from Lightspeed Venture Partners."
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["mock"], pages })
    },
    aiNormalizer: async () => ({
      nameEn: "Skild AI",
      fundingAmount: "$300M",
      fundingRound: "Series A",
      investors: "Lightspeed Venture Partners",
      fundingEvents: [
        { date: "2024-07", round: "Series A", amount: "$300M", investors: "Lightspeed Venture Partners", sourceUrl: pages[1].url }
      ],
      relevantSourceUrls: pages.map((item) => item.url),
      strongSourceUrls: pages.map((item) => item.url),
      confidence: 0.9
    }),
    now: () => "2026-07-04T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_skild",
    nameEn: "Skild AI",
    fundingRound: "Series C",
    fundingAmount: "$1.4B",
    investors: "SoftBank, NVentures",
    fundingEvents: [
      { date: "2026-06", round: "Series C", amount: "$1.4B", investors: "SoftBank, NVentures", sourceUrl: pages[0].url }
    ],
    confidence: 0.85
  });

  assert.equal(candidate.fundingRound, "Series C");
  assert.equal(candidate.fundingAmount, "$1.4B");
  assert.ok(candidate.fundingEvents.some((event) => event.round === "Series C"));
  assert.ok(candidate.fundingEvents.some((event) => event.round === "Series A"));
});
