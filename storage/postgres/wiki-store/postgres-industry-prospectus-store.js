"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresIndustryProspectusStore({ query } = {}) {
  async function upsertProspectus(value = {}) {
    if (!value.id) return Result.fail("prospectus id required");
    await query(`
      INSERT INTO industry_prospectuses (
        id, company_entry_id, final_entry_id, company_name, market, document_version,
        filing_date, status, failure_reason, data, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,COALESCE($11::timestamptz,now()),COALESCE($12::timestamptz,now()))
      ON CONFLICT (id) DO UPDATE SET
        company_entry_id = EXCLUDED.company_entry_id,
        final_entry_id = EXCLUDED.final_entry_id,
        company_name = EXCLUDED.company_name,
        market = EXCLUDED.market,
        document_version = EXCLUDED.document_version,
        filing_date = EXCLUDED.filing_date,
        status = EXCLUDED.status,
        failure_reason = EXCLUDED.failure_reason,
        data = EXCLUDED.data,
        updated_at = EXCLUDED.updated_at
    `, prospectusValues(value));
    return Result.ok({ prospectusId: value.id });
  }

  async function readProspectusById(id) {
    const result = await query("SELECT * FROM industry_prospectuses WHERE id = $1 LIMIT 1", [String(id || "")]);
    return result.rows?.[0] ? prospectusFromRow(result.rows[0]) : null;
  }

  async function upsertProspectusSource(value = {}) {
    if (!value.id || !value.prospectusId) return Result.fail("prospectus source required");
    await query(`
      INSERT INTO industry_prospectus_sources (
        id, prospectus_id, source_type, original_url, resolved_url, pdf_ref, parsed_text_ref,
        file_bytes, page_count, extraction_quality, data, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,COALESCE($12::timestamptz,now()),COALESCE($13::timestamptz,now()))
      ON CONFLICT (id) DO UPDATE SET
        prospectus_id = EXCLUDED.prospectus_id,
        source_type = EXCLUDED.source_type,
        original_url = EXCLUDED.original_url,
        resolved_url = EXCLUDED.resolved_url,
        pdf_ref = EXCLUDED.pdf_ref,
        parsed_text_ref = EXCLUDED.parsed_text_ref,
        file_bytes = EXCLUDED.file_bytes,
        page_count = EXCLUDED.page_count,
        extraction_quality = EXCLUDED.extraction_quality,
        data = EXCLUDED.data,
        updated_at = EXCLUDED.updated_at
    `, prospectusSourceValues(value));
    return Result.ok({ sourceId: value.id });
  }

  async function listProspectusSources(prospectusId) {
    const result = await query("SELECT * FROM industry_prospectus_sources WHERE prospectus_id = $1 ORDER BY created_at", [String(prospectusId || "")]);
    return (result.rows || []).map(prospectusSourceFromRow);
  }

  async function findReusableProspectusSourceByUrl(url) {
    const urls = (Array.isArray(url) ? url : [url]).map((item) => String(item || "").trim()).filter(Boolean);
    if (!urls.length) return null;
    const result = await query(`
      SELECT * FROM industry_prospectus_sources
      WHERE pdf_ref <> '' AND (original_url = ANY($1::text[]) OR resolved_url = ANY($1::text[]))
      ORDER BY updated_at DESC LIMIT 1
    `, [urls]);
    return result.rows?.[0] ? prospectusSourceFromRow(result.rows[0]) : null;
  }

  async function replaceProspectusResearchBundle(prospectusId, dossier = {}) {
    if (!prospectusId) return Result.fail("prospectus id required");
    await query(`
      INSERT INTO industry_prospectus_research_dossiers (
        prospectus_id, version, sector_key, claim_count, evidence_count, artifact_count, dossier, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,now(),now())
      ON CONFLICT (prospectus_id) DO UPDATE SET
        version = EXCLUDED.version,
        sector_key = EXCLUDED.sector_key,
        claim_count = EXCLUDED.claim_count,
        evidence_count = EXCLUDED.evidence_count,
        artifact_count = EXCLUDED.artifact_count,
        dossier = EXCLUDED.dossier,
        updated_at = now()
    `, [
      String(prospectusId),
      Number(dossier.version || 1),
      String(dossier.sectorAssessment?.key || "generic"),
      Array.isArray(dossier.claims) ? dossier.claims.length : 0,
      Array.isArray(dossier.evidence) ? dossier.evidence.length : 0,
      Array.isArray(dossier.technicalArtifacts) ? dossier.technicalArtifacts.length : 0,
      JSON.stringify(dossier || {})
    ]);
    return Result.ok({ prospectusId: String(prospectusId) });
  }

  async function readProspectusResearchBundle(prospectusId) {
    const result = await query(
      "SELECT dossier FROM industry_prospectus_research_dossiers WHERE prospectus_id = $1 LIMIT 1",
      [String(prospectusId || "")]
    );
    return result.rows?.[0]?.dossier || null;
  }

  return {
    upsertProspectus,
    readProspectusById,
    upsertProspectusSource,
    listProspectusSources,
    findReusableProspectusSourceByUrl,
    replaceProspectusResearchBundle,
    readProspectusResearchBundle
  };
}

function prospectusValues(value = {}) {
  return [
    String(value.id || ""),
    String(value.companyEntryId || value.company_entry_id || ""),
    String(value.finalEntryId || value.final_entry_id || ""),
    String(value.companyName || value.company_name || ""),
    String(value.market || ""),
    String(value.documentVersion || value.document_version || ""),
    String(value.filingDate || value.filing_date || ""),
    String(value.status || ""),
    String(value.failureReason || value.failure_reason || ""),
    JSON.stringify(value.data || {}),
    value.createdAt || value.created_at || null,
    value.updatedAt || value.updated_at || null
  ];
}

function prospectusSourceValues(value = {}) {
  return [
    String(value.id || ""),
    String(value.prospectusId || value.prospectus_id || ""),
    String(value.sourceType || value.source_type || ""),
    String(value.originalUrl || value.original_url || ""),
    String(value.resolvedUrl || value.resolved_url || ""),
    String(value.pdfRef || value.pdf_ref || ""),
    String(value.parsedTextRef || value.parsed_text_ref || ""),
    Number(value.fileBytes || value.file_bytes || 0),
    Number(value.pageCount || value.page_count || 0),
    JSON.stringify(value.extractionQuality || value.extraction_quality || {}),
    JSON.stringify(value.data || {}),
    value.createdAt || value.created_at || null,
    value.updatedAt || value.updated_at || null
  ];
}

function prospectusFromRow(row = {}) {
  return {
    id: row.id || "",
    companyEntryId: row.company_entry_id || "",
    finalEntryId: row.final_entry_id || "",
    companyName: row.company_name || "",
    market: row.market || "",
    documentVersion: row.document_version || "",
    filingDate: row.filing_date || "",
    status: row.status || "",
    failureReason: row.failure_reason || "",
    data: row.data || {},
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

function prospectusSourceFromRow(row = {}) {
  return {
    id: row.id || "",
    prospectusId: row.prospectus_id || "",
    sourceType: row.source_type || "",
    originalUrl: row.original_url || "",
    resolvedUrl: row.resolved_url || "",
    pdfRef: row.pdf_ref || "",
    parsedTextRef: row.parsed_text_ref || "",
    fileBytes: Number(row.file_bytes || 0),
    pageCount: Number(row.page_count || 0),
    extractionQuality: row.extraction_quality || {},
    data: row.data || {},
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

module.exports = {
  createPostgresIndustryProspectusStore,
  prospectusFromRow,
  prospectusSourceFromRow
};
