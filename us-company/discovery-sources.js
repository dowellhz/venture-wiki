const DEFAULT_US_COMPANY_DISCOVERY_SOURCES = [
  {
    id: "techcrunch-startups-rss",
    label: "TechCrunch Startups RSS",
    type: "rss",
    url: "https://techcrunch.com/category/startups/feed/",
    sourceStrength: "strong"
  },
  {
    id: "techcrunch-venture-rss",
    label: "TechCrunch Venture RSS",
    type: "rss",
    url: "https://techcrunch.com/category/venture/feed/",
    sourceStrength: "strong"
  },
  {
    id: "crunchbase-news-venture-rss",
    label: "Crunchbase News Venture RSS",
    type: "rss",
    url: "https://news.crunchbase.com/sections/venture/feed/",
    sourceStrength: "strong"
  },
  {
    id: "crunchbase-news-startups-rss",
    label: "Crunchbase News Startups RSS",
    type: "rss",
    url: "https://news.crunchbase.com/sections/startups/feed/",
    sourceStrength: "strong"
  },
  {
    id: "prnewswire-venture-capital-rss",
    label: "PRNewswire Bing site fallback",
    type: "search-only",
    url: "https://www.prnewswire.com/rss/venture-capital-list.rss",
    sourceStrength: "medium",
    sourceTier: "tier2"
  },
  {
    id: "finsmes-rss",
    label: "FinSMEs Bing site fallback",
    type: "search-only",
    url: "https://www.finsmes.com",
    sourceStrength: "strong",
    sourceTier: "tier1"
  },
  {
    id: "venturebeat-ai-rss",
    label: "VentureBeat Bing site fallback",
    type: "search-only",
    url: "https://venturebeat.com/category/ai/feed/",
    sourceStrength: "medium",
    sourceTier: "tier2"
  },
  {
    id: "siliconangle-ai-rss",
    label: "SiliconANGLE AI RSS",
    type: "rss",
    url: "https://siliconangle.com/category/ai/feed/",
    sourceStrength: "medium",
    sourceTier: "tier2"
  }
].map((source) => ({
  sourceTier: source.sourceStrength === "strong" ? "tier1" : "tier2",
  ...source
}));

module.exports = { DEFAULT_US_COMPANY_DISCOVERY_SOURCES };
