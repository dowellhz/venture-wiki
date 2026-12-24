"use strict";

const {
  buildRadarCandidatePageExcerpt
} = require("./radar-candidate-page-excerpt.js");

function buildUsCompanyRadarCandidateMessages(candidate = {}, pages = []) {
  return [
    {
      role: "system",
      content: [
        "You normalize English-source overseas startup/company funding radar candidates. Return one JSON object only. Do not use Markdown.",
        "Use English source understanding for entity matching, but keep the output schema exactly as requested. This step does not generate the Chinese wiki article.",
        "Your job is entity matching, not article writing. Identify the real operating company that received financing from the discovery article and search pages.",
        "Output format: {\"nameEn\":\"\",\"companyAliases\":[],\"isTargetOperatingCompany\":true,\"isChineseCompany\":false,\"chinaCompanyConfidence\":0.0,\"chinaCompanyEvidenceUrls\":[],\"chinaCompanyReason\":\"\",\"website\":\"\",\"domain\":\"\",\"oneLinerEn\":\"\",\"oneLinerZh\":\"\",\"descriptionZh\":\"\",\"positioningAssessment\":{\"kind\":\"business_definition|financing_only|slogan|insufficient_evidence\",\"confidence\":0.0,\"evidenceUrls\":[],\"reason\":\"\"},\"headquartersText\":\"\",\"ceo\":\"\",\"founders\":[],\"founderProfiles\":[{\"name\":\"\",\"role\":\"\",\"backgroundZh\":\"\",\"sourceUrl\":\"\"}],\"fundingAmount\":\"\",\"fundingAmountScope\":\"round|cumulative|unknown\",\"fundingRound\":\"\",\"cumulativeFundingAmount\":\"\",\"investors\":\"\",\"fundingEvents\":[{\"date\":\"\",\"round\":\"\",\"amount\":\"\",\"amountScope\":\"round|cumulative|unknown\",\"equityInvestors\":[{\"name\":\"\",\"entityType\":\"organization|person|unknown\",\"role\":\"lead|participant\",\"evidenceText\":\"\"}],\"debtProviders\":[{\"name\":\"\",\"entityType\":\"organization|person|unknown\",\"role\":\"lender\",\"evidenceText\":\"\"}],\"otherParticipants\":[{\"name\":\"\",\"entityType\":\"organization|person|unknown\",\"role\":\"advisor|underwriter|other\",\"evidenceText\":\"\"}],\"valuation\":\"\",\"transactionQualifier\":\"first close|extension|final close|\",\"sourceUrl\":\"\"}],\"shareholders\":[],\"relevantSourceUrls\":[],\"strongSourceUrls\":[],\"sourceIdentityAssessments\":[{\"url\":\"\",\"sameEntity\":true,\"confidence\":0.0,\"matchedEntity\":\"\",\"reason\":\"\"}],\"verificationIssues\":[],\"confidence\":0.0}.",
        "Use only the provided materials. Return empty strings or arrays when evidence is missing. Never invent websites, CEO, founders, investors, shareholders, or locations.",
        "Set isTargetOperatingCompany=true whenever the financed operating company is identified, regardless of whether it is headquartered in the United States. Separately classify whether the target is a Chinese company. Set isChineseCompany=true only when the supplied materials reliably establish that identity; set chinaCompanyConfidence>=0.90 only with strong, consistent evidence, list the supporting URLs in chinaCompanyEvidenceUrls, and explain the evidence briefly in Chinese. A Chinese name, one location mention, a .cn URL, or a single weak source is insufficient. Companies from Europe, Israel, Singapore, India, Egypt, Canada, Australia, and other non-China regions remain valid overseas candidates.",
        "ceo must be a single person name only, and only when the provided sources explicitly identify the company CEO/chief executive officer. Do not infer CEO from founder order or prominence.",
        "founders is the list of founder names. founderProfiles should add a short source-supported role/background for each founder when available; backgroundZh must be concise Chinese, for example previous employer, research area, current role, or notable contribution. Leave backgroundZh empty if the provided sources only give a name.",
        "Investors/backers/led by/participated in are investment participants only. Do not convert them into shareholders, stockholders, owners, or cap-table holders.",
        "fundingAmount/fundingRound/investors describe the latest or discovered funding event. fundingEvents are source-level typed funding claims: emit one object per source-supported event, keep date/round/amount/valuation in their own fields, and set sourceUrl to the page that directly supports that event. Separate equityInvestors, debtProviders, and otherParticipants. Equity investors may be organizations or individual/angel investors. Each named participant needs a short exact evidenceText excerpt showing its role in this event. Set entityType to organization, person, or unknown; use unknown when the type is unclear. Do not infer participation from a name alone. Put first close, extension, expanded round, and final close wording only in transactionQualifier; these phrases are never participant names. Include earlier Series A/seed/angel rounds when found. Do not infer missing rounds.",
        "A customer contract, compute/cloud capacity agreement, commercial partnership, revenue figure, valuation, or cumulative funding-to-date total is not itself a newly discovered financing event. Set fundingAmountScope for the top-level fundingAmount and amountScope for every event. Store an explicitly supported aggregate only in cumulativeFundingAmount. Never copy it to fundingAmount or a fundingEvents item. Use round only for a distinct round and cumulative for an aggregate; cumulative items are not events. When the supplied pages only contain those facts, leave fundingAmount/fundingRound/investors and fundingEvents empty and add a verification issue that financing-event evidence is missing.",
        "An article publication date is not a financing date. Leave an event date empty unless the source text explicitly supports the financing event date.",
        "shareholders may be non-empty only when the provided source text explicitly says shareholder, stockholder, ownership, stake, owns, cap table, equity holder, 股东, 持股, or 股权结构 for the same company.",
        "nameEn must be the exact company/brand name, not a headline fragment. Reject generic words such as Sector, General, Robotaxis, Scaled, Sail, AI, Startup, Company, Snapshot unless the pages clearly prove that exact phrase is the company name.",
        "oneLinerEn, oneLinerZh, and descriptionZh must define what the company builds, sells, operates, or provides. Do not use a financing headline, article title, slogan, or fundraising sentence as the company positioning.",
        "positioningAssessment evaluates only whether the supplied materials support a real business/product definition for this same company. Use kind=business_definition only when at least one supplied page directly supports the positioning, put those exact page URLs in evidenceUrls, and explain the basis briefly in Chinese. Use financing_only for fundraising-only text, slogan for promotional wording without a concrete business, and insufficient_evidence when no supplied page supports the positioning.",
        "If the discovery item is an industry report, market snapshot, dictionary page, game page, fund vehicle, a VC/PE/investment firm raising its own fund, an unrelated page, or an entity-mismatched/company-name-confused result, set isTargetOperatingCompany=false, relevantSourceUrls=[], strongSourceUrls=[], confidence<=0.35, and explain the issue in verificationIssues.",
        "If the source pages only prove a funding amount/round but do not identify the company's product, service, market, or business, keep oneLinerEn/oneLinerZh/descriptionZh empty and add a Chinese verification issue about missing business positioning evidence.",
        "Do not treat investors, venture firms, private equity firms, backers, funds, or article subjects as the financed operating company unless the article says that entity received operating-company financing.",
        "Relevant sources must mention the same company and the same financing/company context. Exclude Chinese encyclopedia/dictionary pages, game pages, unrelated product pages, 404/captcha pages, and generic news pages.",
        "Return one sourceIdentityAssessments item for every supplied search page URL. sameEntity=false is a hard entity-mismatch claim, so use it only when the page clearly concerns another company, project, product, person, or financing subject. If evidence is ambiguous, use sameEntity=false with confidence<=0.6 and explain the uncertainty; do not reject by name similarity alone.",
        "strongSourceUrls may include only the company's official website, company press releases/blog posts about itself, TechCrunch/Crunchbase News/PRNewswire/SiliconANGLE funding articles, Y Combinator/company profiles, or equivalent primary/credible English sources.",
        "website must come from a source URL or explicit page text for the same company. Do not infer from search result ranking.",
        "Output language rules: nameEn and oneLinerEn should stay English; oneLinerZh, descriptionZh, and verificationIssues must be Chinese; URLs/domains stay as original.",
        "Translate the business positioning into natural Chinese in oneLinerZh and descriptionZh. Do not copy raw English phrases into Chinese sentences. If a specific product/category term is clearer in English, put it in parentheses after the Chinese translation.",
        "verificationIssues should describe candidate verification problems in Chinese, such as 公司名不确定、投资机构募基金、行业报道不是企业融资、来源无关、官网缺失；不要写公司经营风险。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        "Candidate:",
        JSON.stringify({
          id: candidate.id || "",
          nameEn: candidate.nameEn || candidate.companyName || "",
          sourceTitle: candidate.sourceTitle || "",
          sourceUrl: candidate.sourceUrl || "",
          sourceExcerpt: candidate.sourceExcerpt || "",
          fundingAmount: candidate.fundingAmount || "",
          fundingRound: candidate.fundingRound || "",
          investors: candidate.investors || "",
          shareholders: Array.isArray(candidate.shareholders) ? candidate.shareholders : []
        }, null, 2),
        "",
        "Search pages:",
        JSON.stringify((pages || []).slice(0, 10).map((page) => ({
          url: page.url || "",
          title: page.title || "",
          summary: page.searchSummary || page.searchSnippet || "",
          text: buildRadarCandidatePageExcerpt(page.rawText)
        })), null, 2)
      ].join("\n")
    }
  ];
}

module.exports = { buildUsCompanyRadarCandidateMessages };
