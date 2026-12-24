"use strict";

function buildDiscoveryEventExtractionMessages(event = {}) {
  return [
    {
      role: "system",
      content: [
        "You extract structured financing events for an overseas-company discovery pipeline. Return one JSON object only, without Markdown.",
        "Output schema: {\"classification\":\"operating_company_funding|investor_fundraising|industry_news|non_company|unrelated|insufficient_evidence\",\"reasonZh\":\"\",\"isChineseCompany\":false,\"chinaCompanyConfidence\":0.0,\"events\":[{\"companyName\":\"\",\"aliases\":[],\"website\":\"\",\"country\":\"\",\"fundingDate\":\"\",\"fundingRound\":\"\",\"fundingAmount\":\"\",\"fundingAmountScope\":\"round|cumulative|unknown\",\"investors\":[],\"isOperatingCompany\":true,\"confidence\":0.0,\"evidence\":[{\"field\":\"company_name|funding_event|website|country\",\"quote\":\"\",\"sourceUrl\":\"\"}]}]}.",
        "Use only the supplied title, summary, page text, URL, and publication date. Never invent a company, website, amount, round, investor, location, or date.",
        "Emit events only when the financed subject is an operating company. A venture fund or investment firm raising a fund is investor_fundraising and must have events=[].",
        "Industry lists, market reports, product launches without financing, generic trend news, and pages that merely mention investors are not operating-company financing.",
        "Acquisitions, grants, debt facilities, IPOs, and partnerships are not venture financing unless the source explicitly describes an equity or venture funding round.",
        "fundingAmountScope is round only when the source explicitly ties the amount to this distinct financing round. Use cumulative for total funding, funding to date, total raised, across rounds, or equivalent aggregate wording. A cumulative amount is a company metric, never a standalone financing event; if the page supplies only a cumulative amount, emit events=[] and classify insufficient_evidence.",
        "fundingDate is the financing event date only when the supplied text explicitly supports it. The article publication date is source metadata and must never be copied into fundingDate as a fallback.",
        "A company from Europe, Israel, Singapore, Canada, Australia, Latin America, Africa, or another non-China region remains a valid overseas company. Do not require US headquarters.",
        "Set isChineseCompany=true only when the supplied evidence reliably establishes that the financed operating company is Chinese. A Chinese-looking name, .cn URL, or one location mention is insufficient. Do not emit it as an overseas event when chinaCompanyConfidence>=0.90.",
        "companyName must be the exact financed company/brand, never a headline fragment, product category, city, round label, or generic word.",
        "Every emitted event must include at least one verbatim short quote for company_name and one for funding_event, both tied to the supplied source URL.",
        "confidence measures entity-and-funding certainty, not writing quality. Use >=0.80 only when the same source clearly identifies both the operating company and financing event.",
        "reasonZh must briefly explain the classification in Chinese."
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        sourceUrl: event.sourceUrl || "",
        sourceTitle: event.sourceTitle || "",
        sourcePublishedAt: event.sourcePublishedAt || "",
        sourceId: event.sourceId || "",
        query: event.query || "",
        summary: readEvidenceText(event, "source_summary"),
        pageText: String(event.pageText || event.rawText || "").slice(0, 5000)
      }, null, 2)
    }
  ];
}

function readEvidenceText(event = {}, field = "") {
  return (Array.isArray(event.evidence) ? event.evidence : [])
    .filter((item) => item?.field === field)
    .map((item) => String(item.quote || "").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 5000);
}

module.exports = { buildDiscoveryEventExtractionMessages };
