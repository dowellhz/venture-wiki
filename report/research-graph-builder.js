const { MAX_TEXT_SCAN } = require("./research-graph-constants.js");
const {
  buildReportText,
  extractCompanyTerms,
  extractMetricTerms,
  extractPendingReferences,
  extractStandardTerms,
  extractTechnologyTerms,
  extractTopics,
  findEvidence
} = require("./research-graph-extractor.js");
const { dedupeBy, makeEdge, makeMention, makeNode } = require("./research-graph-model.js");
const { isHttpUrl, sourceArchiveDefaultFile } = require("./research-graph-utils.js");

const GRAPH_NODE_SPECS = [
  { section: "topic", edgeType: "report_discusses_topic", confidence: 0.72 },
  { section: "company", edgeType: "report_mentions_company", confidence: 0.66 },
  { section: "technology", edgeType: "report_mentions_technology", confidence: 0.68 },
  { section: "standard", edgeType: "report_mentions_standard", confidence: 0.7 },
  { section: "metric", edgeType: "report_has_metric", confidence: 0.64 }
];

function buildReportGraph(entry, sources = [], deps = {}) {
  const timestamp = deps.now?.() || new Date().toISOString();
  const nodes = [];
  const edges = [];
  const mentions = [];
  const reportNode = makeReportNode(entry, timestamp);
  nodes.push(reportNode);

  const text = buildReportText(entry).slice(0, MAX_TEXT_SCAN);
  const labelsBySection = {
    topic: extractTopics(entry, text),
    company: extractCompanyTerms(text),
    technology: extractTechnologyTerms(text),
    standard: extractStandardTerms(text),
    metric: extractMetricTerms(text)
  };

  for (const spec of GRAPH_NODE_SPECS) {
    appendLabelNodes({ entry, text, timestamp, reportNode, nodes, edges, mentions, labels: labelsBySection[spec.section], spec });
  }
  appendSourceNodes({ entry, sources, timestamp, reportNode, nodes, edges });
  appendPendingReferenceNodes({ entry, text, timestamp, reportNode, nodes, edges, mentions });

  return {
    nodes: dedupeBy(nodes, (node) => `${node.type}:${node.normalizedKey}`),
    edges: dedupeBy(edges, (edge) => `${edge.type}:${edge.from}:${edge.to}:${edge.reportEntryId || ""}`),
    mentions: dedupeBy(mentions, (mention) => `${mention.nodeId}:${mention.reportEntryId}:${mention.mentionText}`)
  };
}

function makeReportNode(entry, timestamp) {
  return makeNode("report", `entry:${entry.id}`, entry.title || "Industry report", {
    entryId: entry.id,
    data: {
      status: entry.status || "",
      researchTemplate: entry.researchTemplate || entry.researchPlan?.template || "",
      renderMode: entry.renderMode || ""
    },
    timestamp
  });
}

function appendLabelNodes({ entry, text, timestamp, reportNode, nodes, edges, mentions, labels, spec }) {
  for (const label of labels || []) {
    const node = makeNode(spec.section, label, label, { timestamp });
    const evidenceText = findEvidence(text, label);
    nodes.push(node);
    edges.push(makeEdge(spec.edgeType, reportNode.id, node.id, entry.id, {
      evidenceText,
      confidence: spec.confidence,
      timestamp
    }));
    mentions.push(makeMention(node, entry.id, label, evidenceText, {
      section: spec.section,
      confidence: spec.confidence,
      timestamp
    }));
  }
}

function appendSourceNodes({ entry, sources, timestamp, reportNode, nodes, edges }) {
  for (const source of sources || []) {
    const publicPages = Array.isArray(source?.publicPages) ? source.publicPages : [];
    const usablePages = publicPages.filter((page) => isHttpUrl(page?.url));
    if (!usablePages.length) continue;
    const node = makeNode("source", `source:${source.id}`, source.title || usablePages[0].title || usablePages[0].url, {
      sourceId: source.id,
      data: {
        url: usablePages[0].url,
        pageCount: usablePages.length,
        archiveFile: sourceArchiveDefaultFile(source)
      },
      timestamp
    });
    nodes.push(node);
    edges.push(makeEdge("report_uses_source", reportNode.id, node.id, entry.id, {
      sourceId: source.id,
      evidenceText: source.summary || usablePages[0].searchSummary || usablePages[0].title || usablePages[0].url,
      confidence: 0.9,
      timestamp
    }));
  }
}

function appendPendingReferenceNodes({ entry, text, timestamp, reportNode, nodes, edges, mentions }) {
  for (const label of extractPendingReferences(text)) {
    const node = makeNode("pending_reference", label, label, { timestamp });
    nodes.push(node);
    edges.push(makeEdge("report_has_pending_reference", reportNode.id, node.id, entry.id, {
      evidenceText: label,
      confidence: 0.62,
      timestamp
    }));
    mentions.push(makeMention(node, entry.id, label, label, {
      section: "待核验参考",
      confidence: 0.62,
      timestamp
    }));
  }
}

module.exports = { buildReportGraph };
