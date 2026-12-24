---
Status: Superseded
Archived: 2026-07-19
Replacement: ../architecture/content-relation-layer.md
---

# Research Graph Design

## Goal

Industry research reports should not remain isolated Markdown documents. The system should build a lightweight research graph that connects reports, topics, companies, technologies, standards, metrics, sources, and pending references.

The first implementation should use Postgres tables for graph storage and Cytoscape.js for local graph visualization. Do not introduce a separate graph database until the query patterns exceed what Postgres can handle.

## Scope

Version 1 focuses on local, report-centered graph exploration:

- Show the current report's related topics, companies, technologies, standards, metrics, sources, and pending references.
- Show adjacent reports that share topics, companies, technologies, standards, or sources.
- Keep graph edges auditable with evidence text and extraction metadata.
- Avoid treating model-generated claims as trusted facts without evidence.

Version 1 does not need a global graph canvas, graph RAG, or automatic contradiction resolution.

## Node Types

Use a small controlled set of node types:

- `report`: a published industry Markdown report.
- `topic`: an industry theme or research theme.
- `company`: a company entry or external company mention.
- `technology`: a technical method, architecture, material, model, process, or tool.
- `standard`: an official standard, specification, regulation, framework, or protocol.
- `source`: a structured source page already saved in `publicPages`.
- `metric`: a market, technical, financial, or operating metric.
- `pending_reference`: a paper, report, book, standard, or source-like item that has no verified URL.

## Edge Types

Use directed edges with normalized edge types:

- `report_discusses_topic`
- `report_mentions_company`
- `report_mentions_technology`
- `report_mentions_standard`
- `report_uses_source`
- `report_has_metric`
- `report_has_pending_reference`
- `topic_related_to_topic`
- `company_related_to_topic`
- `technology_related_to_standard`

Keep the edge vocabulary intentionally small. Add a new edge type only when it supports a concrete query or UI surface.

## Postgres Tables

### `research_graph_nodes`

Suggested columns:

- `id text primary key`
- `node_type text not null`
- `label text not null`
- `normalized_key text not null`
- `entry_id text`
- `source_id text`
- `data jsonb not null default '{}'::jsonb`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

Indexes:

- unique `(node_type, normalized_key)`
- `(entry_id)`
- `(source_id)`
- GIN on `data` only if needed later.

### `research_graph_edges`

Suggested columns:

- `id text primary key`
- `edge_type text not null`
- `from_node_id text not null`
- `to_node_id text not null`
- `report_entry_id text`
- `source_id text`
- `confidence numeric`
- `evidence_text text`
- `extractor_version text not null`
- `data jsonb not null default '{}'::jsonb`
- `created_at timestamptz not null`
- `updated_at timestamptz not null`

Indexes:

- unique `(edge_type, from_node_id, to_node_id, report_entry_id)`
- `(from_node_id)`
- `(to_node_id)`
- `(report_entry_id)`
- `(source_id)`

### `research_graph_mentions`

Suggested columns:

- `id text primary key`
- `node_id text not null`
- `report_entry_id text not null`
- `source_id text`
- `section text`
- `mention_text text not null`
- `evidence_text text`
- `start_offset integer`
- `end_offset integer`
- `confidence numeric`
- `extractor_version text not null`
- `data jsonb not null default '{}'::jsonb`
- `created_at timestamptz not null`

This table is for traceability, not primary graph traversal.

## Extraction Flow

Run graph extraction after an industry Deep Research report is successfully published or updated.

Input:

- report entry id, title, template, Markdown body, sections.
- linked source ids and structured `publicPages`.
- pending references parsed from the report's `待核验参考` section, when present.

Output:

- normalized nodes.
- auditable edges from the report to nodes.
- mention records with evidence text.

Extraction should be idempotent per report. Re-running extraction for a report should replace that report's graph edges and mentions while reusing existing normalized nodes.

## Prompt Contract

The graph extractor should return structured JSON only:

```json
{
  "topics": [],
  "companies": [],
  "technologies": [],
  "standards": [],
  "metrics": [],
  "pendingReferences": [],
  "relations": []
}
```

Each extracted item should include:

- `label`
- `type`
- `normalizedKey`
- `evidenceText`
- `section`
- `confidence`

Do not create a `source` node from a URL or citation that only appears in model-written report text. `source` nodes must correspond to structured `publicPages` or existing source records.

Pending references without verified URL must be stored as `pending_reference`, not `source`.

## API Surface

Start with report-local APIs:

- `GET /api/research-graph/report?entryId=...`
  - Returns nodes and edges for the current report plus one-hop related reports.

- `POST /api/research-graph/rebuild`
  - Rebuilds graph extraction for one report.
  - Body: `{ "entryId": "...", "actor": "..." }`

Later APIs:

- `GET /api/research-graph/topic?key=...`
- `GET /api/research-graph/source?sourceId=...`
- `GET /api/research-graph/search?q=...`

## UI

The first UI should be report-centered and restrained:

- Add a "Related Research" section below the report body or near references.
- Show grouped lists:
  - related topics
  - related companies
  - related technologies and standards
  - shared sources
  - pending references
- Add a compact Cytoscape.js graph for the current report's one-hop graph.

Interactions:

- clicking a `report` node opens the report detail page.
- clicking a `company` node opens the company entry if matched; otherwise show a search/filter.
- clicking a `source` node opens the source/reference modal.
- clicking a `topic`, `technology`, or `standard` node filters related reports.
- clicking a `pending_reference` node shows evidence and asks for URL verification.

Avoid a full global graph in the first version. It will be noisy before enough normalized nodes and edge quality controls exist.

## Quality Rules

- Graph facts are derived metadata, not authoritative facts.
- Every edge must preserve evidence text and extractor version.
- Official references with URL become `source` nodes only if they exist in structured source records.
- No-URL papers, reports, or standards become `pending_reference` nodes.
- Low-confidence items should be shown as secondary or hidden by default.
- Deleting or replacing a report should remove that report's edges and mentions but should not delete shared normalized nodes unless they become unreachable and a cleanup job confirms they are unused.

## Migration Path

Phase 1:

- Add Postgres tables.
- Add graph extraction service for industry reports.
- Add report-local graph API.
- Add related research lists.

Phase 2:

- Add Cytoscape.js local graph widget.
- Add rebuild button for admins.
- Add pending-reference URL verification workflow.

Phase 3:

- Add topic pages and shared-source pages.
- Add conflict detection for metrics with different values, dates, regions, or source scopes.

Phase 4:

- Reassess storage. If graph traversal becomes a bottleneck, evaluate Kuzu or Neo4j. Until then, keep graph storage in Postgres.
