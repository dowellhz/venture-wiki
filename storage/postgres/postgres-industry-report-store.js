"use strict";

const { Result } = require("../../shared/result.js");
const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");

const { externalizeEntryContent } = require("../../entry/entry-content-store.js");
const { inspectIndustryReportQuality } = require("../../report/industry-research-service.js");
const {
  ReportQualityError,
  qualityProfileFromEntry,
  shouldBlockReportWrite
} = require("../../report/report-quality-policy.js");
const {
  normalizeReportForStorage
} = require("../../shared/markdown-report-normalization-service.js");
const { normalizeLegacyReportEntry } = require("../../report/report-entry-legacy-normalizer.js");
const { evaluateProspectusPublication } = require("../../industry-prospectus/public.js");

function createPostgresIndustryReportStore({
  query,
  entryContentStore = null,
  entryContentInlineMaxChars = Number(getRuntimeEnvValue("ENTRY_CONTENT_INLINE_MAX_CHARS") || 4000)
} = {}) {
  async function writeIndustryReportRecord(report = {}) {
    if (!report?.id || !report?.entryId) return Result.fail("industry report required");
    await query(`
      INSERT INTO wiki_industry_reports (id, entry_id, title, research_template, status, report_ref, report_preview, report_bytes, data, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, now())
      ON CONFLICT (id) DO UPDATE SET
        entry_id = EXCLUDED.entry_id,
        title = EXCLUDED.title,
        research_template = EXCLUDED.research_template,
        status = EXCLUDED.status,
        report_ref = EXCLUDED.report_ref,
        report_preview = EXCLUDED.report_preview,
        report_bytes = EXCLUDED.report_bytes,
        data = EXCLUDED.data,
        updated_at = now()
    `, industryReportValues(report));
    return { ok: true, reportId: report.id };
  }

  async function readIndustryReportByEntryId(entryId) {
    const result = await query("SELECT * FROM wiki_industry_reports WHERE entry_id = $1 LIMIT 1", [String(entryId || "")]);
    const row = result?.rows?.[0];
    if (!row) return null;
    return industryReportFromRow(row);
  }

  async function hydrateIndustryReportEntry(entry) {
    if (!isMarkdownReportEntry(entry)) return entry;
    const report = await readIndustryReportByEntryId(entry.id);
    if (!report) return entry;
    let body = report.reportPreview || entry.companyIntroPreview || "";
    let reportRefBroken = false;
    let reportRefError = "";
    if (report.reportRef && entryContentStore?.readContent) {
      body = await entryContentStore.readContent(report.reportRef).catch((error) => {
        reportRefBroken = true;
        reportRefError = error?.message || String(error || "");
        return body;
      });
    }
    return normalizeLegacyReportEntry({
      ...entry,
      companyIntro: body,
      renderMode: entry.renderMode || report.data?.renderMode || "markdown",
      researchTemplate: entry.researchTemplate || report.researchTemplate || "",
      researchPlan: entry.researchPlan || report.data?.researchPlan || null,
      sections: report.data?.sections || entry.sections || {}
    }, report, { reportBody: body, reportRefBroken, reportRefError }).value;
  }

  async function prepareEntryForStorage(entry = {}) {
    if (!isIndustryMarkdownEntry(entry)) {
      return { entry: await externalizeEntryContent(entry, entryContentStore, entryContentInlineMaxChars), industryReport: null };
    }
    const reportText = normalizeReportForStorage(String(entry.companyIntro || "")).trim();
    if (!reportText.trim()) {
      return { entry: compactIndustryReportEntry(entry), industryReport: null };
    }
    const qualityProfile = qualityProfileFromEntry(entry);
    const prospectusPublication = entry.type === "行业" && isProspectusReport(entry)
      ? evaluateProspectusPublication({ draft: entry, report: reportText })
      : null;
    const quality = prospectusPublication
      ? {
          ...prospectusPublication.quality,
          profile: qualityProfile,
          reason: prospectusPublication.reasons?.[0] || prospectusPublication.quality?.reason || ""
        }
      : (entry.type === "行业"
          ? inspectIndustryReportQuality(reportText, entry.researchTemplate || entry.researchPlan?.template || "industry_overview", { profile: qualityProfile })
          : { ok: true });
    const writeBlocked = prospectusPublication ? prospectusPublication.blocked : shouldBlockReportWrite(quality);
    if (entry.type === "行业" && writeBlocked) {
      throw new ReportQualityError("行业研究报告", quality);
    }
    const reportId = String(entry.industryReportId || `industry_report_${entry.id}`);
    const reportEntry = await externalizeEntryContent({
      id: entry.id,
      title: entry.title,
      type: entry.type,
      renderMode: entry.renderMode,
      companyIntro: reportText
    }, entryContentStore, 500);
    const storageEntry = { ...entry };
    delete storageEntry.companyIntro;
    storageEntry.companyIntroPreview = reportEntry.companyIntroPreview || reportText.slice(0, 500);
    storageEntry.companyIntroRef = reportEntry.companyIntroRef || "";
    storageEntry.companyIntroBytes = reportEntry.companyIntroBytes || Buffer.byteLength(reportText);
    storageEntry.industryReportId = reportId;
    storageEntry.sections = {};
    storageEntry.sourceIds = Array.isArray(entry.sourceIds) ? entry.sourceIds : [];
    return {
      entry: storageEntry,
      industryReport: {
        id: reportId,
        entryId: entry.id,
        title: entry.title || "",
        researchTemplate: entry.researchTemplate || entry.researchPlan?.template || "",
        status: entry.status || "",
        reportRef: reportEntry.companyIntroRef || "",
        reportPreview: reportEntry.companyIntroPreview || reportText.slice(0, 500),
        reportBytes: reportEntry.companyIntroBytes || Buffer.byteLength(reportText),
        data: {
          renderMode: "markdown",
          researchPlan: entry.researchPlan || null,
          quality: entry.researchPlan?.quality || null,
          sourceIds: Array.isArray(entry.sourceIds) ? entry.sourceIds : [],
          sections: entry.sections || {},
          qualityProfile,
          publicationDecision: prospectusPublication?.disposition || null,
          qualityFindings: quality.findings || [],
          legacyWarnings: quality.legacyWarnings || []
        }
      }
    };
  }

  async function upsertPaper(paper = {}) {
    if (!paper.id) return Result.fail("paper id required");
    await query(`
      INSERT INTO industry_papers (
        id, industry_entry_id, final_entry_id, title, authors, institutions, publication_year,
        doi, arxiv_id, venue, citation_count, citation_source, status, failure_reason, data, created_at, updated_at
      )
      VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,COALESCE($16::timestamptz, now()),COALESCE($17::timestamptz, now()))
      ON CONFLICT (id) DO UPDATE SET
        industry_entry_id = EXCLUDED.industry_entry_id,
        final_entry_id = EXCLUDED.final_entry_id,
        title = EXCLUDED.title,
        authors = EXCLUDED.authors,
        institutions = EXCLUDED.institutions,
        publication_year = EXCLUDED.publication_year,
        doi = EXCLUDED.doi,
        arxiv_id = EXCLUDED.arxiv_id,
        venue = EXCLUDED.venue,
        citation_count = EXCLUDED.citation_count,
        citation_source = EXCLUDED.citation_source,
        status = EXCLUDED.status,
        failure_reason = EXCLUDED.failure_reason,
        data = EXCLUDED.data,
        updated_at = EXCLUDED.updated_at
    `, paperValues(paper));
    return Result.ok({ paperId: paper.id });
  }

  async function readPaperById(id) {
    const result = await query("SELECT * FROM industry_papers WHERE id = $1 LIMIT 1", [String(id || "")]);
    return result.rows?.[0] ? paperFromRow(result.rows[0]) : null;
  }

  async function upsertPaperSource(source = {}) {
    if (!source.id || !source.paperId) return Result.fail("paper source required");
    await query(`
      INSERT INTO industry_paper_sources (
        id, paper_id, source_type, original_url, resolved_url, pdf_ref, parsed_text_ref,
        file_bytes, page_count, data, created_at, updated_at
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,COALESCE($11::timestamptz, now()),COALESCE($12::timestamptz, now()))
      ON CONFLICT (id) DO UPDATE SET
        paper_id = EXCLUDED.paper_id,
        source_type = EXCLUDED.source_type,
        original_url = EXCLUDED.original_url,
        resolved_url = EXCLUDED.resolved_url,
        pdf_ref = EXCLUDED.pdf_ref,
        parsed_text_ref = EXCLUDED.parsed_text_ref,
        file_bytes = EXCLUDED.file_bytes,
        page_count = EXCLUDED.page_count,
        data = EXCLUDED.data,
        updated_at = EXCLUDED.updated_at
    `, paperSourceValues(source));
    return Result.ok({ sourceId: source.id });
  }

  async function listPaperSources(paperId) {
    const result = await query("SELECT * FROM industry_paper_sources WHERE paper_id = $1 ORDER BY created_at ASC", [String(paperId || "")]);
    return (result.rows || []).map(paperSourceFromRow);
  }

  async function findReusablePaperSourceByUrl(url) {
    const urls = (Array.isArray(url) ? url : [url]).map((item) => String(item || "").trim()).filter(Boolean);
    if (!urls.length) return null;
    const result = await query(`
      SELECT *
      FROM industry_paper_sources
      WHERE pdf_ref <> ''
        AND (original_url = ANY($1::text[]) OR resolved_url = ANY($1::text[]))
      ORDER BY updated_at DESC
      LIMIT 1
    `, [urls]);
    return result.rows?.[0] ? paperSourceFromRow(result.rows[0]) : null;
  }

  return {
    writeIndustryReportRecord,
    readIndustryReportByEntryId,
    hydrateIndustryReportEntry,
    prepareEntryForStorage,
    upsertPaper,
    readPaperById,
    upsertPaperSource,
    listPaperSources,
    findReusablePaperSourceByUrl
  };
}

function isProspectusReport(entry = {}) {
  return entry.researchTemplate === "prospectus_analysis"
    || entry.researchPlan?.template === "prospectus_analysis"
    || entry.data?.contentType === "prospectus_analysis";
}

async function upsertIndustryReportWithClient(client, report = {}) {
  if (!report?.id || !report?.entryId) return;
  await client.query(`
    INSERT INTO wiki_industry_reports (id, entry_id, title, research_template, status, report_ref, report_preview, report_bytes, data, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, now())
    ON CONFLICT (id) DO UPDATE SET
      entry_id = EXCLUDED.entry_id,
      title = EXCLUDED.title,
      research_template = EXCLUDED.research_template,
      status = EXCLUDED.status,
      report_ref = EXCLUDED.report_ref,
      report_preview = EXCLUDED.report_preview,
      report_bytes = EXCLUDED.report_bytes,
      data = EXCLUDED.data,
      updated_at = now()
  `, industryReportValues(report));
}

async function updateIndustryReportReferenceWithClient(client, {
  entryId = "",
  reportId = "",
  ref = "",
  bytes = 0,
  preview = ""
} = {}) {
  const result = await client.query(
    `UPDATE wiki_industry_reports
     SET report_ref = $1,
         report_bytes = $2,
         report_preview = $3,
         updated_at = now()
     WHERE id = $4 OR entry_id = $5`,
    [String(ref || ""), Number(bytes || 0), String(preview || ""), String(reportId || ""), String(entryId || "")]
  );
  return Number(result?.rowCount || 0);
}

function compactIndustryReportEntry(entry = {}) {
  const storageEntry = { ...entry };
  delete storageEntry.companyIntro;
  storageEntry.sections = {};
  storageEntry.sourceIds = Array.isArray(entry.sourceIds) ? entry.sourceIds : [];
  return storageEntry;
}

function industryReportValues(report = {}) {
  return [
    String(report.id || ""),
    String(report.entryId || ""),
    report.title || "",
    report.researchTemplate || "",
    report.status || "",
    report.reportRef || "",
    report.reportPreview || "",
    Number(report.reportBytes || 0),
    JSON.stringify(report.data || {})
  ];
}

function industryReportFromRow(row = {}) {
  return {
    id: row.id || "",
    entryId: row.entry_id || "",
    title: row.title || "",
    researchTemplate: row.research_template || "",
    status: row.status || "",
    reportRef: row.report_ref || "",
    reportPreview: row.report_preview || "",
    reportBytes: Number(row.report_bytes || 0),
    data: row.data || {},
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

function paperValues(paper = {}) {
  return [
    String(paper.id || ""),
    String(paper.industryEntryId || paper.industry_entry_id || ""),
    String(paper.finalEntryId || paper.final_entry_id || ""),
    String(paper.title || ""),
    JSON.stringify(paper.authors || []),
    JSON.stringify(paper.institutions || []),
    String(paper.publicationYear || paper.publication_year || ""),
    String(paper.doi || ""),
    String(paper.arxivId || paper.arxiv_id || ""),
    String(paper.venue || ""),
    Number(paper.citationCount || paper.citation_count || 0),
    String(paper.citationSource || paper.citation_source || ""),
    String(paper.status || ""),
    String(paper.failureReason || paper.failure_reason || ""),
    JSON.stringify(paper.data || {}),
    paper.createdAt || paper.created_at || null,
    paper.updatedAt || paper.updated_at || null
  ];
}

function paperSourceValues(source = {}) {
  return [
    String(source.id || ""),
    String(source.paperId || source.paper_id || ""),
    String(source.sourceType || source.source_type || ""),
    String(source.originalUrl || source.original_url || ""),
    String(source.resolvedUrl || source.resolved_url || ""),
    String(source.pdfRef || source.pdf_ref || ""),
    String(source.parsedTextRef || source.parsed_text_ref || ""),
    Number(source.fileBytes || source.file_bytes || 0),
    Number(source.pageCount || source.page_count || 0),
    JSON.stringify(source.data || {}),
    source.createdAt || source.created_at || null,
    source.updatedAt || source.updated_at || null
  ];
}

function paperFromRow(row = {}) {
  return {
    id: row.id || "",
    industryEntryId: row.industry_entry_id || "",
    finalEntryId: row.final_entry_id || "",
    title: row.title || "",
    authors: row.authors || [],
    institutions: row.institutions || [],
    publicationYear: row.publication_year || "",
    doi: row.doi || "",
    arxivId: row.arxiv_id || "",
    venue: row.venue || "",
    citationCount: Number(row.citation_count || 0),
    citationSource: row.citation_source || "",
    status: row.status || "",
    failureReason: row.failure_reason || "",
    data: row.data || {},
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

function paperSourceFromRow(row = {}) {
  return {
    id: row.id || "",
    paperId: row.paper_id || "",
    sourceType: row.source_type || "",
    originalUrl: row.original_url || "",
    resolvedUrl: row.resolved_url || "",
    pdfRef: row.pdf_ref || "",
    parsedTextRef: row.parsed_text_ref || "",
    fileBytes: Number(row.file_bytes || 0),
    pageCount: Number(row.page_count || 0),
    data: row.data || {},
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

function isIndustryMarkdownEntry(entry = {}) {
  return isMarkdownReportEntry(entry);
}

function isMarkdownReportEntry(entry = {}) {
  const renderMode = String(entry?.renderMode || "").trim();
  return ["行业", "速递"].includes(entry?.type) && (!renderMode || renderMode === "markdown");
}

module.exports = {
  createPostgresIndustryReportStore,
  upsertIndustryReportWithClient,
  updateIndustryReportReferenceWithClient,
  paperFromRow,
  paperSourceFromRow
};
