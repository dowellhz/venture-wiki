"use strict";

const { normalizeLegalCollectionVisibility } = require("../../../legal-document/legal-collection-access.js");
const { mapCollection } = require("./postgres-legal-document-mappers.js");

function createPostgresLegalCollectionStore({ query, ensureSchema, now, id }) {
  async function listCollections({ actor = "" } = {}) {
    await ensureSchema();
    const result = await query(`
      SELECT c.*, COUNT(f.id)::int AS file_count
      FROM legal_collections c
      LEFT JOIN legal_files f ON f.collection_id = c.id
      WHERE (c.owner = '' OR c.owner = $1 OR c.visibility = 'shared' OR $1 IN ('admin', 'system-worker'))
      GROUP BY c.id
      ORDER BY c.updated_at DESC, c.id
    `, [String(actor || "")]);
    return result.rows.map(mapCollection);
  }

  async function createCollection(input = {}) {
    await ensureSchema();
    const at = now();
    const collection = {
      id: id("legal_collection"),
      name: input.name,
      description: input.description || "",
      owner: input.owner || "",
      visibility: normalizeLegalCollectionVisibility(input.visibility),
      createdAt: at,
      updatedAt: at
    };
    await query(`
      INSERT INTO legal_collections (id, name, description, owner, visibility, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
    `, [collection.id, collection.name, collection.description, collection.owner, collection.visibility, collection.createdAt, collection.updatedAt]);
    return { ...collection, fileCount: 0 };
  }

  async function getCollection(collectionId, { actor = "" } = {}) {
    await ensureSchema();
    const result = await query(`
      SELECT c.*, COUNT(f.id)::int AS file_count
      FROM legal_collections c
      LEFT JOIN legal_files f ON f.collection_id = c.id
      WHERE c.id = $1
        AND (c.owner = '' OR c.owner = $2 OR c.visibility = 'shared' OR $2 IN ('admin', 'system-worker'))
      GROUP BY c.id
      LIMIT 1
    `, [collectionId, String(actor || "")]);
    return result.rows[0] ? mapCollection(result.rows[0]) : null;
  }

  async function getManageableCollection(collectionId, { actor = "" } = {}) {
    await ensureSchema();
    const result = await query(`
      SELECT c.*, COUNT(f.id)::int AS file_count
      FROM legal_collections c
      LEFT JOIN legal_files f ON f.collection_id = c.id
      WHERE c.id = $1 AND (c.owner = $2 OR $2 IN ('admin', 'system-worker'))
      GROUP BY c.id
      LIMIT 1
    `, [collectionId, String(actor || "")]);
    return result.rows[0] ? mapCollection(result.rows[0]) : null;
  }

  async function updateCollection(collectionId, patch = {}) {
    await ensureSchema();
    const visibility = normalizeLegalCollectionVisibility(patch.visibility);
    const result = await query(`
      UPDATE legal_collections
      SET visibility = $2, updated_at = $3
      WHERE id = $1
      RETURNING *
    `, [collectionId, visibility, now()]);
    if (!result.rows[0]) return null;
    const files = await query("SELECT count(*)::int AS file_count FROM legal_files WHERE collection_id = $1", [collectionId]);
    return { ...mapCollection(result.rows[0]), fileCount: Number(files.rows[0]?.file_count || 0) };
  }

  return { listCollections, createCollection, getCollection, getManageableCollection, updateCollection };
}

module.exports = { createPostgresLegalCollectionStore };
