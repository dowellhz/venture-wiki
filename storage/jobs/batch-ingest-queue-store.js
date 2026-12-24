const { withTransaction } = require("../../shared/unit-of-work.js");

const RECENT_BATCH_WINDOW_DAYS = 90;

function createPostgresBatchIngestQueueStore({ postgresWikiStore } = {}) {
  function isEnabled() {
    return Boolean(postgresWikiStore?.isEnabled?.() && postgresWikiStore?.query && postgresWikiStore?.withClient);
  }

  async function insertItem(item = {}) {
    await postgresWikiStore.query(`
      INSERT INTO wiki_batch_ingest_items (
        id, batch_id, company_name, status, uploader, channel, payload, created_at, updated_at
      )
      VALUES ($1, $2, $3, 'pending', $4, $5, $6::jsonb, $7, $7)
    `, [item.id, item.batchId, item.companyName, item.uploader, item.channel, JSON.stringify(item.payload || {}), item.createdAt]);
  }

  async function listBatchItems(batchId) {
    const result = await postgresWikiStore.query(`
      SELECT id, batch_id, company_name, status, uploader, channel, result, progress,
             progress_events, error, attempts, created_at, updated_at, started_at, finished_at
      FROM wiki_batch_ingest_items
      WHERE batch_id = $1
      ORDER BY created_at, id
    `, [batchId]);
    return (result?.rows || []).map(mapRow);
  }

  async function getQueueOverview(batchId = "") {
    const metricsResult = await postgresWikiStore.query(`
      SELECT
        count(*) FILTER (WHERE status = 'pending')::int AS pending,
        count(*) FILTER (WHERE status = 'running')::int AS running
      FROM wiki_batch_ingest_items
      WHERE status IN ('pending', 'running')
    `);
    const currentResult = await postgresWikiStore.query(`
      SELECT id, batch_id, company_name, status, progress, updated_at, started_at
      FROM wiki_batch_ingest_items
      WHERE status = 'running'
      ORDER BY started_at, updated_at, id
      LIMIT 1
    `);
    const overview = {
      pending: Number(metricsResult?.rows?.[0]?.pending || 0),
      running: Number(metricsResult?.rows?.[0]?.running || 0),
      current: currentResult?.rows?.[0] ? mapQueueItem(currentResult.rows[0]) : null,
      batchPendingAhead: 0
    };
    const cleanBatchId = String(batchId || "").trim();
    if (cleanBatchId) {
      const aheadResult = await postgresWikiStore.query(`
        WITH first_batch_pending AS (
          SELECT created_at, id
          FROM wiki_batch_ingest_items
          WHERE batch_id = $1 AND status = 'pending'
          ORDER BY created_at, id
          LIMIT 1
        )
        SELECT count(*)::int AS pending_ahead
        FROM wiki_batch_ingest_items item, first_batch_pending first
        WHERE item.status = 'pending'
          AND (item.created_at, item.id) < (first.created_at, first.id)
      `, [cleanBatchId]);
      overview.batchPendingAhead = Number(aheadResult?.rows?.[0]?.pending_ahead || 0);
    }
    return overview;
  }

  async function listRecentBatches(limit = 10) {
    const normalizedLimit = Math.max(1, Math.min(Number(limit) || 10, 50));
    const result = await postgresWikiStore.query(`
      WITH selected_batches AS (
        SELECT batch_id, max(updated_at) AS updated_at
        FROM wiki_batch_ingest_items
        WHERE updated_at >= now() - ($2::int * interval '1 day')
           OR status IN ('pending', 'running')
        GROUP BY batch_id
        ORDER BY updated_at DESC
        LIMIT $1
      )
      SELECT item.batch_id,
             min(item.created_at) AS created_at,
             selected.updated_at,
             count(*)::int AS total,
             count(*) FILTER (WHERE item.status = 'pending')::int AS pending,
             count(*) FILTER (WHERE item.status = 'running')::int AS running,
             count(*) FILTER (WHERE item.status = 'succeeded')::int AS succeeded,
             count(*) FILTER (WHERE item.status = 'failed')::int AS failed,
             count(*) FILTER (WHERE item.status = 'discarded')::int AS discarded
      FROM selected_batches selected
      JOIN wiki_batch_ingest_items item ON item.batch_id = selected.batch_id
      GROUP BY item.batch_id, selected.updated_at
      ORDER BY selected.updated_at DESC
    `, [normalizedLimit, RECENT_BATCH_WINDOW_DAYS]);
    return (result?.rows || []).map((row) => ({
      batchId: row.batch_id,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : "",
      metrics: {
        total: Number(row.total || 0),
        pending: Number(row.pending || 0),
        running: Number(row.running || 0),
        succeeded: Number(row.succeeded || 0),
        failed: Number(row.failed || 0),
        discarded: Number(row.discarded || 0)
      }
    }));
  }

  async function resetInterruptedItems() {
    await postgresWikiStore.query(`
      UPDATE wiki_batch_ingest_items
      SET status = 'pending',
          error = '',
          updated_at = now(),
          started_at = NULL
      WHERE status = 'running'
    `);
  }

  async function claimNextItem() {
    const result = await postgresWikiStore.withClient((client) => (
      withTransaction(client, async (tx) => {
        const claimed = await tx.query(`
          UPDATE wiki_batch_ingest_items
          SET status = 'running',
              attempts = attempts + 1,
              error = '',
              started_at = now(),
              updated_at = now()
          WHERE id = (
            SELECT id
            FROM wiki_batch_ingest_items
            WHERE status = 'pending'
            ORDER BY created_at, id
            LIMIT 1
            FOR UPDATE SKIP LOCKED
          )
          RETURNING *
        `);
        return claimed.rows[0] || null;
      })
    ));
    return result ? mapRow(result) : null;
  }

  async function markSucceeded(itemId, result) {
    await postgresWikiStore.query(`
      UPDATE wiki_batch_ingest_items
      SET status = 'succeeded',
          result = $2::jsonb,
          error = '',
          updated_at = now(),
          finished_at = now()
      WHERE id = $1
    `, [itemId, JSON.stringify(result || {})]);
  }

  async function markDiscarded(itemId, reason) {
    await postgresWikiStore.query(`
      UPDATE wiki_batch_ingest_items
      SET status = 'discarded',
          error = $2,
          updated_at = now(),
          finished_at = now()
      WHERE id = $1
    `, [itemId, reason]);
  }

  async function requeueItem(itemId, message) {
    await postgresWikiStore.query(`
      UPDATE wiki_batch_ingest_items
      SET status = 'pending',
          error = $2,
          started_at = NULL,
          updated_at = now()
      WHERE id = $1
    `, [itemId, message]);
  }

  async function updateProgress(itemId, event, progressEvents) {
    await postgresWikiStore.query(`
      UPDATE wiki_batch_ingest_items
      SET progress = $2::jsonb,
          progress_events = $3::jsonb,
          updated_at = now()
      WHERE id = $1
    `, [itemId, JSON.stringify(event), JSON.stringify(progressEvents || [])]);
  }

  return {
    isEnabled,
    insertItem,
    listBatchItems,
    getQueueOverview,
    listRecentBatches,
    resetInterruptedItems,
    claimNextItem,
    markSucceeded,
    markDiscarded,
    requeueItem,
    updateProgress
  };
}

function mapRow(row = {}) {
  return {
    id: row.id,
    batchId: row.batch_id,
    companyName: row.company_name,
    status: row.status,
    uploader: row.uploader,
    channel: row.channel,
    payload: row.payload || {},
    result: row.result || {},
    progress: row.progress || {},
    progressEvents: Array.isArray(row.progress_events) ? row.progress_events : [],
    error: row.error || "",
    attempts: Number(row.attempts || 0),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    startedAt: toIso(row.started_at),
    finishedAt: toIso(row.finished_at)
  };
}

function mapQueueItem(row = {}) {
  return {
    id: row.id,
    batchId: row.batch_id,
    companyName: row.company_name,
    status: row.status,
    progress: row.progress || {},
    updatedAt: toIso(row.updated_at),
    startedAt: toIso(row.started_at)
  };
}

function toIso(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

module.exports = {
  createPostgresBatchIngestQueueStore
};
