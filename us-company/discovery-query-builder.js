"use strict";

const SOURCE_SITE_QUERIES = [
  ["startup_raises_site_businesswire", "site:businesswire.com startup raises funding seed Series A investors"],
  ["startup_raises_site_globenewswire", "site:globenewswire.com startup raises funding seed Series A investors"],
  ["startup_raises_site_prnewswire", "site:prnewswire.com startup raises funding seed Series A investors"],
  ["startup_raises_site_techcrunch", "site:techcrunch.com startup raised funding Series A seed investors"],
  ["startup_raises_site_crunchbase", "site:news.crunchbase.com/venture startup raised funding Series A seed investors"],
  ["startup_raises_site_finsmes", "site:finsmes.com startup raises funding seed Series A investors"],
  ["startup_raises_site_techfundingnews", "site:techfundingnews.com startup raises funding seed Series A investors"],
  ["startup_raises_site_venturebeat", "site:venturebeat.com startup raises funding AI investors"],
  ["startup_raises_site_siliconangle", "site:siliconangle.com startup raises funding AI investors"],
  ["startup_raises_site_saasnews", "site:thesaasnews.com startup raises funding seed Series A investors"],
  ["startup_raises_site_geekwire", "site:geekwire.com startup raises funding investors"],
  ["startup_raises_site_builtinsf", "site:builtinsf.com startup funding raises investors"]
];

const ROUND_QUERIES = [
  ["pre_seed_funding", "startup raised pre-seed funding investors"],
  ["seed_funding", "startup raised seed funding led by investors"],
  ["series_a_funding", "startup raised Series A funding led by investors"],
  ["series_b_funding", "startup raised Series B funding led by investors"],
  ["announced_seed_funding", "startup announced seed funding round led by"],
  ["led_by_series_a", "\"led by\" \"Series A\" startup funding"]
];

const SECTOR_QUERIES = [
  ["ai_startup_funding", "AI startup raised funding Series A seed investors"],
  ["enterprise_ai_startup_funding", "enterprise AI startup raised funding investors"],
  ["fintech_startup_funding", "fintech startup raised funding seed Series A investors"],
  ["robotics_startup_funding", "robotics startup raised funding Series A seed investors"],
  ["health_ai_startup_funding", "health AI startup raised funding Series A seed investors"],
  ["cybersecurity_startup_funding", "cybersecurity startup raised funding Series A seed investors"],
  ["biotech_startup_funding", "biotech startup raised funding Series A seed investors"],
  ["climate_startup_funding", "climate startup raised funding seed Series A investors"],
  ["devtools_data_infra_funding", "developer tools data infrastructure startup raised funding investors"],
  ["defense_tech_funding", "defense tech startup raised funding investors"],
  ["energy_startup_funding", "energy startup raised funding Series A investors"],
  ["semiconductor_startup_funding", "semiconductor startup raised funding investors"]
];

function buildDiscoverySearchQueries(config = {}) {
  const lookbackDays = Math.max(1, Number(config.lookbackDays || 14));
  const yearHint = new Date(nowSafe()).getUTCFullYear();
  const afterDate = formatSearchAfterDate(lookbackDays);
  const recent = afterDate ? ` after:${afterDate}` : "";
  const excludeStartupSoftwareNoise = " -Windows -boot -programs -apps -launcher";
  const generic = [
    ["startup_funding_recent", `startup ("raised" OR "raises" OR "secured") ("funding" OR "financing") investors ${yearHint}${excludeStartupSoftwareNoise}`],
    ["startup_announced_funding", `startup "announced" "funding round" ("led by" OR investors) ${yearHint}${excludeStartupSoftwareNoise}`],
    ["startup_financing_recent", `startup "funding round" (investors OR valuation) (raised OR secured) ${yearHint}${excludeStartupSoftwareNoise}`],
    ["startup_stealth_funding_recent", `startup "emerged from stealth" (funding OR financing) investors ${yearHint}${excludeStartupSoftwareNoise}`]
  ];
  return interleaveDiscoveryQueries(
    tagQueries("generic", generic),
    tagQueries("source", SOURCE_SITE_QUERIES),
    tagQueries("sector", SECTOR_QUERIES),
    tagQueries("round", ROUND_QUERIES)
  ).map(([key, query, family]) => ({ key, family, section: "funding_event", query: `${query}${recent}` }));
}

function tagQueries(family, queries) {
  return queries.map(([key, query]) => [key, query, family]);
}

function interleaveDiscoveryQueries(...groups) {
  const output = [];
  const maxLength = Math.max(...groups.map((group) => group.length));
  for (let index = 0; index < maxLength; index += 1) {
    for (const group of groups) {
      if (group[index]) output.push(group[index]);
    }
  }
  return output;
}

function formatSearchAfterDate(lookbackDays = 14) {
  const date = new Date(nowSafe() - Math.max(1, Number(lookbackDays) || 14) * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

function nowSafe() {
  return Date.now();
}

module.exports = {
  buildDiscoverySearchQueries,
  formatSearchAfterDate,
  interleaveDiscoveryQueries
};
