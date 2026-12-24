const { withTransaction } = require("../../shared/unit-of-work.js");
const { Result } = require("../../shared/result.js");
const { normalizeCompanyTaxonomy } = require("../../shared/company-investment-category-matcher.js");
const {
  readCompanyDirectoryTaxonomy,
  upsertEntryDirectoryCategoriesWithClient,
  rebuildEntryDirectoryCategoriesWithClient,
  readWikiDirectorySummaryWithClient,
  readWikiDirectoryCompanyRootPageWithClient,
  readWikiDirectoryCompanyPageWithClient
} = require("./postgres-entry-directory-category-store.js");
const { readWikiDirectoryPageWithClient } = require("./wiki-store/postgres-generic-directory-page-store.js");

function createPostgresWikiDirectoryAccess({
  query,
  withClient,
  investmentFieldTaxonomy,
  stableHash,
  recordAuditEventWithClient
} = {}) {
  const readDirectoryTaxonomy = (client = query) => (
    readCompanyDirectoryTaxonomy(client, investmentFieldTaxonomy)
  );

  async function upsertEntryWithDirectoryCategories(client, entry, upsertEntry) {
    const revision = await upsertEntry(client, entry);
    await upsertEntryDirectoryCategoriesWithClient(client, entry, {
      taxonomy: await readDirectoryTaxonomy(client),
      stableHash
    });
    return revision;
  }

  async function rebuildEntryDirectoryCategories() {
    return withClient((client) => (
      withTransaction(client, async (tx) => rebuildEntryDirectoryCategoriesWithClient(tx, {
        taxonomy: await readDirectoryTaxonomy(tx),
        stableHash
      }))
    ));
  }

  async function syncEntryDirectoryCategories(client, entries = []) {
    return syncEntryDirectoryCategoriesWithClient(client, entries, {
      taxonomy: await readDirectoryTaxonomy(client),
      stableHash
    });
  }

  async function syncCompanyDirectoryTaxonomyWithClient(client, taxonomy = []) {
    const configuredTaxonomy = normalizeCompanyTaxonomy(taxonomy);
    await client.query(`
      INSERT INTO wiki_company_directory_taxonomy (state_key, taxonomy, revision, updated_at)
      VALUES ('default', $1::jsonb, 1, now())
      ON CONFLICT (state_key) DO UPDATE SET
        taxonomy = EXCLUDED.taxonomy,
        revision = wiki_company_directory_taxonomy.revision + 1,
        updated_at = now()
    `, [JSON.stringify(configuredTaxonomy)]);
    const effectiveTaxonomy = configuredTaxonomy.length
      ? configuredTaxonomy
      : normalizeCompanyTaxonomy(investmentFieldTaxonomy);
    return rebuildEntryDirectoryCategoriesWithClient(client, {
      taxonomy: effectiveTaxonomy,
      stableHash
    });
  }

  async function commitCompanyDirectoryTaxonomy({
    taxonomy = [],
    expectedTaxonomy = null,
    auditEvent = null
  } = {}) {
    const nextTaxonomy = normalizeCompanyTaxonomy(taxonomy);
    if (!nextTaxonomy.length) return Result.fail("company taxonomy is required");
    if (auditEvent && typeof recordAuditEventWithClient !== "function") {
      return Result.fail("company taxonomy audit writer is required");
    }
    try {
      return await withClient((client) => withTransaction(client, async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtext('company-directory-taxonomy'))");
        const currentTaxonomy = await readDirectoryTaxonomy(tx);
        if (expectedTaxonomy !== null
          && stableHash(currentTaxonomy) !== stableHash(normalizeCompanyTaxonomy(expectedTaxonomy))) {
          return Result.fail("company taxonomy changed concurrently", { code: "taxonomy_revision_conflict" });
        }
        const projection = await syncCompanyDirectoryTaxonomyWithClient(tx, nextTaxonomy);
        if (auditEvent) await recordAuditEventWithClient(tx, auditEvent);
        return Result.ok({ taxonomy: nextTaxonomy, projection });
      }));
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function readWikiDirectorySummary() {
    return readWikiDirectorySummaryWithClient({ query }, {
      taxonomy: await readDirectoryTaxonomy(query)
    });
  }

  async function readWikiDirectoryCompanyRootPage(options = {}) {
    return readWikiDirectoryCompanyRootPageWithClient({ query }, {
      ...options,
      taxonomy: investmentFieldTaxonomy
    });
  }

  async function readWikiDirectoryCompanyPage(options = {}) {
    return readWikiDirectoryCompanyPageWithClient({ query }, {
      ...options,
      taxonomy: investmentFieldTaxonomy
    });
  }

  async function readWikiDirectoryPage(options = {}) {
    if (String(options.type || "公司").trim() === "公司") return readWikiDirectoryCompanyPage(options);
    return readWikiDirectoryPageWithClient({ query }, {
      ...options,
      taxonomy: investmentFieldTaxonomy
    });
  }

  return {
    readDirectoryTaxonomy,
    commitCompanyDirectoryTaxonomy,
    syncCompanyDirectoryTaxonomyWithClient,
    syncEntryDirectoryCategories,
    upsertEntryWithDirectoryCategories,
    rebuildEntryDirectoryCategories,
    readWikiDirectorySummary,
    readWikiDirectoryCompanyRootPage,
    readWikiDirectoryCompanyPage,
    readWikiDirectoryPage
  };
}

module.exports = {
  createPostgresWikiDirectoryAccess
};
