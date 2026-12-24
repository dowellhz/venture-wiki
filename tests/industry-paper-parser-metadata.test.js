const test = require("node:test");
const assert = require("node:assert/strict");
const { createPaperMetadataService, mergeMetadata } = require("../industry-paper/paper-metadata-service.js");
const { createPaperPdfParserService } = require("../industry-paper/paper-pdf-parser-service.js");
const { buildInitialMetadataFromPayload } = require("../industry-paper/paper-workflow-service.js");

const PDF = Buffer.from("%PDF-1.4\npaper\n%%EOF");
test("paper parser extracts metadata and page mapping", async () => {
  const parser = createPaperPdfParserService({
    documentExtractionService: {
      extractFile: async () => ({
        ok: true,
        engine: "mock",
        markdown: [
          "## Page 1",
          "A Useful AI Paper",
          "Jane Doe, John Smith",
          "Abstract",
          "This paper studies a useful AI system with strong industry relevance.",
          "DOI: 10.1234/example.paper",
          "## Page 2",
          "Introduction",
          "正文内容。".repeat(80)
        ].join("\n")
      })
    }
  });
  const result = await parser.parsePdf({ filename: "paper.pdf", dataBase64: PDF.toString("base64") });
  assert.equal(result.ok, true);
  assert.equal(result.pages.length, 2);
  assert.equal(result.metadata.doi, "10.1234/example.paper");
  assert.equal(result.metadata.title, "A Useful AI Paper");
});

test("paper parser ignores mismatched arxiv doi from references", async () => {
  const parser = createPaperPdfParserService({
    documentExtractionService: {
      extractFile: async () => ({
        ok: true,
        engine: "mock",
        markdown: [
          "## Page 1",
          "DeepSeek-V4:",
          "Technical Report",
          "Kimi Team",
          "Abstract",
          "This paper studies a large language model system with detailed experiments.",
          "正文内容。".repeat(80),
          "## Page 2",
          "References",
          "[1] Another paper. DOI: 10.48550/arXiv.2507.20534"
        ].join("\n")
      })
    }
  });
  const result = await parser.parsePdf({
    filename: "paper.pdf",
    originalUrl: "https://arxiv.org/html/2606.19348v1",
    dataBase64: PDF.toString("base64")
  });
  assert.equal(result.ok, true);
  assert.equal(result.metadata.title, "DeepSeek-V4: Technical Report");
  assert.equal(result.metadata.arxivId, "2606.19348v1");
  assert.equal(result.metadata.doi, "");
});

test("paper parser ignores license notice title noise", async () => {
  const parser = createPaperPdfParserService({
    documentExtractionService: {
      extractFile: async () => ({
        ok: true,
        engine: "mock",
        markdown: [
          "## Page 1",
          "Provided proper attribution is provided, Google hereby grants permission to reproduce this paper.",
          "reproduce the tables and figures in this paper solely for use in journalistic or",
          "scholarly works.",
          "Attention Is All You Need",
          "Ashish Vaswani, Noam Shazeer",
          "Abstract",
          "This paper studies transformer sequence models with attention mechanisms.",
          "正文内容。".repeat(80)
        ].join("\n")
      })
    }
  });
  const result = await parser.parsePdf({ filename: "paper.pdf", originalUrl: "https://arxiv.org/abs/1706.03762" });
  assert.equal(result.ok, true);
  assert.equal(result.metadata.title, "Attention Is All You Need");
  assert.deepEqual(result.metadata.authors, ["Ashish Vaswani", "Noam Shazeer"]);
  assert.equal(result.metadata.publicationYear, "2017");
});

test("paper parser ignores conference publication notice before the paper title", async () => {
  const parser = createPaperPdfParserService({
    documentExtractionService: {
      extractFile: async () => ({
        ok: true,
        engine: "mock",
        markdown: [
          "## Page 1",
          "Published as a conference paper at ICLR 2023",
          "ReAct: Synergizing Reasoning and Acting in Language Models",
          "Shunyu Yao, Jeffrey Zhao",
          "Abstract",
          "This paper interleaves reasoning traces and task-specific actions.",
          "正文内容。".repeat(80)
        ].join("\n")
      })
    }
  });

  const result = await parser.parsePdf({
    filename: "paper.pdf",
    originalUrl: "https://arxiv.org/abs/2210.03629"
  });

  assert.equal(result.ok, true);
  assert.equal(result.metadata.title, "ReAct: Synergizing Reasoning and Acting in Language Models");
});

test("paper parser ignores an institutional technical report masthead before the title", async () => {
  const parser = createPaperPdfParserService({
    documentExtractionService: {
      extractFile: async () => ({
        ok: true,
        engine: "mock",
        markdown: [
          "AMAP CV Lab | Alibaba Group Technical Report",
          "Infinite Interactive World Rollout on a Single Desktop GPU",
          "ABot-World Team",
          "July 2026",
          "Abstract",
          "We present an action-conditioned video world model for real-time interaction.",
          "正文内容。".repeat(80)
        ].join("\n")
      })
    }
  });

  const result = await parser.parsePdf({ filename: "paper.pdf" });

  assert.equal(result.ok, true);
  assert.equal(result.metadata.title, "Infinite Interactive World Rollout on a Single Desktop GPU");
});

test("paper metadata enrichment merges citation and venue sources", async () => {
  const service = createPaperMetadataService({
    fetcher: async (url) => {
      if (url.includes("openalex")) {
        return new Response(JSON.stringify({
          title: "A Useful AI Paper",
          publication_year: 2025,
          doi: "https://doi.org/10.1234/example.paper",
          cited_by_count: 42,
          primary_location: {
            source: { display_name: "Journal of Useful AI" },
            landing_page_url: "https://example.com/openalex-paper"
          },
          authorships: [{
            author: { display_name: "Jane Doe" },
            institutions: [{ display_name: "Example University" }]
          }]
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({
        message: {
          title: ["A Useful AI Paper"],
          DOI: "10.1234/example.paper",
          "is-referenced-by-count": 12,
          "container-title": ["Crossref Journal"],
          URL: "https://example.com/crossref-paper",
          author: [{ given: "Jane", family: "Doe" }]
        }
      }), { headers: { "content-type": "application/json" } });
    }
  });
  const result = await service.enrich({ doi: "10.1234/example.paper" });
  assert.equal(result.ok, true);
  assert.equal(result.metadata.venue, "Journal of Useful AI");
  assert.equal(result.metadata.citationCount, 42);
  assert.equal(result.metadata.citationSource, "OpenAlex");
  assert.deepEqual(result.metadata.institutions, ["Example University"]);
  assert.equal(result.sources.length, 2);
});

test("paper initial metadata derives arxiv doi from submitted url", () => {
  const metadata = buildInitialMetadataFromPayload({
    url: "https://arxiv.org/abs/1706.03762",
    title: "Attention Is All You Need"
  });

  assert.equal(metadata.arxivId, "1706.03762");
  assert.equal(metadata.doi, "10.48550/arXiv.1706.03762");
  assert.equal(metadata.externalUrl, "https://arxiv.org/abs/1706.03762");
});

test("paper metadata enrichment trusts matching arxiv doi title", async () => {
  const service = createPaperMetadataService({
    fetcher: async (url) => {
      if (url.includes("openalex")) {
        return new Response(JSON.stringify({ results: [{
          title: "Attention Is All You Need",
          publication_year: 2017,
          doi: "https://doi.org/10.48550/arXiv.1706.03762",
          cited_by_count: 120000,
          primary_location: { source: { display_name: "arXiv" } },
          authorships: [{ author: { display_name: "Ashish Vaswani" } }]
        }] }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ message: { items: [] } }), { headers: { "content-type": "application/json" } });
    }
  });
  const result = await service.enrich({
    title: "Provided proper attribution is provided, Google hereby grants permission to reproduce this paper.",
    arxivId: "1706.03762"
  });
  assert.equal(result.ok, true);
  assert.equal(result.metadata.title, "Attention Is All You Need");
  assert.equal(result.metadata.doi, "10.48550/arXiv.1706.03762");
  assert.equal(result.metadata.citationCount, 120000);
});

test("paper metadata replaces conference publication notice with authoritative arxiv title", () => {
  const result = mergeMetadata(
    {
      title: "Published as a conference paper at ICLR 2023",
      arxivId: "2210.03629"
    },
    {
      title: "ReAct: Synergizing Reasoning and Acting in Language Models",
      doi: "10.48550/arXiv.2210.03629",
      arxivId: "2210.03629",
      metadataSource: "OpenAlex"
    }
  );

  assert.equal(result.title, "ReAct: Synergizing Reasoning and Acting in Language Models");
});

test("paper metadata keeps authoritative arxiv title over parsed pdf noise", () => {
  const result = mergeMetadata(
    {
      title: "Chain-of-Thought Prompting Elicits Reasoning in Large Language Models",
      doi: "10.48550/arXiv.2201.11903",
      arxivId: "2201.11903",
      citationCount: 4274,
      citationSource: "OpenAlex",
      metadataSource: "OpenAlex"
    },
    {
      title: "BNAI, NO-TOKEN, and MIND-UNITY: Pillars of a Systemic Revolution in Artificial Intelligence",
      doi: "10.48550/arXiv.2201.11903",
      arxivId: "2201.11903"
    }
  );

  assert.equal(result.title, "Chain-of-Thought Prompting Elicits Reasoning in Large Language Models");
  assert.equal(result.citationCount, 4274);
  assert.equal(result.citationSource, "OpenAlex");
});

test("paper metadata enrichment falls back from arxiv doi to OpenAlex location", async () => {
  const urls = [];
  const service = createPaperMetadataService({
    fetcher: async (url) => {
      urls.push(url);
      if (url.includes("/works/https://doi.org/")) {
        return new Response("not found", { status: 404 });
      }
      if (url.includes("locations.landing_page_url")) {
        return new Response(JSON.stringify({ results: [{
          title: "Attention Is All You Need",
          publication_year: 2025,
          doi: "https://doi.org/10.65215/2q58a426",
          cited_by_count: 6583,
          primary_location: { source: { display_name: "Mirror" } },
          locations: [{
            id: "pmh:oai:arXiv.org:1706.03762",
            landing_page_url: "http://arxiv.org/abs/1706.03762",
            source: { display_name: "arXiv" }
          }],
          authorships: [{ author: { display_name: "Ashish Vaswani" } }]
        }] }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ results: [] }), { headers: { "content-type": "application/json" } });
    }
  });

  const result = await service.enrich({
    title: "Attention Is All You Need",
    arxivId: "1706.03762"
  });

  assert.equal(result.ok, true);
  assert.equal(result.metadata.doi, "10.48550/arXiv.1706.03762");
  assert.equal(result.metadata.publicationYear, "2017");
  assert.equal(result.metadata.citationCount, 6583);
  assert.equal(result.metadata.citationSource, "OpenAlex");
  assert.equal(urls.some((url) => url.includes("locations.landing_page_url")), true);
});

test("paper metadata enrichment rejects external records with mismatched arxiv doi", async () => {
  const service = createPaperMetadataService({
    fetcher: async (url) => {
      if (url.includes("openalex")) {
        return new Response(JSON.stringify({
          title: "Wrong arXiv Paper",
          publication_year: 2025,
          doi: "https://doi.org/10.48550/arXiv.2507.20534",
          cited_by_count: 999,
          primary_location: { source: { display_name: "arXiv" } },
          authorships: [{ author: { display_name: "Wrong Author" } }]
        }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ message: { items: [] } }), { headers: { "content-type": "application/json" } });
    }
  });
  const result = await service.enrich({ title: "DeepSeek-V4:", arxivId: "2606.19348v1" });
  assert.equal(result.ok, true);
  assert.equal(result.metadata.title, "DeepSeek-V4:");
  assert.equal(result.metadata.doi, "10.48550/arXiv.2606.19348");
  assert.equal(result.metadata.citationCount, 0);
  assert.equal(result.sources.length, 0);
});

test("paper metadata enrichment rejects external records with incompatible title", async () => {
  const service = createPaperMetadataService({
    fetcher: async (url) => {
      if (url.includes("openalex")) {
        return new Response(JSON.stringify({ results: [] }), { headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({
        message: {
          items: [{
            title: ["Dictionary of Minor Planet Names"],
            DOI: "10.1007/978-3-540-29925-7_2607",
            "is-referenced-by-count": 99,
            "container-title": ["Springer"]
          }]
        }
      }), { headers: { "content-type": "application/json" } });
    }
  });
  const result = await service.enrich({
    title: "DeepSeek-V4: Towards Highly Efficient Million-Token Context Intelligence",
    arxivId: "2606.19348v1"
  });
  assert.equal(result.ok, true);
  assert.equal(result.metadata.doi, "10.48550/arXiv.2606.19348");
  assert.equal(result.metadata.citationCount, 0);
  assert.equal(result.sources.length, 0);
});
