"use strict";

const { Result } = require("../../../shared/result.js");

const STATE_KEY = "default";

function createPostgresResearchGraphKnowledgeStore({ query } = {}) {
  async function readResearchGraphKnowledgeState() {
    const result = await query(`
      SELECT knowledge, revision, updated_at
      FROM wiki_research_graph_knowledge_state
      WHERE state_key = $1
      LIMIT 1
    `, [STATE_KEY]);
    const row = result?.rows?.[0];
    if (!row) return null;
    return {
      knowledgeBase: row.knowledge || {},
      revision: Number(row.revision || 0),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
    };
  }

  async function writeResearchGraphKnowledgeState(knowledgeBase = {}, { expectedRevision = 0 } = {}) {
    const revision = Math.max(0, Number(expectedRevision) || 0);
    const result = await query(`
      INSERT INTO wiki_research_graph_knowledge_state (
        state_key, knowledge, revision, updated_at
      )
      SELECT $1, $2::jsonb, 1, now()
      WHERE $3 = 0
      ON CONFLICT (state_key) DO UPDATE SET
        knowledge = EXCLUDED.knowledge,
        revision = wiki_research_graph_knowledge_state.revision + 1,
        updated_at = now()
      WHERE wiki_research_graph_knowledge_state.revision = $3
      RETURNING knowledge, revision, updated_at
    `, [STATE_KEY, JSON.stringify(knowledgeBase || {}), revision]);
    const row = result?.rows?.[0];
    if (!row) {
      return Result.fail("research graph knowledge changed concurrently", {
        code: "knowledge_revision_conflict"
      });
    }
    return Result.ok({
      knowledgeBase: row.knowledge || knowledgeBase,
      revision: Number(row.revision || revision + 1),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
    });
  }

  return { readResearchGraphKnowledgeState, writeResearchGraphKnowledgeState };
}

module.exports = { createPostgresResearchGraphKnowledgeStore };
